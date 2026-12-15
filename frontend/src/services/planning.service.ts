import { uploadSession, type ImportSession } from "./journey.service";
import { sharedGet } from "./queryCache";
/** Services for planning domains: categories, payment methods, bank, recurring, subscriptions, savings, family, alerts, settings. */

import type {
  Asset,
  AssetType,
  BalanceDetail,
  BankStatementImport,
  BankAccount,
  BankTotals,
  BankTransaction,
  Category,
  CategoryRule,
  FamilyMember,
  FamilyRelation,
  PaymentMethod,
  RecurringPayment,
  GoalType,
  SavingsGoal,
  SavingsGoalList,
  Settings,
  Subscription,
  SubscriptionCandidate,
} from "../types/models";
import { api } from "./api";

// ---------- Categories & rules ----------

export async function listCategories(): Promise<Category[]> {
  return sharedGet("/categories");
}

export async function createCategory(input: { name: string; type: string; color?: string | null; icon?: string | null }): Promise<Category> {
  const { data } = await api.post("/categories", input);
  return data;
}

export async function updateCategory(id: number, input: Partial<{ name: string; type: string; color: string | null; icon: string | null }>): Promise<Category> {
  const { data } = await api.patch(`/categories/${id}`, input);
  return data;
}

export async function deleteCategory(id: number): Promise<void> {
  await api.delete(`/categories/${id}`);
}

export async function listRules(): Promise<CategoryRule[]> {
  const { data } = await api.get("/categories/rules");
  return data;
}

export async function createRule(input: { keyword: string; categoryId: number }): Promise<CategoryRule> {
  const { data } = await api.post("/categories/rules", input);
  return data;
}

export async function deleteRule(id: number): Promise<void> {
  await api.delete(`/categories/rules/${id}`);
}

// ---------- Payment methods ----------

export async function listPaymentMethods(): Promise<PaymentMethod[]> {
  return sharedGet("/payment-methods");
}

export async function createPaymentMethod(input: { name: string; type: string }): Promise<PaymentMethod> {
  const { data } = await api.post("/payment-methods", input);
  return data;
}

export async function updatePaymentMethod(id: number, input: Partial<{ name: string; type: string }>): Promise<PaymentMethod> {
  const { data } = await api.patch(`/payment-methods/${id}`, input);
  return data;
}

export async function deletePaymentMethod(id: number): Promise<void> {
  await api.delete(`/payment-methods/${id}`);
}

// ---------- Bank ----------

export interface BankAccountInput {
  bankName: string;
  accountName: string;
  /** What the bank shows today; left out when she does not know it. */
  currentBalance?: number;
}

export async function listBankAccountsWithTotals(): Promise<{ accounts: BankAccount[]; totals: BankTotals }> {
  const { data } = await api.get("/bank/accounts");
  return data;
}

export async function listBankAccounts(): Promise<BankAccount[]> {
  return (await listBankAccountsWithTotals()).accounts;
}

export async function createBankAccount(input: BankAccountInput): Promise<BankAccount> {
  const { data } = await api.post("/bank/accounts", input);
  return data;
}

export async function updateBankAccount(id: number, input: Partial<BankAccountInput>): Promise<BankAccount> {
  const { data } = await api.patch(`/bank/accounts/${id}`, input);
  return data;
}

export async function deleteBankAccount(id: number): Promise<void> {
  await api.delete(`/bank/accounts/${id}`);
}

export async function listBankStatements(accountId: number): Promise<BankStatementImport[]> {
  const { data } = await api.get(`/bank/accounts/${accountId}/statements`);
  return data;
}

/** State the balance the bank shows as of a date, anchoring the account. */
export async function setBankAnchor(
  accountId: number,
  input: { balance: number; asOf: string }
): Promise<BalanceDetail> {
  const { data } = await api.post(`/bank/accounts/${accountId}/anchor`, input);
  return data;
}

export async function listBankTransactions(accountId: number): Promise<BankTransaction[]> {
  const { data } = await api.get(`/bank/accounts/${accountId}/transactions`);
  return data;
}

export async function createBankTransaction(
  accountId: number,
  input: { transactionDate: string; description?: string | null; amount: number; type: string; categoryId?: number | null }
): Promise<BankTransaction> {
  const { data } = await api.post(`/bank/accounts/${accountId}/transactions`, input);
  return data;
}

