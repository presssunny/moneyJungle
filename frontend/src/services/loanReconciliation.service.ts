import { api } from "./api";

export type InstallmentStatus = "scheduled" | "paid_verified" | "partially_paid" | "overdue_unverified";
export interface BankLine { id: number; date: string; amount: number; description: string; lineKind: string; resolution: string | null; loanRef: string | null }
export interface Installment {
  entryId: number; number: number; date: string; principal: number; interest: number; total: number; sourceBalanceAfter: number; status: InstallmentStatus;
  matched: { bankTransactionIds: number[]; amount: number; principal: number; interest: number; unsplit: number } | null;
  proposal: { bankTransactionIds: number[]; amount: number; evidence: "loan_ref_date_amount" } | null; ambiguous: number;
}
export interface LoanReconciliation {
  loanId: number; name: string; loanNumber: string | null; trackNumber: string | null; status: string; scheduleSource: string;
  reportedBalance: number | null; scheduleOpening: number | null; verifiedOutstanding: number | null;
  nextScheduled: { entryId: number; date: string; total: number; principal: number; interest: number } | null;
  counts: { scheduled: number; paid: number; partial: number; overdue: number };
  installments: Installment[]; fees: BankLine[]; interestRefunds: BankLine[]; evidenceAvailable: boolean;
}
export interface ReconciliationOverview { asOf: string; loans: LoanReconciliation[]; unmatchedBank: BankLine[]; unattributedFees: BankLine[]; unattributedInterestRefunds: BankLine[] }

export const STATUS_LABELS: Record<InstallmentStatus, string> = {
  scheduled: "מתוכנן", paid_verified: "שולם — אומת מול הבנק", partially_paid: "שולם חלקית", overdue_unverified: "מועד עבר — לא אומת",
};

export async function getLoanReconciliation(): Promise<ReconciliationOverview> {
  return (await api.get<ReconciliationOverview>("/loans/reconciliation")).data;
}
export async function matchInstallment(entryId: number, bankTransactionIds: number[]) {
  return (await api.post("/loans/reconciliation/match", { entryId, bankTransactionIds, confirm: true })).data;
}
export async function unmatchInstallments(entryIds: number[]) {
  return (await api.post("/loans/reconciliation/unmatch", { entryIds, confirm: true })).data;
}
