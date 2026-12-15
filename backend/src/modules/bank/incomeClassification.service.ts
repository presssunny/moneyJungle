import { z } from "zod";
import { prisma, withFinancialTransaction } from "../../config/database";
import { Prisma } from "../../../generated/prisma/client";
import { ApiError } from "../../utils/ApiError";
import { round2 } from "../../utils/money.utils";
import { fingerprint } from "../journey/journey.utils";
import { recordActivity } from "../activity/activity.service";
import { reconciliationService } from "./reconciliation.service";
import { CLASS_LABELS, DECISION_PREFIX, DEPOSIT_CLASSES, INCOME_TYPES, suggestDeposit, type DepositClass } from "./incomeRules";

/**
 * Every incoming bank row, what it counts as, and her explicit decisions on it (M6). A decision is stored per bank row
 * in commitment_decisions under `deposit-class:<id>` with its full history, so it is auditable, reversible and outlives
 * every later import and resolver pass. Bank rows, amounts, dates and balances are never changed here.
 */
export type IncomingBucket = "income_verified" | "income_unconfirmed" | "pending" | "financing" | "loan" | "transfer" | "reimbursement" | "excluded" | "other";
const BUCKETS: IncomingBucket[] = ["income_verified", "income_unconfirmed", "pending", "financing", "loan", "transfer", "reimbursement", "excluded", "other"];
const TOTAL_KEY: Record<IncomingBucket, string> = { income_verified: "incomeVerified", income_unconfirmed: "incomeUnconfirmed", pending: "pending", financing: "financing", loan: "loan", transfer: "transfer", reimbursement: "reimbursement", excluded: "excluded", other: "other" };

export const classifySchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(500),
  classification: z.enum(DEPOSIT_CLASSES),
  incomeType: z.enum(INCOME_TYPES).optional(),
  note: z.string().trim().max(200).optional(),
  confirm: z.literal(true, { error: "יש לאשר במפורש את הסיווג" }),
}).strict();
export const revertSchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(500), confirm: z.literal(true, { error: "יש לאשר במפורש את הביטול" }) }).strict();
export const overviewQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() });

type HistoryEntry = { at: string; from: string | null; to: string; incomeType?: string | null; note?: string | null };
const day = (d: Date) => d.toISOString().slice(0, 10);

function bucketOf(resolution: string | null, decided: boolean, provenIncome: boolean): IncomingBucket {
  switch (resolution) {
    case "income": return decided || provenIncome ? "income_verified" : "income_unconfirmed";
    case "income_review": case null: return "pending";
    case "financing_credit": return "financing";
    case "loan_drawdown": case "debt_reduction": case "loan_repayment_unsplit": return "loan";
    case "internal_transfer": return "transfer";
    case "reimbursement": return "reimbursement";
    case "manual_excluded": return "excluded";
    default: return "other";
  }
}

async function ownedDeposits(userId: number, ids: number[]) {
  const rows = await prisma.bankTransaction.findMany({ where: { userId, id: { in: ids } } });
  if (rows.length !== new Set(ids).size) throw ApiError.notFound("חלק מהתנועות לא נמצאו");
  if (rows.some((r) => r.type !== "deposit")) throw ApiError.badRequest("אפשר לסווג כאן רק כסף שנכנס לחשבון");
  if (rows.some((r) => r.resolution === "manual_excluded")) throw ApiError.conflict("תנועה שהוחרגה ידנית יש להחזיר קודם במסך ההתאמה");
  return rows;
}

