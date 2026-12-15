import { api } from "./api";

export type IncomingBucket = "income_verified" | "income_unconfirmed" | "pending" | "financing" | "loan" | "transfer" | "reimbursement" | "excluded" | "other";
export type DepositClass = "income" | "pending" | "loan_drawdown" | "interest_refund" | "internal_transfer" | "reimbursement";
export interface IncomingRow {
  id: number; date: string; amount: number; description: string; account: string; accountId: number; resolution: string | null; bucket: IncomingBucket;
  suggestion: { classification: DepositClass; incomeType?: string; proven: boolean; reason: string; label: string };
  decision: { classification: DepositClass; label: string; decidedAt: string } | null; history: number; incomeId: number | null; incomeType: string | null;
}
type Sum = { count: number; amount: number };
export interface IncomingOverview {
  scope: { month?: string; year?: number };
  availability: { months: string[]; years: number[] };
  totals: Record<"incomeVerified" | "incomeUnconfirmed" | "pending" | "financing" | "loan" | "transfer" | "reimbursement" | "excluded" | "other" | "incoming", Sum>;
  completeness: { pending: Sum; unconfirmed: Sum; complete: boolean };
  monthly: Array<{ month: string } & Record<string, number>>;
  rows: IncomingRow[];
}

export const BUCKET_LABELS: Record<IncomingBucket, string> = {
  income_verified: "הכנסה מאומתת", income_unconfirmed: "הכנסה — טרם אושרה", pending: "ממתין לסיווג", financing: "החזר מימון",
  loan: "הלוואה", transfer: "העברה בין חשבונות", reimbursement: "החזר כספי", excluded: "הוחרג", other: "אחר",
};
export const CLASS_OPTIONS: Array<{ value: DepositClass; label: string }> = [
  { value: "income", label: "הכנסה" }, { value: "pending", label: "ממתין לסיווג" }, { value: "loan_drawdown", label: "קבלת הלוואה — לא הכנסה" },
  { value: "interest_refund", label: "החזר ריבית — מקטין הוצאות מימון" }, { value: "internal_transfer", label: "העברה בין חשבונות שלי" }, { value: "reimbursement", label: "החזר כספי — לא הכנסה" },
];

export async function getIncoming(scope: { month?: string; year?: number } = {}): Promise<IncomingOverview> {
  return (await api.get<IncomingOverview>("/bank/incoming", { params: scope })).data;
}
export async function classifyIncoming(ids: number[], classification: DepositClass, incomeType?: string) {
  return (await api.post("/bank/incoming/classify", { ids, classification, ...(classification === "income" && incomeType ? { incomeType } : {}), confirm: true })).data;
}
export async function revertIncoming(ids: number[]) {
  return (await api.post("/bank/incoming/revert", { ids, confirm: true })).data;
}
