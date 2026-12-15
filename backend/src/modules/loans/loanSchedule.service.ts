import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { isTrackLeftover, loanFigures } from "./loanCalculator.service";
import { nextPaymentDate, paymentAfter } from "./loanDates";
import { businessDate } from "../../utils/date.utils";
import crypto from "crypto";
import type { AssistantStep } from "../assistant/assistant.types";
import { documentsService } from "../documents/documents.service";
import { parseLoanSchedule, ScheduleParseError, type ParsedSchedule } from "./loanSchedule.parser";

/**
 * Turns the bank's amortisation file into the loan itself, so nothing the bank
 * already stated has to be typed. Identified by `loanNumber` + `trackNumber`, so
 * a newer export updates in place. The file beats a simulation but never
 * reality — an old schedule cannot re-open a loan the statement closed.
 */

export interface ScheduleImportResult {
  loanId: number;
  /** True when this upload created the loan rather than updating one. */
  created: boolean;
  loanName: string;
  loanNumber: string | null;
  trackNumber: string | null;
  rowsStored: number;
  /** Hebrew summary of what the file said and what changed. */
  message: string;
  /** Facts pulled out of the file, for the confirmation panel. */
  parsed: ParsedSchedule;
  /**
   * Things the app cannot decide alone and must ask about.
   * Empty when the file answered everything.
   */
  questions: Array<{ code: string; text: string }>;
  /** The same conversation contract the statement importer uses. */
  assistant: AssistantStep;
}

export function loanLabel(parsed: Pick<ParsedSchedule, "loanNumber" | "trackNumber" | "trackName">): string {
  if (parsed.loanNumber && parsed.trackNumber) {
    return `הלוואה ${parsed.loanNumber} · מסלול ${parsed.trackNumber}`;
  }
  if (parsed.loanNumber) return `הלוואה ${parsed.loanNumber}`;
  return parsed.trackName ?? "הלוואה מלוח סילוקין";
}

/** The scheduled amount of the first payment due on or after today (the last one once all are past). Not a claim that earlier ones were paid. */
export function nextScheduledAmount(rows: ParsedSchedule["rows"]): number {
  const today = businessDate();
  return (rows.find((row) => row.paymentDate >= today) ?? rows[rows.length - 1]!).total;
}

/** A loan of hers whose schedule already holds this file's first payment exactly: the same schedule, not a new loan. */
export async function matchingScheduleLoan(userId: number, parsed: ParsedSchedule) {
  const first = parsed.rows[0]!;
  const entry = await prisma.loanScheduleEntry.findFirst({
    where: { loan: { userId }, paymentNumber: first.paymentNumber, paymentDate: new Date(first.paymentDate), principal: first.principal, interest: first.interest, total: first.total, balanceAfter: first.balanceAfter },
    include: { loan: { select: { id: true, loanName: true } } },
  });
  return entry?.loan ?? null;
}

