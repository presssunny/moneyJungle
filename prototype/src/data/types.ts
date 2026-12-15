import type { BudgetStatus, Certainty, Direction } from "../types";

export type TxnSource = "bank" | "credit" | "manual";

export interface Txn {
  id: number;
  date: string;
  desc: string;
  category: string | null;
  amount: number | null;
  direction: Direction;
  source: TxnSource;
  account: string;
  pending: boolean;
  /** Month key (YYYY-MM) of the purchase/receipt date. */
  mk: string;
  assign: AssignSource;
  ruleId?: string;
  exclude?: ExcludeReason;
  excludeNote?: string;
}

export interface CategoryRow {
  id: string;
  name: string;
  icon: string;
  /** Effective group: the def's group only when its evidence is verified, otherwise "unclassified". */
  group: BudgetGroup;
  evidence: Evidence | null;
  target: number | null;
  spent: number | null;
  remaining: number | null;
  targetCents: number | null;
  spentCents: number | null;
  /** Positive excess over the target in cents; 0 when not over. */
  excessCents: number;
  /** Server-provided percentage; null when the target is zero/absent or spending unknown. Display only. */
  pct: number | null;
  /** Text of pct that never rounds an under-target amount up to 100. */
  pctLabel: string | null;
  status: BudgetStatus;
  provenance: "ידני" | "מהמלצה";
}

export interface BudgetFigures {
  recorded: number | null; budgeted: number | null; unbudgeted: number | null; uncategorized: number | null; remaining: number | null; overrun: number | null;
  /** remaining - overrun: an integer subtraction done where the figures are built, never in the UI. */
  net: number | null;
}
export interface BudgetOverview extends BudgetFigures {
  certainty: "verified" | "partial" | "unknown";
  /** Same figures in integer cents. recorded === budgeted + unbudgeted + uncategorized exactly. */
  cents: BudgetFigures;
  uncategorizedCount: number;
  /** Utilisation of the whole budget, from the same exact-cent comparison a category uses. */
  status: BudgetStatus;
}
export interface BudgetGroupView {
  id: BudgetGroup;
  title: string;
  note: string;
  categories: CategoryRow[];
  count: number;
  spent: number | null;
  spentCents: number | null;
  incomplete: boolean;
}

export interface Summary {
  hasData: boolean;
  income: number | null;
  spent: number | null;
  left: number | null;
  certainty: Certainty;
  caption: string | null;
  budgetUsePct: number | null;
  coverage: CoverageItem[];
}

export interface CoverageItem { id: string; label: string; state: Certainty; note: string }

export interface Statement {
  id: string;
  period: string;
  amount: number | null;
  source: "file" | "connection" | null;
  sourceName: string | null;
  status: "pending" | "approved" | null;
  landed: string;
}

export interface CardInfo {
  id: string;
  issuer: string;
  last4: string;
  art: 0 | 1 | 2;
  nextAmount: number | null;
  nextAmountKind: Certainty;
  chargeDate: string | null;
  purchasesThrough: string;
  billingNote: string;
  statements: Statement[];
}

export interface BankAccount { id: string; name: string; last4: string; balance: number | null; asOf: string; stale: boolean }

export interface Loan {
  id: string;
  name: string;
  lender: string;
  remaining: number | null;
  monthly: number | null;
  rate: string;
  closed: boolean;
  schedule: { n: number; date: string; principal: number; interest: number }[];
}

export interface Goal { id: string; name: string; target: number; saved: number; pct: number; pctLabel: string }
export interface Asset { id: string; name: string; value: number | null; note: string }

export interface Agenda { id: string; date: string; name: string; amount: number | null; kind: Certainty; decided: boolean; decision?: string }
export interface Recurring { id: string; name: string; amount: number; day: number; account: string }
export interface Subscription { id: string; name: string; amount: number; status: "active" | "candidate"; since: string }
export interface DayInfo { day: number; total: number | null; items: { name: string; amount: number | null }[] }

export interface AlertItem { id: string; title: string; text: string; when: string; tone: "alert" | "partial" | "verified"; read: boolean }
export interface ActivityItem { id: string; when: string; who: string; what: string }
export interface DocItem { id: string; name: string; kind: string; added: string; rows: number; landed: string }
export interface ReviewItem { id: string; title: string; why: string; blocking: boolean; to: string }
export interface Customer { id: number; name: string; email: string; role: "ADMIN" | "USER" | "VIEWER"; status: "active" | "inactive"; records: number; net: number | null; last: string | null }
export interface SeriesPoint { label: string; income: number | null; spent: number | null; partial: boolean }
export interface CompareRow {
  id: string;
  name: string;
  icon: string;
  current: number | null;
  previous: number | null;
  /** Only when both months are comparable and both amounts are known. */
  delta: number | null;
  /** Only when delta exists and the previous amount is above zero. */
  pct: number | null;
  /** Why pct (or delta) is absent; null when everything is shown. */
  reason: string | null;
}