export async function deleteBankTransaction(id: number): Promise<void> {
  await api.delete(`/bank/transactions/${id}`);
}

export type BankImportResult = ImportSession;
export async function importBankStatement(accountId:number,file:File):Promise<ImportSession> {
 return uploadSession(file,{kind:"bank",accountId});
}

// ---------- Bank reconciliation ----------

/**
 * What a bank row turned out to MEAN. Mirrors `BankResolution` on the server —
 * the labels come with the payload, so the wording lives in one place.
 */
export type BankResolution =
  | "income"
  | "expense"
  | "financing_charge"
  | "financing_credit"
  | "debt_reduction"
  | "loan_repayment_unsplit"
  | "loan_drawdown"
  | "credit_card_settled"
  | "credit_card_unitemized"
  | "internal_transfer"
  | "manual_excluded"
  | "income_review"
  | "reimbursement"
  | "outgoing_review"
  | "cash_withdrawal"
  | "transfer_out"
  | "gift"
  | "savings_deposit";

export interface ReconcileRow {
  id: number;
  date: string;
  description: string;
  amount: number;
  type: string;
  lineKind: string;
  loanRef: string | null;
  reconcileStatus: string;
  resolution: BankResolution | null;
  resolutionLabel: string | null;
  /** Hebrew reason for the decision — always shown next to the row. */
  reconcileNote: string | null;
  needsReview: boolean;
  linkedIncomeId: number | null;
  linkedLoanId: number | null;
  linkedExpenseId: number | null;
  suggestedIncomeType?: string;
  suggestedIncomeLabel?: string;
}

export interface ReconcileLoanGroup {
  loanRef: string | null;
  label: string;
  principalTotal: number;
  interestTotal: number;
  mixedTotal: number;
  count: number;
  rows: ReconcileRow[];
}

export interface ReconciliationView {
  summary: {
    total: number;
    pending: number;
    done: number;
    excluded: number;
    /** Rows with no meaning at all. Anything above 0 is money falling through. */
    unresolved: number;
    needsReview: number;
    income: number;
    spend: number;
    financingNet: number;
    debtReduction: number;
    unitemizedCard: number;
    settledCard: number;
    internalTransfer: number;
  };
  byResolution: Array<{
    resolution: BankResolution | "unresolved";
    label: string;
    count: number;
    total: number;
    rows: ReconcileRow[];
  }>;
  needsReview: ReconcileRow[];
  incomeCandidates: ReconcileRow[];
  loanGroups: ReconcileLoanGroup[];
  standardSpend: ReconcileRow[];
  financingLines: ReconcileRow[];
  creditCardPayments: ReconcileRow[];
  done: ReconcileRow[];
}

export async function getReconciliation(): Promise<ReconciliationView> {
  const { data } = await api.get("/bank/reconciliation");
  return data;
}

/** One bucket of a resolve pass: how many rows and how much money. */
export interface ResolveBucket {
  count: number;
  total: number;
}

/** What one resolve pass decided, bucket by bucket. */
export interface ResolveResult {
  changed: number;
  income: ResolveBucket;
  spend: ResolveBucket;
  financingCharged: ResolveBucket;
  financingCredited: ResolveBucket;
  debtReduction: ResolveBucket;
  loanUnsplit: ResolveBucket;
  loanDrawdown: ResolveBucket;
  cardSettled: ResolveBucket;
  cardUnitemized: ResolveBucket;
  internalTransfer: ResolveBucket;
  manualExcluded: ResolveBucket;
  /** Must stay 0 — a row the resolver could not give a meaning to. */
  unresolved: ResolveBucket;
}

export async function reconcileAuto(): Promise<ResolveResult> {
  const { data } = await api.post("/bank/reconciliation/auto");
  return data;
}

/** Loan activity as the bank statement reports it — no invented loan terms. */
export interface StatementLoanGroup {
  loanRef: string | null;
  label: string;
  principalPaid: number;
  interestPaid: number;
  interestRefunded: number;
  unsplitPaid: number;
  drawdown: number;
  linkedLoanId: number | null;
  months: string[];
  rows: Array<{
    id: number;
    date: string;
    description: string;
    amount: number;
    lineKind: string;
    resolution: string | null;
    note: string | null;
  }>;
}

export interface StatementLoanActivity {
  groups: StatementLoanGroup[];
  totals: {
    principalPaid: number;
    interestPaid: number;
    interestRefunded: number;
    unsplitPaid: number;
    drawdown: number;
    debtReduction: number;
  };
}