export const loanScheduleService = {
  /**
   * Read a schedule file and apply it. `loanId` forces the target when the user
   * answered "yes, this is that loan" to a matching question.
   */
  async importSchedule(
    userId: number,
    buffer: Buffer,
    loanId?: number,
    skipDocument = false,
    options: { newLoan?: boolean } = {}
  ): Promise<ScheduleImportResult> {
    let parsed: ParsedSchedule;
    try {
      parsed = parseLoanSchedule(buffer);
    } catch (error) {
      if (error instanceof ScheduleParseError) throw ApiError.badRequest(error.message);
      throw error;
    }

    const questions: ScheduleImportResult["questions"] = [];

    // A schedule that names no loan creates one only on her explicit "new loan", and never a twin of one on record.
    if (options.newLoan && loanId) throw ApiError.badRequest("נבחרו גם הלוואה קיימת וגם הלוואה חדשה");
    if (!loanId && !parsed.loanNumber && !options.newLoan) throw ApiError.badRequest("בלוח אין מספר הלוואה — יש לבחור הלוואה קיימת או הלוואה חדשה");
    if (options.newLoan) {
      const twin = await matchingScheduleLoan(userId, parsed);
      if (twin) throw ApiError.conflict(`לוח זהה כבר משויך להלוואה "${twin.loanName}"`);
    }

    // Find the loan this file belongs to. Explicit id first, then the bank's own
    // identifiers, so a second upload never creates a twin.
    let loan = loanId
      ? await prisma.loan.findFirst({ where: { id: loanId, userId } })
      : parsed.loanNumber && !options.newLoan
        ? await prisma.loan.findFirst({
            where: { userId, loanNumber: parsed.loanNumber, trackNumber: parsed.trackNumber },
          })
        : null;

    if (loanId && !loan) throw ApiError.notFound("ההלוואה לא נמצאה");

    // A loan first seen on a bank statement holds the debit of every track paid
    // that day. Each schedule carves its own track out of it, so the forecast
    // neither double-counts nor drops a track whose file hasn't arrived yet.
    const placeholder =
      loan?.scheduleSource === "statement"
        ? loan
        : loan === null && parsed.loanNumber
          ? await prisma.loan.findFirst({ where: { userId, loanNumber: parsed.loanNumber, scheduleSource: "statement" }, orderBy: { id: "asc" } })
          : null;
    if (placeholder) loan = null;

    const created = loan === null;
    const label = loanLabel(parsed);
    const name = parsed.trackName ?? label;

    // A schedule that starts mid-way cannot state the opening principal — it is
    // reconstructed, and the user is the only one who can turn it into a fact.
    if (parsed.originalAmountSource === "reconstructed") {
      questions.push({
        code: "original_amount",
        text:
          `הלוח מתחיל מתשלום ${parsed.paymentsMade + 1}, ולכן הסכום המקורי חושב לאחור ` +
          `(${parsed.originalAmount.toLocaleString("he-IL")} ₪ בקירוב). ` +
          `יש לך את הסכום המקורי לפי החוזה, או לוח מלא מתשלום 1?`,
      });
    }

    const shared = {
      loanNumber: parsed.loanNumber,
      trackNumber: parsed.trackNumber,
      trackName: parsed.trackName,
      currentBalance: parsed.currentBalance,
      annualInterestRate: parsed.annualInterestRate,
      // Payments vary from row to row: the figure kept is the scheduled amount of the next payment date, not the first row's.
      monthlyPayment: nextScheduledAmount(parsed.rows),
      endDate: new Date(parsed.expectedEndDate),
      totalPayments: parsed.totalPayments,
      paymentsMade: parsed.paymentsMade,
      scheduleSource: "bank_file",
      scheduleImportedAt: new Date(),
    };

    if (loan === null) {
      loan = await prisma.loan.create({
        data: {
          userId,
          loanName: name,
          loanType: "bank",
          originalAmount: parsed.originalAmount,
          originalAmountSource: parsed.originalAmountSource,
          // Without payment #1 the true start is unknown; the first listed
          // payment date is the closest honest anchor.
          startDate: new Date(parsed.nextPaymentDate),
          ...shared,
        },
      });
      if (placeholder) {
        const before = decimalToNumber(placeholder.monthlyPayment);
        const carvedEarlier = await prisma.loan.aggregate({
          where: { userId, loanNumber: placeholder.loanNumber, scheduleSource: "bank_file", status: { not: "finished" }, id: { not: loan.id } },
          _sum: { monthlyPayment: true },
        });
        const remaining = round2(before - parsed.monthlyPayment);
        if (isTrackLeftover(remaining, before + decimalToNumber(carvedEarlier._sum.monthlyPayment))) await prisma.loan.delete({ where: { id: placeholder.id } });
        else await prisma.loan.update({ where: { id: placeholder.id }, data: { monthlyPayment: remaining } });
      }
    } else {
      // A closed loan keeps its closure. An older export of a loan that has since
      // been paid off must not resurrect it as active (CLAUDE.md §2 — reality wins).
      const isClosed = loan.status === "finished";
      loan = await prisma.loan.update({
        where: { id: loan.id },
        data: {
          ...shared,
          ...(isClosed
            ? { currentBalance: loan.currentBalance, paymentsMade: loan.paymentsMade }
            : {}),
          // Never downgrade a contract figure the user confirmed to a guess.
          ...(loan.originalAmountSource === "contract"
            ? {}
            : {
                originalAmount: parsed.originalAmount,
                originalAmountSource: parsed.originalAmountSource,
              }),
        },
      });
      if (isClosed) {
        questions.push({
          code: "closed_loan_schedule",
          text: `ההלוואה הזו מסומנת כסגורה במערכת, אבל הלוח שהעלית עדיין מציג ${parsed.paymentsRemaining} תשלומים. עדכנתי את התנאים בלבד והשארתי אותה סגורה.`,
        });
      }
    }

    // Replace the schedule wholesale: a fresh export is the authority on every
    // row, and merging two vintages would leave rows from a superseded plan.
    await prisma.loanScheduleEntry.deleteMany({ where: { loanId: loan.id } });
    await prisma.loanScheduleEntry.createMany({
      data: parsed.rows.map((row) => ({
        loanId: loan!.id,
        paymentNumber: row.paymentNumber,
        paymentDate: new Date(row.paymentDate),
        principal: row.principal,
        interest: row.interest,
        total: row.total,
        balanceAfter: row.balanceAfter,
      })),
    });

    if(!skipDocument) await documentsService.record(userId, {
      fileName: `לוח סילוקין${parsed.loanNumber ? ` — הלוואה ${parsed.loanNumber}` : ""}${parsed.trackNumber ? ` מסלול ${parsed.trackNumber}` : ""}`,
      fileHash: crypto.createHash("sha256").update(buffer).digest("hex"),
      sizeBytes: buffer.byteLength,
      kind: "loan_schedule",
      buffer,
      linkedLoanId: loan.id,
      // A schedule covers the payments still ahead, not a past period.
      coverageFrom: new Date(parsed.nextPaymentDate),
      coverageTo: new Date(parsed.expectedEndDate),
      rowsParsed: parsed.rows.length,
      rowsImported: parsed.rows.length,
      detection: {
        loanNumber: parsed.loanNumber,
        trackNumber: parsed.trackNumber,
        trackName: parsed.trackName,
        annualInterestRate: parsed.annualInterestRate,
      },
      note: created ? "יצר הלוואה חדשה" : "עדכן הלוואה קיימת",
    });

    return {
      loanId: loan.id,
      created,
      loanName: loan.loanName,
      loanNumber: parsed.loanNumber,
      trackNumber: parsed.trackNumber,
      rowsStored: parsed.rows.length,
      parsed,
      questions,
      assistant: {
        // The file answered everything unless the opening amount had to be
        // reconstructed, or the loan turned out to be already closed.
        status: questions.length > 0 ? "info" : "done",
        says: [
          `קראתי את לוח הסילוקין${parsed.loanNumber ? ` של הלוואה ${parsed.loanNumber}` : ""}.`,
          `מצאתי ${parsed.rows.length} תשלומים${parsed.trackNumber ? ` במסלול ${parsed.trackNumber}` : ""}.`,
          created
            ? "זו הלוואה חדשה, אז יצרתי אותה מהנתונים שבקובץ."
            : "זיהיתי שזו הלוואה שכבר קיימת אצלי, אז עדכנתי אותה במקום ליצור חדשה.",
          `הכול נלקח מהקובץ: יתרה, ריבית, החזר, מספר תשלומים ותאריך סיום.`,
        ],
        facts: [
          { label: "יתרת קרן", value: `${parsed.currentBalance.toLocaleString("he-IL")} ₪` },
          { label: "החזר חודשי", value: `${parsed.monthlyPayment.toLocaleString("he-IL")} ₪` },
          { label: "ריבית שנתית", value: `${parsed.annualInterestRate}%` },
          { label: "תשלומים", value: `${parsed.paymentsMade} בוצעו · ${parsed.paymentsRemaining} נותרו` },
          { label: "סיום צפוי", value: parsed.expectedEndDate },
        ],
        questions: questions.map((q) =>
          q.code === "original_amount"
            ? {
                code: q.code,
                text: q.text,
                kind: "number" as const,
                suggestion: String(parsed.originalAmount),
                optional: true,
              }
            : { code: q.code, text: q.text, kind: "confirm" as const, optional: true }
        ),
      },
      message: created
        ? `נוצרה ${label}: יתרה ${parsed.currentBalance.toLocaleString("he-IL")} ₪ · ` +
          `${parsed.paymentsRemaining} תשלומים של ${parsed.monthlyPayment.toLocaleString("he-IL")} ₪ · ` +
          `ריבית ${parsed.annualInterestRate}% · סיום ${parsed.expectedEndDate}`
        : `${label} עודכנה מהלוח: יתרה ${parsed.currentBalance.toLocaleString("he-IL")} ₪ · ` +
          `${parsed.paymentsMade} תשלומים בוצעו, ${parsed.paymentsRemaining} נותרו`,
    };
  },

  /**
   * The loan's schedule. Returns the bank's own rows when they exist; otherwise
   * simulates one and says so, so the UI can mark it as a scenario.
   */
  async getSchedule(userId: number, id: number) {
    const loan = await prisma.loan.findFirst({ where: { id, userId } });
    if (!loan) throw ApiError.notFound("ההלוואה לא נמצאה");

    const stored = await prisma.loanScheduleEntry.findMany({
      where: { loanId: id },
      orderBy: { paymentNumber: "asc" },
    });

    if (stored.length > 0) {
      const today = new Date();
      const rows = stored.map((row) => ({
        paymentNumber: row.paymentNumber,
        date: row.paymentDate.toISOString().slice(0, 10),
        principal: decimalToNumber(row.principal),
        interest: decimalToNumber(row.interest),
        total: decimalToNumber(row.total),
        balanceAfter: decimalToNumber(row.balanceAfter),
        status: row.paymentDate < today ? ("paid" as const) : ("future" as const),
      }));
      // The first payment still ahead is the one the user actually cares about.
      const next = rows.find((row) => row.status === "future");
      if (next) next.status = "next" as "future";

      return {
        source: "bank_file" as const,
        certainty: "measured" as const,
        rows,
        totals: {
          principal: round2(rows.reduce((sum, r) => sum + r.principal, 0)),
          interest: round2(rows.reduce((sum, r) => sum + r.interest, 0)),
        },
      };
    }

    // No file yet: fall back to the simulation the app has always used, but
    // labelled — an assumed schedule must never look like the bank's.
    const { amortizationSchedule } = await import("./loanCalculator.service");
    // An unknown balance or rate has nothing to simulate from — no rows, not rows from 0.
    const { currentBalance, annualInterestRate, monthlyPayment } = loanFigures(loan);
    const simulated =
      currentBalance === null || annualInterestRate === null
        ? []
        : amortizationSchedule({ currentBalance, annualInterestRate, monthlyPayment });
    const first = nextPaymentDate(loan, new Date(businessDate()));
    const day = new Date(loan.startDate).getUTCDate();
    const rows = simulated.map((row) => {
      const date = paymentAfter(first, day, row.month - 1);
      return {
        paymentNumber: row.month,
        date: date.toISOString().slice(0, 10),
        principal: row.principal,
        interest: row.interest,
        total: round2(row.principal + row.interest),
        balanceAfter: row.balance,
        status: (row.month === 1 ? "next" : "future") as "paid" | "next" | "future",
      };
    });

    return {
      source: "computed" as const,
      certainty: "scenario" as const,
      rows,
      totals: {
        principal: round2(rows.reduce((sum, r) => sum + r.principal, 0)),
        interest: round2(rows.reduce((sum, r) => sum + r.interest, 0)),
      },
    };
  },
};