export const incomeClassification = {
  async overview(userId: number, query: { year?: number; month?: string } = {}) {
    const [all, decisions, records] = await Promise.all([
      prisma.bankTransaction.findMany({ where: { userId, type: "deposit" }, orderBy: [{ transactionDate: "asc" }, { id: "asc" }], include: { bankAccount: { select: { bankName: true, accountName: true } } } }),
      prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: DECISION_PREFIX } } }),
      prisma.income.findMany({ where: { userId }, select: { id: true, type: true, incomeDate: true } }),
    ]);
    const decisionOf = new Map(decisions.map((d) => [Number(d.eventKey.slice(DECISION_PREFIX.length)), d]));
    const incomeType = new Map(records.map((r) => [r.id, r.type]));
    const rows = all.map((t) => {
      const suggestion = suggestDeposit(t.description);
      const d = decisionOf.get(t.id);
      const active = d && (DEPOSIT_CLASSES as readonly string[]).includes(d.decision) ? d : undefined;
      return {
        id: t.id, date: day(t.transactionDate), amount: round2(Number(t.amount)), description: t.description ?? "",
        account: [t.bankAccount.bankName, t.bankAccount.accountName].filter((x, i, a) => x && a.indexOf(x) === i).join(" · "), accountId: t.bankAccountId,
        resolution: t.resolution, bucket: bucketOf(t.resolution, !!active, suggestion.classification === "income" && suggestion.proven),
        suggestion: { ...suggestion, label: CLASS_LABELS[suggestion.classification] },
        decision: active ? { classification: active.decision as DepositClass, label: CLASS_LABELS[active.decision as DepositClass], decidedAt: active.updatedAt.toISOString() } : null,
        history: ((d?.history as HistoryEntry[] | null) ?? []).length,
        incomeId: t.linkedIncomeId, incomeType: t.linkedIncomeId ? incomeType.get(t.linkedIncomeId) ?? null : null,
      };
    });
    // Income's own months: deposits and income records alike, so a month with either can be opened.
    const months = [...new Set([...rows.map((r) => r.date.slice(0, 7)), ...records.map((r) => day(r.incomeDate).slice(0, 7))])].sort();
    const inScope = rows.filter((r) => (query.month ? r.date.startsWith(query.month) : query.year ? r.date.startsWith(String(query.year)) : true));
    const sum = (list: typeof rows) => ({ count: list.length, amount: round2(list.reduce((s, r) => s + r.amount, 0)) });
    const of = (b: IncomingBucket) => sum(inScope.filter((r) => r.bucket === b));
    // Every supported key spelled out, so the returned totals keep their names in the type.
    const totals = { incomeVerified: of("income_verified"), incomeUnconfirmed: of("income_unconfirmed"), pending: of("pending"), financing: of("financing"), loan: of("loan"),
      transfer: of("transfer"), reimbursement: of("reimbursement"), excluded: of("excluded"), other: of("other") };
    const monthly = [...new Set(inScope.map((r) => r.date.slice(0, 7)))].sort().map((m) => ({ month: m,
      ...Object.fromEntries(BUCKETS.map((b) => [TOTAL_KEY[b], round2(inScope.filter((r) => r.date.startsWith(m) && r.bucket === b).reduce((s, r) => s + r.amount, 0))])) }));
    return {
      scope: query.month ? { month: query.month } : query.year ? { year: query.year } : {},
      availability: { months, years: [...new Set(months.map((m) => Number(m.slice(0, 4))))] },
      totals: { ...totals, incoming: sum(inScope) },
      // What still keeps the income picture from being complete: rows waiting for her and incomes nobody confirmed.
      completeness: { pending: totals.pending, unconfirmed: totals.incomeUnconfirmed, complete: totals.pending.count === 0 && totals.incomeUnconfirmed.count === 0 },
      monthly, rows: inScope,
    };
  },

  async classify(userId: number, input: unknown) {
    const body = classifySchema.parse(input);
    if (body.classification !== "income" && body.incomeType) throw ApiError.badRequest("סוג הכנסה מתאים רק לסיווג כהכנסה");
    const result = await withFinancialTransaction(userId, async () => {
      const rows = await ownedDeposits(userId, body.ids);
      const now = new Date().toISOString();
      for (const r of rows) {
        const key = `${DECISION_PREFIX}${r.id}`;
        const prev = await prisma.commitmentDecision.findUnique({ where: { userId_eventKey: { userId, eventKey: key } } });
        const entry: HistoryEntry = { at: now, from: prev?.decision ?? r.resolution, to: body.classification, incomeType: body.incomeType ?? null, note: body.note ?? null };
        const history = [...((prev?.history as HistoryEntry[] | null) ?? []), entry] as unknown as Prisma.InputJsonValue;
        const data = { fingerprint: fingerprint([r.id, day(r.transactionDate), String(r.amount), r.description]), decision: body.classification,
          note: body.classification === "income" ? `type:${body.incomeType ?? "extra"}` : (body.note ?? ""), history };
        if (prev) await prisma.commitmentDecision.update({ where: { id: prev.id }, data });
        else await prisma.commitmentDecision.create({ data: { userId, eventKey: key, ...data,
          eventSnapshot: { date: day(r.transactionDate), amount: String(r.amount), description: r.description, accountId: r.bankAccountId, resolutionBefore: r.resolution } } });
      }
      return reconciliationService.resolveAll(userId);
    });
    await recordActivity(userId, { domain: "bank", action: "update", entityId: body.ids.slice(0, 8).join(","), route: "/incomes?tab=incoming",
      summary: `${body.ids.length} תקבולים סווגו כ"${CLASS_LABELS[body.classification]}"` }).catch(() => undefined);
    return { classified: body.ids.length, changed: result.changed };
  },

  /** Back to what the rules alone say: the row's meaning before her first decision; the history stays. */
  async revert(userId: number, input: unknown) {
    const body = revertSchema.parse(input);
    const result = await withFinancialTransaction(userId, async () => {
      const rows = await ownedDeposits(userId, body.ids);
      for (const r of rows) {
        const prev = await prisma.commitmentDecision.findUnique({ where: { userId_eventKey: { userId, eventKey: `${DECISION_PREFIX}${r.id}` } } });
        if (!prev || prev.decision === "auto") continue;
        const before = (prev.eventSnapshot as { resolutionBefore?: string | null } | null)?.resolutionBefore ?? null;
        const history = [...((prev.history as HistoryEntry[] | null) ?? []), { at: new Date().toISOString(), from: prev.decision, to: "auto" }] as unknown as Prisma.InputJsonValue;
        await prisma.commitmentDecision.update({ where: { id: prev.id }, data: { decision: "auto", note: "", history } });
        await prisma.bankTransaction.update({ where: { id: r.id }, data: { resolution: before } });
      }
      return reconciliationService.resolveAll(userId);
    });
    await recordActivity(userId, { domain: "bank", action: "update", entityId: body.ids.slice(0, 8).join(","), route: "/incomes?tab=incoming",
      summary: `בוטל הסיווג הידני של ${body.ids.length} תקבולים` }).catch(() => undefined);
    return { reverted: body.ids.length, changed: result.changed };
  },
};