export type AssignSource = "ידני" | "חוק" | "ייבוא" | "ללא";
export type ExcludeReason = "principal" | "card_settlement" | "duplicate";
export type CategoryGroup = "fixed" | "variable" | "periodic";
export type BudgetGroup = CategoryGroup | "unclassified";
export type EvidenceKind = "standing_order" | "loan_schedule" | "contract" | "user_set" | "recurring_confirmed";
/** History length alone is never evidence; a group counts only when verified is true. */
export interface Evidence { kind: EvidenceKind; verified: boolean; source: string }

export interface CategoryDef {
  id: string;
  name: string;
  /** User-chosen emoji: category icons are user content, not product iconography. */
  icon: string;
  /** The group the category claims; shown only when evidence is verified. */
  group: CategoryGroup;
  evidence: Evidence | null;
  kind: "expense" | "income";
  financing?: boolean;
  /** Synthetic seed only: the same amount every month (no variation). */
  flat?: boolean;
  /** Synthetic seed only: first month (YYYY-MM) the category was tracked. */
  since?: string;
  /** Synthetic monthly spend used only to seed the rows. */
  base: number;
  histAvg: number | null;
  histMonths: number;
  recommended: number | null;
  /** Per-occurrence amount and due month; no monthly equivalent is derived (needs a product decision). */
  periodic?: { amount: number; dueMonth: number };
}
export interface BudgetEntry { target: number | null; provenance: "ידני" | "מהמלצה" }
export interface Rule { id: string; match: "exact" | "contains"; pattern: string; categoryId: string; own: boolean; seq: number }
export interface Deposit { id: string; date: string; amount: number }
export interface GoalRec { id: string; name: string; target: number; baseSaved: number; deposits: Deposit[] }
export interface AssetRec { id: string; name: string; value: number | null; note: string }
export interface PlanRecord { id: string; title: string; meta: string; source: "ידני" | "מהמלצה" }
export interface BatchMove { txnId: number; from: string | null; fromAssign: AssignSource; fromRule?: string; to: string }
export interface AssignBatch { id: string; at: string; summary: string; scope: "selected" | "selected_future" | "reapply"; status: "applied" | "undone"; moves: BatchMove[]; ruleIds: string[] }
export interface FamilyMember { id: string; name: string; relation: string; access: "ADMIN" | "USER" | "VIEWER" }
export interface PayMethod { id: string; name: string; type: "cash" | "card" | "bank" }
export interface ConnectionRec { id: string; name: string; status: "available" | "soon" }
export interface SettlementRec { id: string; bankTxnId: number; cardId: string; chargeDate: string; amount: number; status: "approved" | "rejected" | "revoked" }

export interface PlanRow {
  id: string;
  name: string;
  /** Same evidence-based group the month view uses. */
  group: BudgetGroup;
  financing: boolean;
  histAvg: number | null;
  histMonths: number;
  recommended: number | null;
  current: number | null;
  provenance: "ידני" | "מהמלצה" | null;
  periodic: { amount: number; dueMonth: number } | null;
}
export interface InsideLine {
  id: string;
  label: string;
  date: string | null;
  amount: number | null;
  certainty: "actual" | "estimated" | "unknown" | "pending";
  note?: string;
}
export interface RuleView { rule: Rule; categoryName: string; merchants: string[]; matches: Txn[]; conflictWith: string[] }
export interface RuleConflict { merchant: string; rules: Rule[]; winner: Rule }
export interface SettleCandidate {
  id: string;
  bankTxnId: number;
  bankDate: string;
  bankDesc: string;
  amount: number;
  cardId: string;
  cardName: string;
  chargeDate: string;
  cycleTotal: number;
  difference: number;
  status: "open" | "approved" | "rejected" | "revoked";
}

export interface BankRow { id: string; dir: "out" | "in"; date: string; desc: string; amount: number; bucket: string; manual: boolean }
export interface CashTie { withdrawalId: string; txnId: number }

export type CalendarState = "complete" | "partial" | "to_date" | "unknown";
/** Three independent facts; any combination can hold at once. */
export interface CoverageStates { approved: boolean; pending: number; calendar: CalendarState }
export interface AccountCoverage extends CoverageStates { id: string; label: string }
export interface CoverageView { month: CoverageStates; accounts: AccountCoverage[] }

/** Integer cents only: cashFlow = incomeMinusExpense - principal - unsplit, supplied here and never recomputed in the UI. */
export interface MoneyPicture {
  incomeMinusExpenseCents: number | null;
  principalCents: number | null;
  unsplitCents: number | null;
  cashFlowCents: number | null;
  bankBalanceCents: number | null;
  bankAsOf: string;
}
export interface LoanPaymentRow {
  id: string;
  loanName: string;
  paymentCents: number;
  principalCents: number | null;
  interestCents: number | null;
  /** principal + interest === payment; false only when a known split does not add up. */
  reconciled: boolean;
}
export interface NetWorthComponent { id: string; label: string; kind: "asset" | "cash" | "liability"; cents: number | null; signKnown: boolean; overlapsWith?: string; note: string }
export type NetWorthLabel = "net" | "lower_bound" | "partial";
export interface NetWorthView { valueCents: number | null; value: number | null; label: NetWorthLabel; reason: string | null; components: NetWorthComponent[]; atLeast: boolean }
