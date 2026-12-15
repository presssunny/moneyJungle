import type { MonthCoverage } from "./dashboard.types";

/** Entity types mirroring the backend API responses. Amounts arrive as strings (Prisma Decimal). */

export type Money = string | number;

export interface Category {
  id: number;
  userId: number | null;
  name: string;
  type: "expense" | "income";
  color: string | null;
  icon: string | null;
  isDefault?: boolean;
}

export interface CategoryRule {
  id: number;
  userId: number | null;
  keyword: string;
  /** contains = the keyword anywhere in the text; exact = the same merchant name (M7.5b). */
  matchType?: "contains" | "exact";
  categoryId: number;
  category?: Category;
}

export interface PaymentMethod {
  id: number;
  userId: number | null;
  name: string;
  type: string;
  isDefault: boolean;
}

export interface Expense {
  id: number;
  amount: Money;
  categoryId: number | null;
  paymentMethodId: number | null;
  businessName: string | null;
  description: string | null;
  expenseDate: string;
  isRecurring: boolean;
  category?: Category | null;
  paymentMethod?: PaymentMethod | null;
  // "manual" | "credit_import" | "bank_import" | "recurring" | "credit".
  // "credit" = a credit-card transaction shown read-only in the unified view;
  // it is edited in the אשראי tab, not here.
  source?: string;
}

export interface Income {
  id: number;
  amount: Money;
  type: string;
  description: string | null;
  incomeDate: string;
  isRecurring: boolean;
  source: "manual" | "bank_import";
  /** Her own income category (M6); null = shown by its type. */
  categoryId?: number | null;
  category?: Category | null;
}

export interface BudgetItem {
  id: number;
  categoryId: number;
  category: Category;
  year: number;
  month: number;
  amount: number;
  spent: number;
  usedPercent: number;
  remaining: number;
  /** Absent until the server runs the budget-plans migration. */
  source?: BudgetSource;
  planId?: number | null;
}

export interface FinancialMonthSummary {
  monthKey: string;
  income: number | null;
  spending: number | null;
  creditSpending: number | null;
  balance: number | null;
  coverage: MonthCoverage;
  bankCoverage?: MonthCoverage;
  overlapRisk: boolean;
  comparison: {
    monthKey: string;
    income: number | null;
    spending: number | null;
    balance: number | null;
    coverage: MonthCoverage;
    overlapRisk: boolean;
    incomeDelta: number | null;
    spendingDelta: number | null;
    balanceDelta: number | null;
  };
}

export interface BudgetOverviewCategory {
  categoryId: number | null;
  name: string;
  budgetId: number | null;
  target: number | null;
  spent: number | null;
  remaining: number | null;
  overrun: number | null;
  usedPercent: number | null;
  source: BudgetSource | null;
  planId: number | null;
  fixed: number | null;
  variable: number | null;
  unclassified: number | null;
}

export interface BudgetOverview {
  target: number | null;
  recordedSpending: number | null;
  budgetedSpending: number | null;
  usedPercent: number | null;
  remaining: number | null;
  overrun: number | null;
  overrunCount: number;
  zeroBudgetOverrun: number;
  unbudgetedSpending: number | null;
  uncategorizedSpending: number | null;
  status: "no_budget" | "unknown" | "partial" | "within" | "overrun";
  categories: BudgetOverviewCategory[];
}

export interface BudgetsResponse {
  financial: FinancialMonthSummary;
  budgetOverview: BudgetOverview;
  budgets: BudgetItem[];
  totals: { total: number; used: number; usedPercent: number; remaining: number };
}

export interface LoanComputed {
  monthlyInterestRate: number;
  monthlyInterestPayment: number;
  monthlyPrincipalPayment: number;
  estimatedAnnualInterest: number;
  remainingMonths: number | null;
  totalRemainingInterest: number | null;
  isExpensive: boolean;
}

/** Where a loan stands in its life. Derived on the server, never stored. */
export type LoanLifecycle = "active" | "ending_soon" | "closed" | "overdue";

export interface LoanProgress {
  lifecycle: LoanLifecycle;
  principalRepaid: number;
  progressPercent: number;
  paymentsMade: number | null;
  paymentsRemaining: number | null;
  totalPayments: number | null;
  /** "scenario" while the opening amount is reconstructed rather than stated. */
  certainty: "measured" | "scenario";
}