export async function getStatementLoanActivity(): Promise<StatementLoanActivity> {
  const { data } = await api.get("/bank/reconciliation/loans");
  return data;
}

export async function reconcileIncome(id: number, input: { type: string; description?: string | null }): Promise<void> {
  await api.post(`/bank/reconciliation/${id}/income`, input);
}

export async function reconcileExpense(id: number, input: { categoryId?: number | null }): Promise<void> {
  await api.post(`/bank/reconciliation/${id}/expense`, input);
}

export interface ReconcileLoanInput {
  loanId?: number;
  transactionIds: number[];
  loanName?: string;
  loanType?: string;
  lenderName?: string | null;
  originalAmount?: number;
  currentBalance?: number;
  annualInterestRate?: number;
  monthlyPayment?: number;
  startDate?: string;
}

export async function reconcileLoan(input: ReconcileLoanInput): Promise<void> {
  await api.post("/bank/reconciliation/loan", input);
}

export async function reconcileExclude(id: number): Promise<void> {
  await api.post(`/bank/reconciliation/${id}/exclude`);
}

export async function reconcileReset(id: number): Promise<void> {
  await api.post(`/bank/reconciliation/${id}/reset`);
}

// ---------- Recurring payments ----------

export interface RecurringInput {
  name: string;
  amount: number;
  categoryId?: number | null;
  paymentMethodId?: number | null;
  frequency: string;
  nextPaymentDate: string;
}

export async function listRecurring(): Promise<{ items: RecurringPayment[]; monthlyTotal: number }> {
  const { data } = await api.get("/recurring");
  return data;
}

export async function createRecurring(input: RecurringInput): Promise<RecurringPayment> {
  const { data } = await api.post("/recurring", input);
  return data;
}

export async function updateRecurring(id: number, input: Partial<RecurringInput>): Promise<RecurringPayment> {
  const { data } = await api.patch(`/recurring/${id}`, input);
  return data;
}

export async function deleteRecurring(id: number): Promise<void> {
  await api.delete(`/recurring/${id}`);
}

// ---------- Subscriptions ----------

export interface SubscriptionInput {
  name: string;
  amount: number;
  billingDate: string;
  frequency: string;
  status?: string;
}

export async function listSubscriptions(): Promise<{
  items: Subscription[];
  monthlyTotal: number;
  /** Yearly cost of the active subscriptions, normalised on the server (§4). */
  annualTotal: number;
  activeCount: number;
}> {
  const { data } = await api.get("/subscriptions");
  return data;
}

export async function createSubscription(input: SubscriptionInput): Promise<Subscription> {
  const { data } = await api.post("/subscriptions", input);
  return data;
}

export async function updateSubscription(id: number, input: Partial<SubscriptionInput>): Promise<Subscription> {
  const { data } = await api.patch(`/subscriptions/${id}`, input);
  return data;
}

export async function deleteSubscription(id: number): Promise<void> {
  await api.delete(`/subscriptions/${id}`);
}

export async function getSubscriptionCandidates(): Promise<SubscriptionCandidate[]> {
  const { data } = await api.get("/subscriptions/candidates");
  return data;
}

// ---------- Savings goals ----------

export interface SavingsGoalInput {
  goalName: string;
  goalType?: GoalType;
  loanId?: number;
  targetAmount?: number;
  currentAmount?: number;
  monthlyTarget?: number | null;
  targetDate?: string | null;
}

export async function listSavingsGoals(): Promise<SavingsGoalList> {
  const { data } = await api.get("/savings");
  return data;
}

export async function createSavingsGoal(input: SavingsGoalInput): Promise<SavingsGoal> {
  const { data } = await api.post("/savings", input);
  return data;
}

export async function updateSavingsGoal(id: number, input: Partial<SavingsGoalInput>): Promise<SavingsGoal> {
  const { data } = await api.patch(`/savings/${id}`, input);
  return data;
}

export async function depositToGoal(id: number, amount: number): Promise<SavingsGoal> {
  const { data } = await api.post(`/savings/${id}/deposit`, { amount });
  return data;
}

export async function deleteSavingsGoal(id: number): Promise<void> {
  await api.delete(`/savings/${id}`);
}

// ---------- Assets (net worth) ----------

export interface AssetInput {
  name: string;
  assetType: AssetType;
  currentValue: number;
  asOfDate: string;
}

