import { api } from "./api";

export type BillingModel = "unknown" | "full_monthly" | "fixed_repayment" | "revolving";
export type Certainty = "verified" | "user_reported" | "estimated" | "unknown";
type Valued = { amount: number; certainty: Certainty; asOf: string } | null;
export interface CardStatement {
  id: number; closingDate: string; dueDate: string | null; previousBalance: number | null; statementBalance: number | null; minimumDue: number | null;
  scheduled: { amount: number; certainty: Certainty } | null; actual: number; status: string; financingCharges: number | null; fees: number | null;
  creditLimit: number | null; availableCredit: number | null; source: string; certainty: Certainty; evidence: string | null; verifiedAt: string | null;
  payments: Array<{ id: number; bankTransactionId: number; amount: number; date: string }>;
}
export interface CardBilling {
  cardId: number; name: string; issuer: string; lastFour: string | null; billingModel: BillingModel;
  terms: { id: number; effectiveFrom: string; effectiveTo: string | null; billingModel: BillingModel; creditLimit: number | null; fixedRepayment: number | null; billingDay: number | null;
    annualRate: number | null; monthlyFee: number | null; source: string; certainty: Certainty; evidence: string | null; verifiedAt: string | null } | null;
  termsHistory: Array<{ id: number; effectiveFrom: string; effectiveTo: string | null; billingModel: BillingModel; source: string }>;
  statements: CardStatement[];
  outstanding: (Valued & { statementId: number }) | null; creditLimit: Valued; availableCredit: Valued;
  nextScheduledDebit: { statementId: number; dueDate: string; amount: number; certainty: Certainty } | null;
  financing: { total: number; count: number; byMonth: Record<string, number>; fromStatements: number };
  futureCharges: { count: number; amount: number; cashFlowSource: "statement" | "card_rows" | "unknown" };
}
export interface BillingOverview { asOf: string; cards: CardBilling[]; unmatchedRepayments: Array<{ id: number; date: string; amount: number; description: string; resolution: string | null; remaining: number }> }

export const MODEL_LABELS: Record<BillingModel, string> = { unknown: "לא ידוע", full_monthly: "חיוב מלא חודשי", fixed_repayment: "החזר קבוע", revolving: "אשראי מתגלגל" };
export const CERTAINTY_LABELS: Record<Certainty, string> = { verified: "מאומת", user_reported: "דיווח שלך", estimated: "הערכה", unknown: "לא ידוע" };
export const STATUS_LABELS: Record<string, string> = { paid_as_scheduled: "שולם כמתוכנן", partial: "שולם חלקית", unpaid: "לא שולם", upcoming: "טרם הגיע מועדו", unknown: "לא ידוע", paid_unknown_obligation: "שולם — החיוב לא ידוע" };

export async function getBilling(): Promise<BillingOverview> { return (await api.get<BillingOverview>("/credit/billing")).data; }
export async function billingAction(path: "terms" | "terms/end" | "terms/remove" | "statements" | "statements/remove" | "allocate" | "release", body: Record<string, unknown>) {
  return (await api.post(`/credit/billing/${path}`, { ...body, confirm: true })).data;
}