export interface Loan {
  id: number;
  /** Set for a bank-schedule loan: its balance is the principal before this date's payment, not a verified current balance. */
  scheduleBalanceAsOf?: string | null;
  loanName: string;
  loanType: string;
  lenderName: string | null;
  /** null = unknown (e.g. seen only as a statement debit) — never render as 0. */
  originalAmount: number | null;
  currentBalance: number | null;
  annualInterestRate: number | null;
  monthlyPayment: number;
  /** "opening" when she typed it; otherwise a recorded payment date (statement or schedule). */
  startDate: string;
  startDateMeaning: "opening" | "recorded";
  /** Computed by the server from startDate — the first payment on or after today. */
  nextPaymentDate: string;
  endDate: string | null;
  isIndexLinked: boolean;
  earlyRepaymentFee: number | null;
  status: "active" | "finished" | "overdue";
  /** Bank identity: loan 108 can hold several tracks (432 / 562). */
  loanNumber: string | null;
  trackNumber: string | null;
  trackName: string | null;
  closedAt: string | null;
  closureReason: string | null;
  closureCost: number | null;
  totalPayments: number | null;
  paymentsMade: number | null;
  scheduleSource: "bank_file" | "computed" | "statement";
  originalAmountSource: "contract" | "reconstructed" | "manual" | "unknown";
  scheduleImportedAt: string | null;
  /** Set when an approved bank-site snapshot filled some of these figures; cleared once she edits one. */
  siteSnapshotAsOf: string | null;
  /** null while the balance or the rate is unknown. */
  computed: LoanComputed | null;
  progress: LoanProgress;
}

/** The six summary cards, computed server-side so the UI never derives money. */
export interface LoanSummary {
  activeCount: number;
  closedCount: number;
  /** Known balances only; `unknownBalanceCount` loans are not in it. */
  totalBalance: number;
  monthlyPayment: number;
  monthlyInterest: number;
  annualInterest: number;
  unknownBalanceCount: number;
  unknownInterestCount: number;
  /** Monthly repayment that closing loans has freed up. */
  freedMonthlyPayment: number;
  closureCosts: number;
  endingSoonCount: number;
  hasScenarioProgress: boolean;
}

/** Tracks of one bank loan number, grouped for display only. */
export interface LoanGroup {
  loanNumber: string;
  trackIds: number[];
  totalBalance: number;
  unknownBalanceCount: number;
  activeTracks: number;
  closedTracks: number;
}

/** A closure the server detected from the statement — celebrated once. */
export interface LoanEvent {
  type: "loan_closed" | "payments_advanced";
  loanId: number;
  loanName: string;
  loanNumber: string | null;
  trackNumber: string | null;
  date: string;
  freedMonthlyPayment: number;
  savedInterest: number;
  closureCost: number;
  message: string;
}

export interface LoanTotals {
  totalBalance: number;
  monthlyPayment: number;
  monthlyInterest: number;
  annualInterest: number;
  activeCount: number;
  unknownBalanceCount: number;
  unknownInterestCount: number;
}

export interface LoanScheduleRow {
  paymentNumber: number;
  date: string;
  principal: number;
  interest: number;
  total: number;
  balanceAfter: number;
  status: "paid" | "next" | "future";
}

export interface LoanSchedule {
  /** "bank_file" = the bank's own table; "computed" = a simulation. */
  source: "bank_file" | "computed";
  certainty: "measured" | "scenario";
  rows: LoanScheduleRow[];
  totals: { principal: number; interest: number };
}

export interface EarlyRepaymentQuote {
  currentBalance: number;
  estimatedFee: number;
  payoffToday: number;
  savedInterest: number;
  netSaving: number;
  remainingPayments: number;
  remainingTotal: number;
  hasSchedule: boolean;
}

export interface CreditImport {
  id: number;
  fileName: string;
  importMonth: number;
  importYear: number;
  status: "pending" | "confirmed";
  totalAmount: number;
  totalTransactions: number;
  firstBillingDate?: string | null;
  lastBillingDate?: string | null;
  createdAt: string;
}

export type CreditTransactionType = "regular" | "standing_order" | "credit" | "refund" | "financing" | "loan_proceeds" | "loan_repayment";
/** Card rows the server never counts as spending (creditParser.service NON_SPENDING_TYPES). */
export const isSpendingCreditType = (type: string) => !["financing", "loan_proceeds", "loan_repayment"].includes(type);

export interface CreditTransaction {
  id: number;
  transactionDate: string;
  chargeDate: string | null;
  billingDate: string;
  businessName: string;
  amount: Money;
  paymentCount: number;
  transactionType: CreditTransactionType;
  categoryId: number | null;
  category?: Category | null;
}

export interface CreditMonthBreakdown {
  monthKey: string;
  count: number;
  total: number;
}

export interface CreditImportDetail extends CreditImport {
  transactions: CreditTransaction[];
  monthlyBreakdown: CreditMonthBreakdown[];
  possibleDuplicate?: boolean;
}

export interface Alert {
  id: number;
  type: string;
  title: string;
  message: string;
  severity: "info" | "warning" | "critical";
  isRead: boolean;
  createdAt: string;
}

export interface Settings {
  id: number;
  theme: string;
  currency: string;
  activeMonth: string | null;
  language: string;
  dateFormat: string;
  monthlyTarget?: Money | null;
  notificationsJson?: Record<string, unknown> | null;
}

/**
 * Where an account balance came from. "statement" means it is anchored to a
 * balance the bank stated; "accumulated" means we could only add transactions
 * up, which no statement has confirmed.
 */
