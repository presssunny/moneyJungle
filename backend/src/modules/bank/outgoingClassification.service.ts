import { z } from "zod";
import { prisma, withFinancialTransaction } from "../../config/database";
import { Prisma } from "../../../generated/prisma/client";
import { ApiError } from "../../utils/ApiError";
import { round2 } from "../../utils/money.utils";
import { fingerprint } from "../journey/journey.utils";
import { recordActivity } from "../activity/activity.service";
import { reconciliationService } from "./reconciliation.service";
import { CASH_ALLOC_PREFIX, WITHDRAWAL_CLASSES, WITHDRAWAL_LABELS, WITHDRAWAL_PREFIX, loadCashAllocations, suggestWithdrawal, type WithdrawalClass } from "./outgoingRules";

/**
 * Every outgoing bank row, what it counts as, and her explicit decisions on it (M7.3). Decisions live in
 * commitment_decisions under `withdrawal-class:<id>` with full history — auditable, reversible, kept across imports and
 * resolver passes. Cash she itemized by hand is tied to one withdrawal under `cash-alloc:<expenseId>`, only on her
 * confirmation. Bank rows, amounts, dates and balances are never changed here; nothing is inferred about who got money.
 */
export type OutgoingBucket = "spending" | "cash" | "transfer" | "pending" | "savings" | "loan" | "financing" | "card" | "internal" | "excluded";
const BUCKETS: OutgoingBucket[] = ["spending", "cash", "transfer", "pending", "savings", "loan", "financing", "card", "internal", "excluded"];

const ids = z.array(z.number().int().positive()).min(1).max(500);
export const outgoingClassifySchema = z.object({
  ids, classification: z.enum(WITHDRAWAL_CLASSES), note: z.string().trim().max(200).optional(),
  confirm: z.literal(true, { error: "יש לאשר במפורש את הסיווג" }),
}).strict();
export const outgoingRevertSchema = z.object({ ids, confirm: z.literal(true, { error: "יש לאשר במפורש את הביטול" }) }).strict();
export const cashAllocateSchema = z.object({
  withdrawalId: z.number().int().positive(), expenseIds: z.array(z.number().int().positive()).min(1).max(200),
  confirm: z.literal(true, { error: "יש לאשר במפורש את השיוך" }),
}).strict();
export const cashUnallocateSchema = z.object({ expenseIds: z.array(z.number().int().positive()).min(1).max(200), confirm: z.literal(true, { error: "יש לאשר במפורש את ביטול השיוך" }) }).strict();
export const outgoingOverviewQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  accountId: z.coerce.number().int().positive().optional(),
});

type HistoryEntry = { at: string; from: string | null; to: string; note?: string | null };
const day = (d: Date) => d.toISOString().slice(0, 10);

function bucketOf(resolution: string | null): OutgoingBucket {
  switch (resolution) {
    case "expense": case "gift": return "spending";
    case "cash_withdrawal": return "cash";
    case "transfer_out": return "transfer";
    case "outgoing_review": case null: return "pending";
    case "savings_deposit": return "savings";
    case "debt_reduction": case "loan_repayment_unsplit": return "loan";
    case "financing_charge": return "financing";
    case "credit_card_settled": case "credit_card_unitemized": return "card";
    case "internal_transfer": return "internal";
    default: return "excluded";
  }
}

/** Only ordinary rows are hers to classify here: card bills, loan and interest lines have their own reconciliation. */
const classifiable = (t: { lineKind: string; resolution: string | null }) => t.lineKind === "standard" && t.resolution !== "manual_excluded";

async function ownedWithdrawals(userId: number, rowIds: number[]) {
  const rows = await prisma.bankTransaction.findMany({ where: { userId, id: { in: rowIds } } });
  if (rows.length !== new Set(rowIds).size) throw ApiError.notFound("חלק מהתנועות לא נמצאו");
  if (rows.some((r) => r.type === "deposit")) throw ApiError.badRequest("אפשר לסווג כאן רק כסף שיצא מהחשבון");
  if (rows.some((r) => !classifiable(r))) throw ApiError.conflict("חיובי כרטיס, הלוואות, ריבית ושורות שהוחרגו מסווגים במסך ההתאמה");
  return rows;
}