export async function listAssets(): Promise<Asset[]> {
  const { data } = await api.get("/assets");
  return data;
}

export async function createAsset(input: AssetInput): Promise<Asset> {
  const { data } = await api.post("/assets", input);
  return data;
}

export async function updateAsset(id: number, input: Partial<AssetInput>): Promise<Asset> {
  const { data } = await api.patch(`/assets/${id}`, input);
  return data;
}

export async function deleteAsset(id: number): Promise<void> {
  await api.delete(`/assets/${id}`);
}

// ---------- Family ----------

export async function listFamily(): Promise<FamilyMember[]> {
  const { data } = await api.get("/family");
  return data;
}

export async function createFamilyMember(name: string, relation?: FamilyRelation): Promise<FamilyMember> {
  const { data } = await api.post("/family", { name, relation });
  return data;
}

export async function updateFamilyMember(
  id: number,
  name: string,
  relation?: FamilyRelation
): Promise<FamilyMember> {
  const { data } = await api.patch(`/family/${id}`, { name, relation });
  return data;
}

export async function deleteFamilyMember(id: number): Promise<void> {
  await api.delete(`/family/${id}`);
}

// Alerts: see services/notifications.service.ts (M7.2 notification centre).

// ---------- Settings ----------

export async function getSettings(): Promise<Settings> {
  const { data } = await api.get("/settings");
  return data;
}

export async function updateSettings(input: Partial<Settings>): Promise<Settings> {
  const { data } = await api.patch("/settings", input);
  return data;
}


/** Moves her chosen expense and card rows to one category on her confirmation; a rule only when she asks (P0). */
/** How far a category move reaches (M7.5b). */
export type AssignScope = "selected" | "historical" | "future" | "all";
export type AssignItem = { source: "expense" | "credit" | "income"; id: number };
type Tally = { count: number; amount: number };
export interface AssignPreview {
  scope: AssignScope; categoryId: number | null; categoryName: string; fingerprint: string;
  merchants: Array<{ key: string; name: string }>;
  selected: Tally; applies: Tally; unchanged: number;
  ineligible: Array<{ source: string; id: number; name: string; reason: string }>;
  historical: Tally & { bySource: Record<string, Tally>; byYear: Record<string, Tally> };
  manual: Tally & { included: boolean; rows: Array<{ name: string; date: string; amount: number; categoryId: number | null }> };
  rules: { create: Array<{ keyword: string }>; update: Array<{ id: number; keyword: string; prevCategoryId: number }>; conflicts: Array<{ id: number; keyword: string; matchType: string; categoryId: number; own: boolean }> };
  aliasSuggestions: Array<{ name: string; key: string; count: number }>;
}
export interface AssignOptions { scope: AssignScope; aliases?: string[]; overrideManual?: boolean }
export interface AssignBatch { batchId: string; at: string; scope: AssignScope; categoryId: number | null; count: number; rules: number; status: "applied" | "undone"; summary: string }

export async function previewAssign(items: AssignItem[], categoryId: number | null, opts: AssignOptions): Promise<AssignPreview> {
  const { data } = await api.post("/categories/assign/preview", { items, categoryId, ...opts });
  return data;
}

/** Applies exactly the preview she approved: the server refuses if its fingerprint no longer matches. */
export async function applyAssign(items: AssignItem[], categoryId: number | null, opts: AssignOptions, fingerprint: string): Promise<{ batchId: string; assigned: number; skipped: number; rules: { created: number; updated: number } }> {
  const { data } = await api.post("/categories/assign", { items, categoryId, ...opts, confirm: true, fingerprint });
  return data;
}

export async function listAssignBatches(): Promise<AssignBatch[]> {
  const { data } = await api.get("/categories/assign/batches");
  return data;
}

export async function undoAssignBatch(batchId: string): Promise<{ restored: number; kept: number; rulesRemoved: number; rulesRestored: number; rulesKept: number }> {
  const { data } = await api.post(`/categories/assign/batches/${batchId}/undo`, {});
  return data;
}

export async function assignCategory(items: Array<{ source: "expense" | "credit" | "income"; id: number }>, categoryId: number | null, rule?: { keyword: string }): Promise<{ assigned: number; rule: CategoryRule | null }> {
  const { data } = await api.post("/categories/assign", { items, categoryId, confirm: true, ...(rule ? { rule } : {}) });
  return data;
}
