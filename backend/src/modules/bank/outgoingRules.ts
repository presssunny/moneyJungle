import { prisma } from "../../config/database";

/**
 * What money leaving her bank account can mean (M7.3), and what its own wording suggests. Wording-only rules — no
 * payee lists, nothing user-specific. A suggestion is never applied to a row that already has a meaning; on a new row
 * only a proven purchase (a merchant, a standing order, a direct debit) counts as spending — cash, cheques, transfers,
 * savings and loan wording wait for her decision.
 */
export const WITHDRAWAL_CLASSES = ["expense", "cash_withdrawal", "transfer_out", "gift", "internal_transfer", "savings", "loan_repayment", "pending"] as const;
export type WithdrawalClass = (typeof WITHDRAWAL_CLASSES)[number];
export const WITHDRAWAL_PREFIX = "withdrawal-class:";
/** A manual cash expense she tied to one withdrawal: `cash-alloc:<expenseId>`, bankTransactionId = the withdrawal. */
export const CASH_ALLOC_PREFIX = "cash-alloc:";
export const WITHDRAWAL_LABELS: Record<WithdrawalClass, string> = {
  expense: "הוצאה", cash_withdrawal: "משיכת מזומן", transfer_out: "העברה לאחרים", gift: "מתנה",
  internal_transfer: "העברה בין חשבונות שלי", savings: "הפקדה לחיסכון", loan_repayment: "החזר הלוואה — להתאמה", pending: "ממתין לסיווג",
};

export type WithdrawalSuggestion = { classification: WithdrawalClass; proven: boolean; reason: string };
const RULES: Array<[RegExp, WithdrawalClass, string]> = [
  [/כספומט|סניפומט|מזומן/, "cash_withdrawal", "משיכת מזומן — לא ידוע על מה הוצא"],
  [/שיק|צ'ק|המחאה/, "pending", "שיק — המוטב והמטרה לא מופיעים בתיאור"],
  [/חיסכון|פיקדון|פקדון|קופ"?ג|השתלמות/, "savings", "ניסוח של חיסכון או פיקדון"],
  [/הלווא|הלוו/, "loan_repayment", "ניסוח של הלוואה — דורש התאמה ללוח הסילוקין"],
  // "ביט" only as a whole word, so ביטוח (insurance) stays a direct debit.
  [/העבר|העב\.|(^|[\s\-])ביט($|[\s\-])|פייבוקס|\bpaybox\b|\bbit\b/i, "transfer_out", "העברה — לא ידוע למי ולמה"],
];

export function suggestWithdrawal(description: string | null): WithdrawalSuggestion {
  const text = description ?? "";
  for (const [re, classification, reason] of RULES) if (re.test(text)) return { classification, proven: false, reason };
  return { classification: "expense", proven: true, reason: "בית עסק, הוראת קבע או חיוב ישיר" };
}

export async function loadWithdrawalDecisions(userId: number) {
  const rows = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: WITHDRAWAL_PREFIX } } });
  const out = new Map<number, WithdrawalClass>();
  for (const r of rows) if ((WITHDRAWAL_CLASSES as readonly string[]).includes(r.decision)) out.set(Number(r.eventKey.slice(WITHDRAWAL_PREFIX.length)), r.decision as WithdrawalClass);
  return out;
}

/** Active cash associations: withdrawal id → the manual cash expenses tied to it and their sum. */
export async function loadCashAllocations(userId: number) {
  const rows = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: CASH_ALLOC_PREFIX }, decision: "allocated" } });
  const expenseIds = rows.map((r) => Number(r.eventKey.slice(CASH_ALLOC_PREFIX.length)));
  const expenses = new Map((await prisma.expense.findMany({ where: { userId, id: { in: expenseIds } }, select: { id: true, amount: true } })).map((e) => [e.id, Number(e.amount)]));
  const out = new Map<number, { expenseIds: number[]; total: number }>();
  for (const r of rows) {
    const expenseId = Number(r.eventKey.slice(CASH_ALLOC_PREFIX.length));
    const amount = expenses.get(expenseId);
    const withdrawalId = r.bankTransactionId ?? 0;
    if (amount === undefined || !withdrawalId) continue; // a deleted expense frees its part of the withdrawal again
    const entry = out.get(withdrawalId) ?? { expenseIds: [], total: 0 };
    entry.expenseIds.push(expenseId);entry.total = Math.round((entry.total + amount) * 100) / 100;
    out.set(withdrawalId, entry);
  }
  return out;
}
