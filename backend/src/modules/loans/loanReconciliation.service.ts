import { z } from "zod";
import { prisma, withFinancialTransaction } from "../../config/database";
import type { Prisma } from "../../../generated/prisma/client";
import { ApiError } from "../../utils/ApiError";
import { round2 } from "../../utils/money.utils";
import { fingerprint } from "../journey/journey.utils";
import { recordActivity } from "../activity/activity.service";

/**
 * Scheduled installments against actual bank repayments (M7.4). A read-only overlay: bank rows keep their meaning
 * (principal = debt reduction, interest and fees = financing, refunds offset financing), loans and schedules are never
 * written. An installment counts as paid only through a match she confirmed — stored per installment under
 * `loan-match:<entryId>` with history — never because its date passed and never by amount alone. One bank payment pays
 * one installment; a payment smaller than the installment leaves it partially paid, without inventing a split.
 */
export const MATCH_PREFIX = "loan-match:";
const WINDOW_DAYS = 7;
const REPAY_KINDS = new Set(["loan_principal", "loan_interest", "loan_mixed"]);
const REPAY_RESOLUTIONS = new Set(["debt_reduction", "loan_repayment_unsplit"]);
export type InstallmentStatus = "scheduled" | "paid_verified" | "partially_paid" | "overdue_unverified";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const reconciliationQuery = z.object({ asOf: day.optional(), loanId: z.coerce.number().int().positive().optional() });
export const matchSchema = z.object({
  entryId: z.number().int().positive(), bankTransactionIds: z.array(z.number().int().positive()).min(1).max(10),
  note: z.string().trim().max(200).optional(), confirm: z.literal(true, { error: "יש לאשר במפורש את השיוך" }),
}).strict();
export const unmatchSchema = z.object({ entryIds: z.array(z.number().int().positive()).min(1).max(100), confirm: z.literal(true, { error: "יש לאשר במפורש את ביטול השיוך" }) }).strict();

type BankRow = Awaited<ReturnType<typeof prisma.bankTransaction.findMany>>[number];
type HistoryEntry = { at: string; from: string | null; to: string; bankTransactionIds?: number[] };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^0+/, "");
const amountOf = (rows: Array<{ amount: unknown }>) => round2(rows.reduce((s, r) => s + Number(r.amount), 0));
/** A withdrawal the bank itself marks as a loan repayment. Deposits are never repayments. */
const isRepayment = (t: BankRow) => t.type !== "deposit" && (REPAY_KINDS.has(t.lineKind) || REPAY_RESOLUTIONS.has(t.resolution ?? ""));
const idsIn = (snapshot: Prisma.JsonValue | null): number[] => {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return [];
  const list = snapshot.bankTransactionIds;
  return Array.isArray(list) ? list.filter((x): x is number => typeof x === "number") : [];
};

/** Active matches: installment id → the bank rows she tied to it. */
async function activeMatches(userId: number) {
  const rows = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: MATCH_PREFIX }, decision: "matched" } });
  return new Map(rows.map((r) => [Number(r.eventKey.slice(MATCH_PREFIX.length)), idsIn(r.eventSnapshot)]));
}