export interface BalanceDetail {
  /** null = unknown: no opening balance, printed balance or balance she stated. */
  balance: number | null;
  basis: "statement" | "accumulated" | "unknown";
  anchor: {
    statementId: number | null;
    fileName: string;
    coverageTo: string;
    closingBalance: number;
  } | null;
  afterAnchorNet: number;
  afterAnchorCount: number;
  explanation: string;
}

export interface BankAccount {
  id: number;
  bankName: string;
  accountName: string;
  /** null = never stated — unknown, not an empty account. */
  initialBalance: Money | null;
  currentBalance: Money | null;
  balanceDetail?: BalanceDetail;
  _count?: { transactions: number };
}

/** The server's total of the accounts: null while any balance is unknown (an overdraft makes "at least" false). */
export interface BankTotals {
  totalBalance: number | null;
  unknownBalanceCount: number;
}

/** One imported statement: the period it covers and the balances it printed. */
export interface BankStatementImport {
  id: number;
  fileName: string;
  coverageFrom: string;
  coverageTo: string;
  openingBalance: Money | null;
  closingBalance: Money | null;
  parsedRows: number;
  importedRows: number;
  skippedDuplicates: number;
  createdAt: string;
}

export interface BankTransaction {
  id: number;
  bankAccountId: number;
  transactionDate: string;
  description: string | null;
  amount: Money;
  type: "deposit" | "withdrawal" | "transfer" | "fee" | "other";
  categoryId: number | null;
  category?: Category | null;
}

export interface RecurringPayment {
  id: number;
  name: string;
  amount: Money;
  categoryId: number | null;
  paymentMethodId: number | null;
  frequency: "monthly" | "weekly" | "yearly";
  nextPaymentDate: string;
  category?: Category | null;
  paymentMethod?: PaymentMethod | null;
  /** Labels from an approved bank-site list; amount and dates stay the checking debit's. */
  verifiedAt?: string | null;
  verifiedSource?: "bank_site" | null;
  debitKind?: "standing_order" | "direct_debit" | null;
  bankStatus?: "active" | "inactive" | null;
  bankReference?: string | null;
}

export interface Subscription {
  id: number;
  name: string;
  amount: Money;
  billingDate: string;
  frequency: "monthly" | "yearly";
  status: "active" | "inactive";
}

export interface SubscriptionCandidate {
  name: string;
  avgAmount: number;
  months: number;
  lastDate: string;
  nextBillingDate: string;
  confidence: "high" | "medium";
  reason: string;
}

export type GoalType = "savings" | "purchase" | "debt_payoff";

export interface GoalProgress {
  current: number;
  target: number;
  remaining: number;
  percent: number;
  complete: boolean;
  source: "manual" | "loan" | "unavailable";
  /** Loan goals: when the loan balance was last written — not updated by each monthly debit. */
  asOf: string | null;
}

export interface SavingsGoal {
  id: number;
  goalName: string;
  goalType: GoalType;
  loanId: number | null;
  loan: { id: number; loanName: string } | null;
  targetAmount: Money;
  currentAmount: Money;
  monthlyTarget: Money | null;
  targetDate: string | null;
  progress: GoalProgress;
}

export interface SavingsGoalList {
  goals: SavingsGoal[];
  /** Savings and purchase goals only — a loan payoff is not money set aside. */
  summary: { savedTotal: number; targetTotal: number; setAsideCount: number; completion: number | null };
}

export type AssetType = "investment" | "pension" | "real_estate" | "other";

export interface Asset {
  id: number;
  name: string;
  assetType: AssetType;
  currentValue: Money;
  asOfDate: string;
}

export type FamilyRelation = "spouse" | "child" | "parent" | "other";

/**
 * A household member associated with the signed-in account — not a login of
 * its own, and not an owner of financial records (those all belong to the
 * account itself). See backend/prisma/schema.prisma's FamilyMember model.
 */
