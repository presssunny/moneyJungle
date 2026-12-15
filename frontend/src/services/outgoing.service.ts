import { api } from "./api";

export type OutgoingBucket = "spending" | "cash" | "transfer" | "pending" | "savings" | "loan" | "financing" | "card" | "internal" | "excluded";
export type WithdrawalClass = "expense" | "cash_withdrawal" | "transfer_out" | "gift" | "internal_transfer" | "savings" | "loan_repayment" | "pending";
type Sum = { count: number; amount: number };
export interface OutgoingRow {
  id: number; date: string; amount: number; description: string; account: string; accountId: number; lineKind: string; resolution: string | null;
  bucket: OutgoingBucket; classifiable: boolean;
  suggestion: { classification: WithdrawalClass; proven: boolean; reason: string; label: string };
  decision: { classification: WithdrawalClass; label: string; decidedAt: string } | null; history: number;
  expenseId: number | null; categoryId: number | null; cash: { expenseIds: number[]; total: number } | null;
}
export interface OutgoingOverview {
  scope: { month?: string; year?: number; accountId?: number };
  availability: { months: string[]; years: number[]; accounts: Array<{ id: number; name: string }> };
  totals: Record<OutgoingBucket | "outgoing", Sum>;
  rows: OutgoingRow[];
  manualExpenses: Array<{ id: number; amount: number; date: string; name: string; tied: boolean }>;
}

export const OUT_BUCKET_LABELS: Record<OutgoingBucket, string> = {
  spending: "הוצאה", cash: "משיכת מזומן", transfer: "העברה לאחרים", pending: "ממתין לסיווג", savings: "חיסכון", loan: "הלוואות",
  financing: "מימון", card: "חיובי כרטיס", internal: "העברה בין חשבונות", excluded: "הוחרג",
};
export const WITHDRAWAL_OPTIONS: Array<{ value: WithdrawalClass; label: string }> = [
  { value: "expense", label: "הוצאה" }, { value: "cash_withdrawal", label: "משיכת מזומן" }, { value: "transfer_out", label: "העברה לאחרים" },
  { value: "gift", label: "מתנה" }, { value: "internal_transfer", label: "העברה בין חשבונות שלי" }, { value: "savings", label: "הפקדה לחיסכון — לא הוצאה" },
  { value: "loan_repayment", label: "החזר הלוואה — דורש התאמה" }, { value: "pending", label: "ממתין לסיווג" },
];

export async function getOutgoing(scope: { month?: string; year?: number; accountId?: number } = {}): Promise<OutgoingOverview> {
  return (await api.get<OutgoingOverview>("/bank/outgoing", { params: scope })).data;
}
export async function classifyOutgoing(ids: number[], classification: WithdrawalClass) {
  return (await api.post("/bank/outgoing/classify", { ids, classification, confirm: true })).data;
}
export async function revertOutgoing(ids: number[]) {
  return (await api.post("/bank/outgoing/revert", { ids, confirm: true })).data;
}
export async function allocateCash(withdrawalId: number, expenseIds: number[]) {
  return (await api.post("/bank/outgoing/cash-allocate", { withdrawalId, expenseIds, confirm: true })).data;
}
export async function unallocateCash(expenseIds: number[]) {
  return (await api.post("/bank/outgoing/cash-unallocate", { expenseIds, confirm: true })).data;
}