export const loanReconciliation = {
  async overview(userId: number, query: { asOf?: string; loanId?: number } = {}) {
    const asOf = new Date(`${query.asOf ?? iso(new Date())}T00:00:00.000Z`);
    const loans = await prisma.loan.findMany({ where: { userId, ...(query.loanId ? { id: query.loanId } : {}) }, orderBy: { id: "asc" }, include: { schedule: { orderBy: { paymentNumber: "asc" } } } });
    const bank = await prisma.bankTransaction.findMany({ where: { userId }, orderBy: [{ transactionDate: "asc" }, { id: "asc" }] });
    const matches = await activeMatches(userId);
    const byId = new Map(bank.map((t) => [t.id, t]));
    const allocated = new Set([...matches.values()].flat());
    const free = bank.filter((t) => isRepayment(t) && !allocated.has(t.id));
    const refsOf = (l: { loanNumber: string | null; trackNumber: string | null }) => new Set([digits(l.loanNumber), digits(l.trackNumber)].filter(Boolean));
    const ofLoan = (refs: Set<string>, t: BankRow) => refs.has(digits(t.loanRef));
    const row = (t: BankRow) => ({ id: t.id, date: iso(t.transactionDate), amount: round2(Number(t.amount)), description: t.description ?? "", lineKind: t.lineKind, resolution: t.resolution, loanRef: t.loanRef });

    // Evidence: same loan number on the bank line, within days of the due date, and exactly the installment — as one
    // combined line, or a principal line plus an interest line. Anything less, or more than one way, is not evidence.
    const optionsFor = (refs: Set<string>, e: { paymentDate: Date; total: unknown; principal: unknown; interest: unknown }) => {
      if (!refs.size) return [];
      const near = free.filter((t) => ofLoan(refs, t) && Math.abs(t.transactionDate.getTime() - e.paymentDate.getTime()) <= WINDOW_DAYS * 864e5);
      const total = round2(Number(e.total)), principal = round2(Number(e.principal)), interest = round2(Number(e.interest));
      const singles = near.filter((t) => round2(Number(t.amount)) === total).map((t) => [t.id]);
      const ps = near.filter((t) => t.lineKind === "loan_principal" && round2(Number(t.amount)) === principal);
      const is = near.filter((t) => t.lineKind === "loan_interest" && round2(Number(t.amount)) === interest);
      return [...singles, ...ps.flatMap((p) => is.map((i) => [p.id, i.id]))];
    };
    const options = new Map(loans.flatMap((l) => l.schedule.filter((e) => !matches.has(e.id)).map((e) => [e.id, optionsFor(refsOf(l), e)] as const)));
    const proposedTimes = new Map<number, number>();
    for (const opts of options.values()) if (opts.length === 1) for (const id of opts[0]!) proposedTimes.set(id, (proposedTimes.get(id) ?? 0) + 1);

    const result = loans.map((l) => {
      const refs = refsOf(l);
      const installments = l.schedule.map((e) => {
        const ids = matches.get(e.id) ?? [];
        const rows = ids.map((id) => byId.get(id)).filter((t): t is BankRow => !!t);
        const amount = amountOf(rows), total = round2(Number(e.total));
        const status: InstallmentStatus = ids.length && amount >= total - 0.01 ? "paid_verified" : ids.length ? "partially_paid" : e.paymentDate < asOf ? "overdue_unverified" : "scheduled";
        const opts = options.get(e.id) ?? [];
        const unique = opts.length === 1 && opts[0]!.every((id) => proposedTimes.get(id) === 1);
        return {
          entryId: e.id, number: e.paymentNumber, date: iso(e.paymentDate), principal: round2(Number(e.principal)), interest: round2(Number(e.interest)), total, sourceBalanceAfter: round2(Number(e.balanceAfter)), status,
          matched: ids.length ? { bankTransactionIds: ids, amount, principal: amountOf(rows.filter((t) => t.lineKind === "loan_principal")), interest: amountOf(rows.filter((t) => t.lineKind === "loan_interest")), unsplit: amountOf(rows.filter((t) => t.lineKind !== "loan_principal" && t.lineKind !== "loan_interest")) } : null,
          proposal: unique ? { bankTransactionIds: opts[0]!, amount: amountOf(opts[0]!.map((id) => byId.get(id)!)), evidence: "loan_ref_date_amount" as const } : null,
          ambiguous: unique ? 0 : opts.length,
        };
      });
      const opening = l.schedule.length ? round2(Number(l.schedule[0]!.balanceAfter) + Number(l.schedule[0]!.principal)) : null;
      const verifiedPrincipal = round2(installments.filter((x) => x.status === "paid_verified").reduce((s, x) => s + x.principal, 0));
      const next = installments.find((x) => x.status !== "paid_verified" && x.date >= iso(asOf)) ?? null;
      const count = (s: InstallmentStatus) => installments.filter((x) => x.status === s).length;
      return {
        loanId: l.id, name: l.loanName, loanNumber: l.loanNumber, trackNumber: l.trackNumber, status: l.status, scheduleSource: l.scheduleSource,
        // What the source says (bank file / site / her entry) versus what her confirmed bank payments prove.
        reportedBalance: l.currentBalance === null ? null : round2(Number(l.currentBalance)), scheduleOpening: opening,
        verifiedOutstanding: opening === null ? null : round2(opening - verifiedPrincipal),
        nextScheduled: next ? { entryId: next.entryId, date: next.date, total: next.total, principal: next.principal, interest: next.interest } : null,
        counts: { scheduled: count("scheduled"), paid: count("paid_verified"), partial: count("partially_paid"), overdue: count("overdue_unverified") },
        installments,
        fees: bank.filter((t) => t.lineKind === "loan_fee" && t.type !== "deposit" && ofLoan(refs, t)).map(row),
        interestRefunds: bank.filter((t) => t.lineKind === "interest_credit" && ofLoan(refs, t)).map(row),
        evidenceAvailable: refs.size > 0,
      };
    });
    const attributed = new Set(loans.flatMap((l) => [...refsOf(l)]));
    return {
      asOf: iso(asOf), loans: result,
      unmatchedBank: free.map(row),
      // Financing lines no loan number ties to a loan: shown, never assigned.
      unattributedFees: bank.filter((t) => t.lineKind === "loan_fee" && !attributed.has(digits(t.loanRef))).map(row),
      unattributedInterestRefunds: bank.filter((t) => t.lineKind === "interest_credit" && !attributed.has(digits(t.loanRef))).map(row),
    };
  },

  async match(userId: number, input: unknown) {
    const body = matchSchema.parse(input);
    await withFinancialTransaction(userId, async () => {
      const entry = await prisma.loanScheduleEntry.findFirst({ where: { id: body.entryId, loan: { userId } }, include: { loan: { select: { id: true, loanNumber: true, trackNumber: true } } } });
      if (!entry) throw ApiError.notFound("התשלום בלוח לא נמצא");
      const rows = await prisma.bankTransaction.findMany({ where: { userId, id: { in: body.bankTransactionIds } } });
      if (rows.length !== new Set(body.bankTransactionIds).size) throw ApiError.notFound("חלק מהתנועות לא נמצאו");
      if (rows.some((t) => !isRepayment(t))) throw ApiError.badRequest("אפשר לשייך רק תשלומי הלוואה שיצאו מהחשבון");
      const matches = await activeMatches(userId);
      if (matches.has(entry.id)) throw ApiError.conflict("התשלום הזה כבר משויך — יש לבטל קודם את השיוך הקיים");
      const used = new Set([...matches.values()].flat());
      if (rows.some((t) => used.has(t.id))) throw ApiError.conflict("חלק מהתנועות כבר שויכו לתשלום אחר");
      const amount = amountOf(rows);
      if (amount > round2(Number(entry.total)) + 0.01) throw ApiError.badRequest(`סכום התנועות (${amount}) גדול מהתשלום בלוח (${round2(Number(entry.total))}) — חלוקה של תשלום בין כמה תשלומים אינה נתמכת`);
      const refs = new Set([digits(entry.loan.loanNumber), digits(entry.loan.trackNumber)].filter(Boolean));
      const evidence = rows.every((t) => refs.has(digits(t.loanRef))) ? "loan_ref" : "manual";
      const key = `${MATCH_PREFIX}${entry.id}`;
      const prev = await prisma.commitmentDecision.findUnique({ where: { userId_eventKey: { userId, eventKey: key } } });
      const ids = rows.map((t) => t.id).sort((a, b) => a - b);
      const history = [...((prev?.history as HistoryEntry[] | null) ?? []), { at: new Date().toISOString(), from: prev?.decision ?? null, to: "matched", bankTransactionIds: ids }] as unknown as Prisma.InputJsonValue;
      const data = { decision: "matched", note: body.note ?? `bank:${ids.join(",")}`, bankTransactionId: ids[0]!, history,
        fingerprint: fingerprint([entry.id, iso(entry.paymentDate), String(entry.total), ids.join(",")]),
        eventSnapshot: { loanId: entry.loanId, entryId: entry.id, paymentDate: iso(entry.paymentDate), total: String(entry.total), bankTransactionIds: ids, amount, evidence } };
      if (prev) await prisma.commitmentDecision.update({ where: { id: prev.id }, data });
      else await prisma.commitmentDecision.create({ data: { userId, eventKey: key, ...data } });
    });
    await recordActivity(userId, { domain: "loans", action: "update", entityId: String(body.entryId), route: "/accounts?tab=loans", summary: "תשלום הלוואה שויך לתנועת בנק" }).catch(() => undefined);
    return { matched: body.entryId };
  },

  async unmatch(userId: number, input: unknown) {
    const body = unmatchSchema.parse(input);
    await withFinancialTransaction(userId, async () => {
      const owned = await prisma.loanScheduleEntry.findMany({ where: { id: { in: body.entryIds }, loan: { userId } }, select: { id: true } });
      if (owned.length !== new Set(body.entryIds).size) throw ApiError.notFound("חלק מהתשלומים לא נמצאו");
      const rows = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { in: body.entryIds.map((id) => `${MATCH_PREFIX}${id}`) }, decision: "matched" } });
      if (rows.length !== owned.length) throw ApiError.notFound("חלק מהתשלומים אינם משויכים");
      for (const r of rows) {
        const history = [...((r.history as HistoryEntry[] | null) ?? []), { at: new Date().toISOString(), from: r.decision, to: "released" }] as unknown as Prisma.InputJsonValue;
        await prisma.commitmentDecision.update({ where: { id: r.id }, data: { decision: "released", history } });
      }
    });
    await recordActivity(userId, { domain: "loans", action: "update", entityId: body.entryIds.slice(0, 8).join(","), route: "/accounts?tab=loans", summary: `בוטל שיוך של ${body.entryIds.length} תשלומי הלוואה` }).catch(() => undefined);
    return { released: body.entryIds.length };
  },
};