export interface FamilyMember {
  id: number;
  name: string;
  relation: FamilyRelation | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonthlyReport {
  financial: FinancialMonthSummary;
  monthKey: string;
  previousMonthKey: string;
  current: { incomeTotal: number; expenseTotal: number; balance: number };
  previous: { incomeTotal: number; expenseTotal: number; balance: number };
  delta: { income: number; expense: number; balance: number };
  incomeByType: Array<{ type: string; label: string; value: number }>;
  byCategory: Array<{ name: string; color: string; icon: string; value: number }>;
  dailySpending: Array<{ day: number; daily: number; cumulative: number }>;
}

export interface TrendRow {
  monthKey: string;
  recordedIncome?: number | null;
  recordedSpending?: number | null;
  recordedBalance?: number | null;
  incomeTotal: number;
  expenseTotal: number;
  balance: number;
}

export interface Insight {
  icon: string;
  text: string;
  tone: "good" | "info" | "warning" | "bad";
}

export interface PaceAlert {
  tone: "good" | "warning" | "bad";
  title: string;
  detail: string;
  overBy: number;
  dailyToStayOnTrack: number | null;
}

export interface DashboardInsights {
  healthScore: number | null;
  scoreComponents: Array<{label:string;points:number;maximum:number;detail:string}>;
  scoreLabel: string;
  safePerDay: number | null;
  daysLeft: number;
  projection: {
    dailyBurn: number;
    projectedExpenses: number;
    projectedBalance: number;
  } | null;
  paceAlert: PaceAlert | null;
  insights: Insight[];
}

export interface Badge {
  key: string;
  icon: string;
  title: string;
  description: string;
  earned: boolean;
  progress?: number;
}

export interface Achievements {
  streak: {
    months: number;
    onTrackThisMonth: boolean;
    hasTarget: boolean;
    label: string;
  };
  monthsTracked: number;
  earnedCount: number;
  badges: Badge[];
}

export interface ForecastScenario {
  monthlyIncomeChange: number;
  monthlyExpenseChange: number;
  oneTimeExpense: number;
  oneTimeMonth: number;
}

/**
 * The card companies a bank line can name (server: CARD_ISSUER_CHOICES). Free text would match no
 * bank debit, so the card's bill would count twice; "אחר" says so openly.
 */
export const CARD_ISSUER_OPTIONS = ["כאל", "מקס", "ישראכרט", "אמריקן אקספרס", "דיינרס", "אחר"] as const;

/** Where a future amount comes from (server): only "schedule" and "stated" are figures she or the bank gave. */
export type AmountBasis = "schedule" | "stated" | "last_debit" | "estimate";

export interface UpcomingEventView {
  date: string;
  name: string;
  amount: number | null;
  kind: string;
  basis: AmountBasis;
}

/** A sum where an unknown amount is counted, not added as 0: the known part is a lower bound. */
export interface KnownSum {
  knownTotal: number;
  unknownCount: number;
}

export interface ForecastResponse {
  backtest: { monthsTested: number; meanAbsoluteExpenseError: number | null };
  generatedAt: string;
  anchorMonth: string;
  sufficient: boolean;
  baselineMonths: string[];
  history: TrendRow[];
  months: Array<{ monthKey: string; incomeTotal: number | null; expenseTotal: number | null; balance: number | null; scenarioBalance: number | null }>;
  annualBalance: number | null;
  scenarioAnnualBalance: number | null;
  commitments: Array<{ monthKey: string; total: KnownSum; events: UpcomingEventView[] }>;
  heaviest: { monthKey: string; total: KnownSum } | null;
  /** Months the bank statements cover only in part — left out of the baseline by the server. */
  partialMonths: Array<{ monthKey: string; from: string | null; to: string | null }>;
}

export interface WalletTransaction {
  id: number;
  cardId: number | null;
  businessName: string;
  amount: number;
  billingDate: string;
  transactionDate: string;
  chargeDate: string | null;
  categoryName: string;
  transactionType: string;
  paymentCount: number;
}

export interface WalletSummary {
  total: number | null;
  previousTotal: number | null;
  delta: number | null;
  nextCharge: { date: string; amount: number } | null;
  categories: Array<{ name: string; amount: number }>;
  transactions: WalletTransaction[];
  financingTotal: number | null;
}

export interface CreditCardInput {
  name: string;
  /** One of CARD_ISSUER_OPTIONS — the company a bank debit line names. */
  issuer: string;
  /** null: she does not know the digits (C2). */
  lastFour: string | null;
  billingDay: number | null;
}

export interface WalletResponse {
  lastConfirmedImportAt: string | null;
  updatedAt: string;
  pendingCount: number;
  cards: Array<CreditCardInput & WalletSummary & { id: number } & WalletCardIdentity>;
  /** UX3: the next debit per the one obligations projection (statement → fixed terms → card rows). Replaces nothing:
   *  `nextCharge` (raw rows on the earliest charge date, refunds netted) stays as before for compatibility. */
  nextDebits?: WalletNextDebit[];
  all: WalletSummary;
  unassigned: WalletSummary;
}

export interface DuplicateRecord {
  key: string;
  kind: "expense" | "credit" | "income";
  name: string;
  date: string;
  amount: number;
  to: string;
  scope: string;
  version: string;
}

export interface DuplicateCandidate {
  id: string;
  reason: "same_entry" | "manual_and_card";
  records: DuplicateRecord[];
  recordCount: number;
  version: string;
  reopened?: boolean;
}

export type DuplicateDecision = "separate" | "remove_manual" | "source_charge";
export interface DuplicateReviewView {
  id: string;
  candidateId: string;
  version: string;
  decision: DuplicateDecision;
  status: "active" | "stale" | "undone";
  createdAt: string;
  undoneAt: string | null;
  records: DuplicateRecord[];
  recordCount: number;
  removedKey: string | null;
  keptKey: string | null;
  canUndo: boolean;
  undoBlockedReason: string | null;
}
export interface DuplicateReviewResult {
  review: DuplicateReviewView;
  financialDomain: "expenses" | "incomes" | null;
}
export interface DuplicateReviewInput {
  requestId: string;
  candidateId: string;
  version: string;
  decision: DuplicateDecision;
  confirmed: true;
  removedKey?: string;
  keptKey?: string;
}

export interface AssistantAction {
  id: string;
  title: string;
  reason: string;
  to: string;
  priority: number;
  kind: "review" | "duplicate" | "payment" | "budget" | "goal";
}

export interface HouseholdSnapshot {
  version: string;
  generatedAt: string;
  month: string;
  hasActivity: boolean;
  totals: { incomeTotal: number; expenseTotal: number; creditTotal: number };
  allowance: { amount: number | null; state: string };
  blockers: string[];
  actions: AssistantAction[];
  actionCount: number;
  upcoming: { key: string; name: string; date: string; amount: number | null; to: string }[];
  duplicates: {
    from: string;
    to: string;
    scanned: number;
    limited: boolean;
    candidateCount: number;
    followUpCount?: number;
    candidates: DuplicateCandidate[];
  };
  aiAvailable: boolean;
}

export interface AssistantPlan {
  version: string;
  mode: "ai" | "rules" | "stale";
  actionIds: string[];
}

export interface ActivityEvent {
  id: number;
  domain: string;
  action: string;
  entityId: string | null;
  summary: string;
  createdAt: string;
}

export interface ActivityPage {
  items: ActivityEvent[];
  nextCursor: number | null;
}

export interface QuestionFact {
  label: string;
  value: number | null;
  display: string;
}

export interface QuestionAnswer {
  mode: "rules" | "ai" | "unanswered";
  intent: string | null;
  answer: string;
  facts: QuestionFact[];
  links: Array<{ label: string; to: string }>;
  limitations: string[];
  examples: string[];
}

/** One server page of a month's ledger. filtered* describe the filter; month* are the month's own figures. */
export interface LedgerPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  filteredCount: number;
  filteredTotal: number;
  /** The period the server actually read (P0): to is inclusive, null is an open end. */
  range: LedgerRange;
  monthTotal: number;
  monthCount: number;
}
export interface LedgerRange { kind: "month" | "year" | "all" | "range"; from: string | null; to: string | null }