async function assertNoCashTied(userId: number, rowIds: number[]) {
  const tied = await loadCashAllocations(userId);
  const busy = rowIds.filter((id) => tied.has(id));
  if (busy.length) throw ApiError.conflict(`למשיכות ${busy.join(", ")} משויכות הוצאות מזומן — יש לבטל קודם את השיוך`);
}

export const outgoingClassification = {
  async overview(userId: number, query: { year?: number; month?: string; accountId?: number } = {}) {
    const [all, decisions, allocations] = await Promise.all([
      prisma.bankTransaction.findMany({ where: { userId, type: { not: "deposit" } }, orderBy: [{ transactionDate: "asc" }, { id: "asc" }], include: { bankAccount: { select: { id: true, bankName: true, accountName: true } } } }),
      prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: WITHDRAWAL_PREFIX } } }),
      loadCashAllocations(userId),
    ]);
    const decisionOf = new Map(decisions.map((d) => [Number(d.eventKey.slice(WITHDRAWAL_PREFIX.length)), d]));
    const accounts = new Map<number, string>();
    const rows = all.map((t) => {
      const account = [t.bankAccount.bankName, t.bankAccount.accountName].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ");
      accounts.set(t.bankAccountId, account);
      const d = decisionOf.get(t.id);
      const active = d && (WITHDRAWAL_CLASSES as readonly string[]).includes(d.decision) ? d : undefined;
      const suggestion = suggestWithdrawal(t.description);
      return {
        id: t.id, date: day(t.transactionDate), amount: round2(Number(t.amount)), description: t.description ?? "", account, accountId: t.bankAccountId,
        lineKind: t.lineKind, resolution: t.resolution, bucket: bucketOf(t.resolution), classifiable: classifiable(t),
        suggestion: { ...suggestion, label: WITHDRAWAL_LABELS[suggestion.classification] },
        decision: active ? { classification: active.decision as WithdrawalClass, label: WITHDRAWAL_LABELS[active.decision as WithdrawalClass], decidedAt: active.updatedAt.toISOString() } : null,
        history: ((d?.history as HistoryEntry[] | null) ?? []).length,
        expenseId: t.linkedExpenseId, categoryId: t.categoryId,
        cash: allocations.get(t.id) ?? null,
      };
    });
    const months = [...new Set(rows.map((r) => r.date.slice(0, 7)))].sort();
    const inScope = rows.filter((r) => (query.accountId ? r.accountId === query.accountId : true)
      && (query.month ? r.date.startsWith(query.month) : query.year ? r.date.startsWith(String(query.year)) : true));
    const sum = (list: typeof rows) => ({ count: list.length, amount: round2(list.reduce((s, r) => s + r.amount, 0)) });
    const totals = Object.fromEntries(BUCKETS.map((b) => [b, sum(inScope.filter((r) => r.bucket === b))])) as Record<OutgoingBucket, { count: number; amount: number }>;
    // Manual cash expenses she can still tie to a withdrawal — none is ever tied automatically.
    const tied = new Set([...allocations.values()].flatMap((a) => a.expenseIds));
    const manualCash = await prisma.expense.findMany({ where: { userId, source: "manual" }, orderBy: { expenseDate: "asc" }, select: { id: true, amount: true, expenseDate: true, businessName: true, description: true } });
    return {
      scope: { ...(query.month ? { month: query.month } : query.year ? { year: query.year } : {}), ...(query.accountId ? { accountId: query.accountId } : {}) },
      availability: { months, years: [...new Set(months.map((m) => Number(m.slice(0, 4))))], accounts: [...accounts].map(([id, name]) => ({ id, name })) },
      totals: { ...totals, outgoing: sum(inScope) },
      rows: inScope,
      manualExpenses: manualCash.map((e) => ({ id: e.id, amount: round2(Number(e.amount)), date: day(e.expenseDate), name: e.businessName ?? e.description ?? "", tied: tied.has(e.id) })),
    };
  },

  async classify(userId: number, input: unknown) {
    const body = outgoingClassifySchema.parse(input);
    const result = await withFinancialTransaction(userId, async () => {
      const rows = await ownedWithdrawals(userId, body.ids);
      if (body.classification !== "cash_withdrawal") await assertNoCashTied(userId, body.ids);
      const now = new Date().toISOString();
      for (const r of rows) {
        const key = `${WITHDRAWAL_PREFIX}${r.id}`;
        const prev = await prisma.commitmentDecision.findUnique({ where: { userId_eventKey: { userId, eventKey: key } } });
        const entry: HistoryEntry = { at: now, from: prev?.decision ?? r.resolution, to: body.classification, note: body.note ?? null };
        const history = [...((prev?.history as HistoryEntry[] | null) ?? []), entry] as unknown as Prisma.InputJsonValue;
        const data = { fingerprint: fingerprint([r.id, day(r.transactionDate), String(r.amount), r.description]), decision: body.classification, note: body.note ?? "", history, bankTransactionId: r.id };
        if (prev) await prisma.commitmentDecision.update({ where: { id: prev.id }, data });
        else await prisma.commitmentDecision.create({ data: { userId, eventKey: key, ...data,
          eventSnapshot: { date: day(r.transactionDate), amount: String(r.amount), description: r.description, accountId: r.bankAccountId, resolutionBefore: r.resolution } } });
      }
      return reconciliationService.resolveAll(userId);
    });
    await recordActivity(userId, { domain: "bank", action: "update", entityId: body.ids.slice(0, 8).join(","), route: "/transactions",
      summary: `${body.ids.length} תשלומים סווגו כ"${WITHDRAWAL_LABELS[body.classification]}"` }).catch(() => undefined);
    return { classified: body.ids.length, changed: result.changed };
  },

  /** Back to the row's meaning before her first decision; the history stays. */
  async revert(userId: number, input: unknown) {
    const body = outgoingRevertSchema.parse(input);
    const result = await withFinancialTransaction(userId, async () => {
      const rows = await ownedWithdrawals(userId, body.ids);
      await assertNoCashTied(userId, body.ids);
      for (const r of rows) {
        const prev = await prisma.commitmentDecision.findUnique({ where: { userId_eventKey: { userId, eventKey: `${WITHDRAWAL_PREFIX}${r.id}` } } });
        if (!prev || prev.decision === "auto") continue;
        const before = (prev.eventSnapshot as { resolutionBefore?: string | null } | null)?.resolutionBefore ?? null;
        const history = [...((prev.history as HistoryEntry[] | null) ?? []), { at: new Date().toISOString(), from: prev.decision, to: "auto" }] as unknown as Prisma.InputJsonValue;
        await prisma.commitmentDecision.update({ where: { id: prev.id }, data: { decision: "auto", note: "", history } });
        await prisma.bankTransaction.update({ where: { id: r.id }, data: { resolution: before } });
      }
      return reconciliationService.resolveAll(userId);
    });
    await recordActivity(userId, { domain: "bank", action: "update", entityId: body.ids.slice(0, 8).join(","), route: "/transactions",
      summary: `בוטל הסיווג הידני של ${body.ids.length} תשלומים` }).catch(() => undefined);
    return { reverted: body.ids.length, changed: result.changed };
  },

  /** Tie manual cash expenses to one withdrawal she marked as cash; the withdrawal then counts only the rest. */
  async allocateCash(userId: number, input: unknown) {
    const body = cashAllocateSchema.parse(input);
    const result = await withFinancialTransaction(userId, async () => {
      const w = await prisma.bankTransaction.findFirst({ where: { id: body.withdrawalId, userId } });
      if (!w) throw ApiError.notFound("המשיכה לא נמצאה");
      if (w.resolution !== "cash_withdrawal") throw ApiError.conflict("אפשר לשייך הוצאות מזומן רק למשיכה שסווגה כמשיכת מזומן");
      const expenses = await prisma.expense.findMany({ where: { userId, id: { in: body.expenseIds } } });
      if (expenses.length !== new Set(body.expenseIds).size) throw ApiError.notFound("חלק מההוצאות לא נמצאו");
      if (expenses.some((e) => e.source !== "manual")) throw ApiError.badRequest("אפשר לשייך רק הוצאות מזומן שנרשמו ידנית");
      const current = await loadCashAllocations(userId);
      const tied = new Set([...current.values()].flatMap((a) => a.expenseIds));
      if (expenses.some((e) => tied.has(e.id))) throw ApiError.conflict("חלק מההוצאות כבר משויכות למשיכה");
      const total = round2((current.get(w.id)?.total ?? 0) + expenses.reduce((s, e) => s + Number(e.amount), 0));
      if (total > round2(Number(w.amount))) throw ApiError.badRequest(`סכום ההוצאות (${total}) גדול מסכום המשיכה (${round2(Number(w.amount))})`);
      const now = new Date().toISOString();
      for (const e of expenses) {
        const key = `${CASH_ALLOC_PREFIX}${e.id}`;
        const prev = await prisma.commitmentDecision.findUnique({ where: { userId_eventKey: { userId, eventKey: key } } });
        const history = [...((prev?.history as HistoryEntry[] | null) ?? []), { at: now, from: prev?.decision ?? null, to: `allocated:${w.id}` }] as unknown as Prisma.InputJsonValue;
        const data = { fingerprint: fingerprint([e.id, w.id, String(e.amount)]), decision: "allocated", note: `withdrawal:${w.id}`, bankTransactionId: w.id, history };
        if (prev) await prisma.commitmentDecision.update({ where: { id: prev.id }, data });
        else await prisma.commitmentDecision.create({ data: { userId, eventKey: key, ...data, eventSnapshot: { expenseId: e.id, amount: String(e.amount), withdrawalId: w.id } } });
      }
      return reconciliationService.resolveAll(userId);
    });
    await recordActivity(userId, { domain: "bank", action: "update", entityId: String(body.withdrawalId), route: "/transactions",
      summary: `${body.expenseIds.length} הוצאות מזומן שויכו למשיכה` }).catch(() => undefined);
    return { allocated: body.expenseIds.length, changed: result.changed };
  },

  async unallocateCash(userId: number, input: unknown) {
    const body = cashUnallocateSchema.parse(input);
    const result = await withFinancialTransaction(userId, async () => {
      const keys = body.expenseIds.map((id) => `${CASH_ALLOC_PREFIX}${id}`);
      const rows = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { in: keys }, decision: "allocated" } });
      if (rows.length !== new Set(keys).size) throw ApiError.notFound("חלק מההוצאות אינן משויכות למשיכה");
      const now = new Date().toISOString();
      for (const r of rows) {
        const history = [...((r.history as HistoryEntry[] | null) ?? []), { at: now, from: r.decision, to: "released" }] as unknown as Prisma.InputJsonValue;
        await prisma.commitmentDecision.update({ where: { id: r.id }, data: { decision: "released", history } });
      }
      return reconciliationService.resolveAll(userId);
    });
    await recordActivity(userId, { domain: "bank", action: "update", entityId: body.expenseIds.slice(0, 8).join(","), route: "/transactions",
      summary: `בוטל שיוך של ${body.expenseIds.length} הוצאות מזומן` }).catch(() => undefined);
    return { released: body.expenseIds.length, changed: result.changed };
  },
};