export interface IncomeLedgerPage extends LedgerPage<Income> {
  byType: Array<{ type: string; label: string; amount: number }>;
  recurringCount: number;
}

/** A bank/card website login synced on demand. Credentials never come back from the API. */
export type ConnectionKind = "bank" | "card";
export type SyncStatus = "running" | "succeeded" | "failed" | "cancelled";
/** Set by the server from real login/fetch events only — the UI never infers a phase. */
export type SyncPhase = "queued" | "launching" | "awaiting_user" | "awaiting_bank" | "fetching" | "building_import";
export type LoginMethod = "password" | "official_window";

export interface LoginMethodInfo {
  id: LoginMethod;
  label: string;
  description: string;
  /** experimental: built, not yet tried against the real bank. */
  status: "supported" | "experimental";
}

export interface ConnectionProviderInfo {
  id: string;
  kind: ConnectionKind;
  name: string;
  /** Offered for new connections; empty when no window of its own can be opened yet. */
  loginMethods: LoginMethodInfo[];
  /** The provider's own address the official window opens — shown so she can check the window. */
  officialLoginUrl: string | null;
  unavailableReason: string | null;
  approvalHint: string | null;
}

export interface ForeignRef {
  date: string;
  description: string;
  originalAmount: number;
  originalCurrency: string;
  chargedAmount: number | null;
  chargedCurrency: string | null;
}

/** The site's balance at sync time against ours as of the last day the sync covered (server-side). */
export interface BalanceCheck {
  status: "match" | "gap" | "unknown" | "circular";
  ourBalance: number | null;
  gap: number | null;
  asOf: string;
}

export interface SyncOutcomeItem {
  key: string;
  importSessionId: string | null;
  target: string;
  /** Includes the overlap with stored rows — never shown; `review.counts` is what the import holds. */
  rows: number;
  skippedPending: number;
  skippedForeign: number;
  skippedZero: number;
  storedThrough: string | null;
  pending: Array<{ date: string; description: string; amount: number }>;
  foreign?: ForeignRef[];
  siteBalance?: number | null;
  /** Computed by the server once this import is approved; null before. */
  balanceCheck?: BalanceCheck | null;
  note?: string;
  review: { status: string; counts: { included: number; duplicate: number; pending: number } } | null;
  /** Absent = an account item (rows already stored keep working). */
  kind?: "account" | "loan_schedule" | "loan_details" | "standing_orders";
  /** Only on a bank sync's account item: the sync-wide stage list. */
  stages?: SyncStage[];
}

/** What the bank's own pages showed after her sign-in (CLAUDE.md §7 A2) — mirrors backend/src/types/siteSnapshot.types.ts. */
export type SnapshotLoanField = "currentBalance" | "annualInterestRate" | "endDate" | "totalPayments" | "paymentsMade" | "trackNumber" | "isIndexLinked";
export type SnapshotLoanValue = number | string | boolean;

export interface LoanDetailsPreviewItem {
  key: string;
  loanNumberLast4: string;
  trackNumber: string | null;
  name: string | null;
  principalBalance: number | null;
  annualInterestRate: number | null;
  nextPaymentAmount: number | null;
  nextPaymentDate: string | null;
  paymentsMade: number | null;
  paymentsTotal: number | null;
  endDate: string | null;
  interestType: "fixed" | "prime" | "variable" | null;
  indexLinked: boolean | null;
  indexedBalance: number | null;
  asOf: string;
  /** Field names the page did not show — "לא הופיע בדף", never 0. */
  missing: string[];
  match: { loanId: number | null; loanName: string | null; checkingLines: number; reason: "matched" | "no_loan" | "ambiguous" };
  /** What approving writes into the matched loan. */
  fills: Array<{ field: SnapshotLoanField; value: SnapshotLoanValue }>;
  /** Shown, never written. */
  notes: string[];
}

export interface StandingOrderPreviewItem {
  key: string;
  payee: string;
  amount: number | null;
  dayOfMonth: number | null;
  kind: "standing_order" | "direct_debit" | null;
  status: "active" | "inactive" | null;
  match: {
    detectedKey: string | null;
    name: string | null;
    lastDebitDate: string | null;
    reason: "matched" | "no_checking_debit" | "ambiguous";
    recurringPaymentId: number | null;
    canAdd: boolean;
  };
}

export type SiteSnapshotPreview = { kind: "loan_details"; loans: LoanDetailsPreviewItem[] } | { kind: "standing_orders"; orders: StandingOrderPreviewItem[] };

/** In the server's order. */
export type SyncStageName = "checking" | "loan_detection" | "loans_department" | "loan_details" | "loan_schedule_import"
  | "standing_orders_detection" | "standing_orders_verification" | "bank_documents";
/** done=complete · partial=some · skipped=by design/nothing to do · blocked=policy · failed=tried and failed. */
export type SyncStageState = "done" | "partial" | "skipped" | "blocked" | "failed";
/** Server: MENU_REJECTS. */
export type MenuReject = "OTHER" | "ACTION" | "ORIGIN" | "STATE" | "SHAPE" | "WORD" | "NOUN";
/** A missing department's menu links, as counts (server: siteDiscovery.diagnoseDepartment). */
export interface MenuDiagnosis {
  links: number;
  labelled: number;
  rejects: Partial<Record<MenuReject, number>>;
}
export interface SyncStage {
  stage: SyncStageName;
  state: SyncStageState;
  /** Machine code: a DepartmentStop, NOT_APPROVED, DISABLED, NOT_NEEDED, NOT_OFFICIAL_WINDOW, NO_LOAN_LINES, SCHEDULE_INCOMPLETE, INDEX_LINKED, IDENTIFIER_UNREADABLE, AMBIGUOUS, ROWS_UNRECOGNIZED, EXTRAS_INVALID, INFERRED, NO_RECURRING, WINDOW_TOO_SHORT… */
  code: string | null;
  /** Counts only (no amount, rate or loan number). */
  count?: number;
  /** With ROWS_UNRECOGNIZED: rows of the bank's table that were not recognised (a count only). */
  rejected?: number;
  /** With NOT_IN_MENU: what the bank's menu held instead. */
  menu?: MenuDiagnosis;
  /** The server's one rule (syncStageStatus.ts); never derived here from state/code. */
  status: SyncStageStatus;
}
export type SyncStageStatus = "done" | "not_needed" | "failed" | "unavailable" | "blocked" | "awaiting_approval";

export interface ConnectionSync {
  id: number;
  status: SyncStatus;
  phase: SyncPhase | null;
  method: LoginMethod;
  errorType: string | null;
  message: string | null;
  outcome: SyncOutcomeItem[] | null;
  /** Server-computed: some stage was not collected (failed, unavailable or blocked) — the same stages its message lists. */
  incomplete: boolean;
  /** End of the wait we allow for the login — not a deadline the bank announced. */
  deadlineAt: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface FinancialConnection {
  id: number;
  provider: string;
  kind: ConnectionKind;
  label: string;
  bankAccountId: number | null;
  accountHint: string | null;
  loginMethod: LoginMethod;
  blockedReason: string | null;
  verifiedAt: string | null;
  lastSyncAt: string | null;
  createdAt: string;
  syncs: ConnectionSync[];
  /** The server's own retry rule: credentials = blocked until new details; cooldown = wait until retryAvailableAt. */
  retryBlockedReason: "credentials" | "cooldown" | null;
  retryMessage: string | null;
  retryAvailableAt: string | null;
}

// ---------- Smart historical budget (GET /budgets/suggestions, /budgets/plan/*, /budgets/plans) ----------

export type BudgetBasis = 3 | 6 | 12;
export type BudgetSource = "manual" | "generated";
export type SuggestionGroup = "spending" | "financing" | "loan_interest" | "unitemized_card" | "uncategorized" | "savings";
export type MonthQualityState = "complete" | "provisional" | "unknown";
export type MonthQualityReason =
  | "no_statement"
  | "account_partial"
  | "account_untracked"
  | "card_partial"
  | "card_untracked"
  | "pending_outgoing"
  | "pending_income"
  | "unitemized_card"
  | "suspected_duplicate_card"
  | "ssot_mismatch";

export interface CountSum { count: number; sum: number }

export interface SuggestionMonth {
  month: string;
  state: MonthQualityState;
  reasons: MonthQualityReason[];
  evidence: {
    pendingOutgoing: CountSum;
    pendingIncome: CountSum;
    unitemizedCard: CountSum;
    suspectedDuplicates?: CountSum;
    ssotMismatch: boolean;
  };
}

export interface BudgetRecommendation {
  /** null = no usable month: unknown, never 0. */
  amount: number | null;
  average: number | null;
  recentAverage: number | null;
  trendPct: number | null;
  trend: "up" | "down" | "stable" | "unknown";
  monthsUsed: number;
  provisional: boolean;
}

export interface SuggestionLine {
  categoryId: number | null;
  group: SuggestionGroup;
  /** Signed month totals; null where the month is unknown. */
  series: Array<{ month: string; amount: number | null; provisional: boolean }>;
  recommendation: BudgetRecommendation;
  recurringLatest: number | null;
  budgetable: boolean;
  existingBudget: { amount: number; source: BudgetSource } | null;
}

export type ChargeMatchKind = "exact" | "partial" | "ambiguous" | "unmatched";

/** An un-itemized bank card charge that fits itemized card charges — a possible double count, shown, never deducted. */
export interface DuplicateWarning {
  month: string;
  bankTransactionId: number;
  amount: number;
  match: Exclude<ChargeMatchKind, "unmatched">;
  difference: number | null;
  contested: boolean;
  creditTransactionIds: number[];
}

export interface BudgetSuggestions {
  basis: BudgetBasis;
  targetMonth: string;
  months: SuggestionMonth[];
  lines: SuggestionLine[];
  commitments: Array<{ kind: "loan" | "verified_recurring"; refId: number; categoryId: number | null; monthlyAmount: number; matchedRows: number }>;
  unverifiedRecurring: Array<{ refId: number; monthlyAmount: number }>;
  totals: {
    spending: number | null;
    financing: number | null;
    loanCommitments: number;
    expectedIncome: BudgetRecommendation;
    pendingIncome: number;
    savingsGoals: number | null;
  };
  provisional: boolean;
  completeMonths: number;
  warnings: DuplicateWarning[];
  categories: Array<{ id: number; name: string; color: string | null; icon: string | null }>;
}

export interface ExcludedRow { kind: "expense" | "credit"; id: number }
export type PlanItemMode = "recommended" | "amount" | "percent" | "locked";
export interface PlanItem { categoryId: number; mode: PlanItemMode; amount?: number; percent?: number }

export interface PlanRequest {
  basis: BudgetBasis;
  fromMonth: string;
  horizon: number;
  items: PlanItem[];
  overwriteManual: number[];
  excluded: ExcludedRow[];
  acceptProvisional?: boolean;
}

export type PlanAction = "create" | "update" | "unchanged" | "keep_manual" | "overwrite_manual" | "locked";

export interface PlanLine {
  month: string;
  categoryId: number;
  action: PlanAction;
  amount: number | null;
  previous: { amount: number; source: BudgetSource } | null;
}

export interface PlanPreview {
  months: string[];
  lines: PlanLine[];
  totals: Array<{ month: string; budgetAfter: number; written: number; keptManual: number; locked: number }>;
  provisional: boolean;
  requiresProvisionalConsent: boolean;
  warnings: DuplicateWarning[];
  previewToken: string;
}

export interface PlanApplyResult { planId: number; written: number; keptManual: number; months: string[] }

export interface BudgetPlanSummary {
  id: number;
  createdAt: string;
  basisMonths: number;
  basisFrom: string;
  basisTo: string;
  targetFrom: string;
  targetTo: string;
  provisional: boolean;
  total: number;
  budgetsStillLinked: number;
}

export interface BudgetPlanDetail extends Omit<BudgetPlanSummary, "budgetsStillLinked"> {
  /** The approved plan exactly as stored; read with narrowing, never trusted blindly. */
  snapshot: unknown;
}

// ---------- Card-settlement matches (C4): a bank card debit paired, by her, with one card cycle ----------
export interface SettlementCycle { cardId: number; cardName: string; cardLastFour: string | null; chargeDate: string; total: number; count: number; dayGap: number; companyNamed: boolean }
export type SettlementUnavailableReason = "cycle_matched" | "cycle_settled_by_bank_row" | "rejected_by_her";
export interface SettlementLine {
  bankTransactionId: number; date: string; description: string | null; amount: number; expenseId: number;
  /** What the bank line itself names — shown, never used to choose a card. */
  bankCard: { company: string | null; digits: string | null };
  candidates: Array<SettlementCycle & { contested: boolean }>;
  unavailable: Array<SettlementCycle & { reason: SettlementUnavailableReason }>;
  differing: Array<SettlementCycle & { difference: number }>;
}
export interface SettlementMonth { year: number; month: number; expenseTotal: number }
export interface SettlementSuggestions { enabled: boolean; months: SettlementMonth[]; lines: SettlementLine[] }
export interface SettlementInput { bankTransactionId: number; cardId: number; chargeDate: string; explanationIds: number[] }
export interface SettlementPreview {
  bankTransaction: { id: number; date: string; description: string | null; amount: number; card: { company: string | null; digits: string | null } };
  expenseToExclude: { id: number; amount: number };
  card: { id: number; name: string; issuer: string; lastFour: string | null };
  cycle: { chargeDate: string; total: number; count: number; dayGap: number };
  explanations: Array<{ id: number; businessName: string; amount: number }>;
  difference: number; kind: "exact" | "explained"; token: string; expiresInSeconds: number; enabled: boolean;
  impact: { year: number; month: number; expenseTotalNow: number; expenseTotalAfter: number };
}
export type SettlementStatus = "approved" | "rejected" | "revoked" | "stale";
export interface SettlementHistoryEntry { action: string; at: string; by: number | "system"; reason?: string; problems?: string[] }
export interface SettlementMatch {
  id: number; status: SettlementStatus; version: number; kind: "exact" | "explained"; chargeDate: string; cycleTotal: number; bankAmount: number; difference: number;
  decidedAt: string | null; history: SettlementHistoryEntry[] | null; explanations: Array<{ id: number; creditTransactionId: number | null; amount: number }>;
  bankTransaction: { id: number; date: string; description: string | null; expenseId: number | null } | null;
  card: { id: number; name: string; lastFour: string | null } | null;
}
export interface ExplanationOption { id: number; businessName: string; amount: number; date: string; installmentNumber: number | null; paymentCount: number }
export type CardIdentityWarning =
  | { type: "duplicate_identifier"; kind: string; value: string; cardIds: number[] }
  | { type: "duplicate_last_four"; value: string; cardIds: number[] }
  | { type: "last_four_differs"; kind: string; value: string; cardId: number; cardLastFour: string | null }
  | { type: "identifier_without_card"; kind: string; value: string; identifierId: number }
  | { type: "card_digits_unknown"; cardId: number };
export interface CardIdentityOverview {
  available: boolean;
  cards: Array<{ id: number; name: string; issuer: string; lastFour: string | null; lastFourStatus: "unverified" | "confirmed" | "unknown" }>;
  identifiers: Array<{ id: number; cardId: number | null; kind: string; value: string; source: string; status: string; evidence: unknown }>;
  warnings: CardIdentityWarning[];
}

/** UX3: card identity as she recorded it — never inferred. */
export interface WalletCardIdentity {
  /** Stored values: confirmed (she confirmed the digits), unverified, unknown (no digits). */
  lastFourStatus?: "confirmed" | "unverified" | "unknown";
  /** Other cards of hers recorded with the same last four digits (ids). Empty when none. */
  sharesLastFourWith?: number[];
}

/** UX3: one upcoming card debit from the obligations projection. amount null = unknown, never 0. */
export interface WalletNextDebit {
  cardId: number | null;
  date: string;
  amount: number | null;
  certainty: "verified" | "user_reported" | "estimated" | "unknown";
  source: "statement" | "fixed_terms" | "card_rows";
}

/** Read-only /bank/card-charge-report (existing endpoint): un-itemized bank card debits beside the card file's cycles.
 *  Evidence for her review only — exact/partial compare amounts; nothing here is a verified settlement. */
export type ChargeMatch = "exact" | "partial" | "ambiguous" | "unmatched";
export interface ChargeCycle { cardId: number | null; fileCards: string[]; cardLastFour: string | null; chargeDate: string; billingFrom: string; billingTo: string; creditTransactionIds: number[]; total: number }
export interface CardChargeRow {
  bankTransactionId: number; date: string; month: string; amount: number;
  bankCard: { lastFour: string | null; issuer: string | null };
  coverage: { covered: boolean; reason: string };
  match: ChargeMatch; cycle: ChargeCycle | null; difference: number | null;
  alternatives: Array<ChargeCycle & { claimedBy: number | null; difference: number }>;
  contested: boolean; nearest: (ChargeCycle & { claimedBy: number | null; difference: number }) | null; cardIdentityDiffers: boolean;
}
export interface CardChargeReport { rows: CardChargeRow[]; totals: Record<ChargeMatch, { count: number; sum: number }> }
