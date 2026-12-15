import type { MonthCoverage } from "../../types/money.types";
import { round2 } from "../../utils/money.utils";

/**
 * Smart historical budget — the pure part. Every amount here arrives from the money sources of truth
 * (budgetSuggestion.service loads them); this file only judges how complete each month is and turns
 * signed history into a recommendation. Nothing missing is ever read as 0: a month with no evidence
 * is "unknown" and is left out, a month with gaps is "provisional" and says why.
 */

export type MonthKey = string; // YYYY-MM

/** Where a spending row belongs. Only "spending" rows build category budgets. */
export type RowGroup = "spending" | "financing" | "loan_interest" | "unitemized_card" | "uncategorized" | "savings";
/** Row-level recurrence evidence. A category is never recurring as a whole. */
export type RecurringTag = "card_standing_order" | "verified_recurring" | "materialized_recurring";

export interface SpendRow {
  month: MonthKey;
  categoryId: number | null;
  /** Signed, exactly as stored: a refund or an interest refund stays negative. */
  amount: number;
  group: RowGroup;
  recurring: RecurringTag | null;
  ref: { kind: "expense" | "credit"; id: number };
}

export interface MonthEvidence {
  month: MonthKey;
  /** Coverage of every known bank account, judged by monthCoverageFrom on that account's statements only. */
  accounts: Array<{ accountId: number; coverage: MonthCoverage }>;
  /** Every card that has confirmed itemized rows anywhere. */
  cards: Array<{ cardId: number; state: "itemized" | "partial" | "untracked" }>;
  pendingOutgoing: { count: number; sum: number };
  pendingIncome: { count: number; sum: number };
  /** Bank card charges nothing itemizes: the total is known, the categories are not. */
  unitemizedCard: { count: number; sum: number };
  /** The row breakdown did not add up to spentByCategory for some category — never silently trusted. */
  ssotMismatch: boolean;
  /** Un-itemized bank card charges that match itemized card charges (cardChargeReport) — a possible double count, shown, never deducted. */
  suspectedDuplicates?: { count: number; sum: number };
}

export type MonthQualityState = "complete" | "provisional" | "unknown";
export type QualityReason =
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

export interface MonthQuality {
  month: MonthKey;
  state: MonthQualityState;
  reasons: QualityReason[];
  evidence: MonthEvidence;
}

/**
 * A month is complete only when every piece of evidence is complete — every account covered, every
 * card itemized, nothing awaiting classification, sources consistent. No share or threshold makes a
 * month complete. It is unknown when no account statement reaches it at all.
 */
export function assessMonth(e: MonthEvidence): MonthQuality {
  const reasons: QualityReason[] = [];
  const states = e.accounts.map((a) => a.coverage.state);
  const known = states.filter((s) => s !== "unknown").length;
  if (!e.accounts.length || known === 0) return { month: e.month, state: "unknown", reasons: ["no_statement"], evidence: e };
  if (states.some((s) => s === "partial" || s === "to_date")) reasons.push("account_partial");
  if (states.some((s) => s === "unknown")) reasons.push("account_untracked");
  if (e.cards.some((c) => c.state === "partial")) reasons.push("card_partial");
  if (e.cards.some((c) => c.state === "untracked")) reasons.push("card_untracked");
  if (e.pendingOutgoing.count > 0) reasons.push("pending_outgoing");
  if (e.pendingIncome.count > 0) reasons.push("pending_income");
  if (e.unitemizedCard.count > 0) reasons.push("unitemized_card");
  if ((e.suspectedDuplicates?.count ?? 0) > 0) reasons.push("suspected_duplicate_card");
  if (e.ssotMismatch) reasons.push("ssot_mismatch");
  return { month: e.month, state: reasons.length ? "provisional" : "complete", reasons, evidence: e };
}

export interface Recommendation {
  /** null = no usable month: unknown, never 0. */
  amount: number | null;
  average: number | null;
  recentAverage: number | null;
  /** (later half − earlier half) / |earlier half|; null when it cannot be said. */
  trendPct: number | null;
  trend: "up" | "down" | "stable" | "unknown";
  monthsUsed: number;
  provisional: boolean;
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
export const roundUp10 = (x: number) => Math.ceil(round2(x) / 10) * 10;

/**
 * Approved formula: 0.5 × average + 0.5 × later-half average, held between the lowest and highest
 * month, then clamped at 0 and rounded up to 10 ₪. The history keeps its sign; only the
 * recommendation is clamped. `series` holds only months that are not unknown, oldest first.
 */
export function recommend(series: Array<{ amount: number; provisional: boolean }>): Recommendation {
  if (!series.length) return { amount: null, average: null, recentAverage: null, trendPct: null, trend: "unknown", monthsUsed: 0, provisional: true };
  const values = series.map((p) => p.amount);
  const average = mean(values);
  const half = Math.max(1, Math.floor(values.length / 2));
  const later = values.slice(-half);
  const earlier = values.slice(0, values.length - half);
  const recentAverage = mean(later);
  const blended = Math.min(Math.max(0.5 * average + 0.5 * recentAverage, Math.min(...values)), Math.max(...values));
  let trendPct: number | null = null;
  if (earlier.length && mean(earlier) !== 0) trendPct = round2(((recentAverage - mean(earlier)) / Math.abs(mean(earlier))) * 100);
  const trend = trendPct === null ? "unknown" : trendPct > 10 ? "up" : trendPct < -10 ? "down" : "stable";
  return {
    amount: roundUp10(Math.max(0, blended)),
    average: round2(average),
    recentAverage: round2(recentAverage),
    trendPct,
    trend,
    monthsUsed: values.length,
    provisional: series.some((p) => p.provisional),
  };
}

export interface CategoryLine {
  categoryId: number | null;
  group: RowGroup;
  /** Signed month totals; null where the month is unknown. */
  series: Array<{ month: MonthKey; amount: number | null; provisional: boolean }>;
  /** Part of the history that has row-level recurrence evidence, per month. */
  recurringSeries: Array<{ month: MonthKey; amount: number | null }>;
  recommendation: Recommendation;
  /** Latest known recurring amount, kept separate from the discretionary average. */
  recurringLatest: number | null;
  budgetable: boolean;
  existingBudget: { amount: number; source: "manual" | "generated" } | null;
}

export interface CommitmentLine {
  kind: "loan" | "verified_recurring";
  refId: number;
  categoryId: number | null;
  monthlyAmount: number;
  /** History rows tied to this commitment; they are counted once, inside their category line. */
  matchedRows: number;
}

export interface SuggestionInput {
  months: MonthKey[]; // the basis, oldest first
  evidence: MonthEvidence[];
  rows: SpendRow[];
  excluded: Array<{ kind: "expense" | "credit"; id: number }>;
  existingBudgets: Array<{ categoryId: number; amount: number; source: "manual" | "generated" }>;
  commitments: CommitmentLine[];
  unverifiedRecurring: Array<{ refId: number; monthlyAmount: number }>;
  income: Array<{ month: MonthKey; amount: number }>;
  savingsGoalsMonthly: number | null;
}

export interface Suggestion {
  months: MonthQuality[];
  lines: CategoryLine[];
  commitments: CommitmentLine[];
  unverifiedRecurring: Array<{ refId: number; monthlyAmount: number }>;
  totals: {
    /** Sum of budgetable spending recommendations, or null when any of them is unknown. */
    spending: number | null;
    financing: number | null;
    loanCommitments: number;
    /** Expected monthly income from the same formula; pending income stays out and is shown beside it. */
    expectedIncome: Recommendation;
    pendingIncome: number;
    savingsGoals: number | null;
  };
  provisional: boolean;
  completeMonths: number;
}

// Loan interest is inside the loan payment, card lumps have no category detail, and uncategorized spending has no
// category to hold a budget — those are shown, never budgeted.
const BUDGETABLE: ReadonlySet<RowGroup> = new Set(["spending", "financing", "savings"]);

export function buildSuggestion(input: SuggestionInput): Suggestion {
  const quality = input.months.map((m) => assessMonth(input.evidence.find((e) => e.month === m) ?? emptyEvidence(m)));
  const byMonth = new Map(quality.map((q) => [q.month, q]));
  const excluded = new Set(input.excluded.map((r) => `${r.kind}:${r.id}`));
  const rows = input.rows.filter((r) => byMonth.has(r.month) && !excluded.has(`${r.ref.kind}:${r.ref.id}`));

  const keyOf = (r: { group: RowGroup; categoryId: number | null }) => `${r.group}|${r.categoryId ?? "-"}`;
  const groups = new Map<string, { group: RowGroup; categoryId: number | null; rows: SpendRow[] }>();
  for (const r of rows) {
    const k = keyOf(r);
    if (!groups.has(k)) groups.set(k, { group: r.group, categoryId: r.categoryId, rows: [] });
    groups.get(k)!.rows.push(r);
  }
  // A category with a budget but no rows in the basis still appears, so a kept budget is never hidden.
  for (const b of input.existingBudgets) {
    const k = keyOf({ group: "spending", categoryId: b.categoryId });
    if (!groups.has(k) && !groups.has(keyOf({ group: "savings", categoryId: b.categoryId }))) groups.set(k, { group: "spending", categoryId: b.categoryId, rows: [] });
  }

  const lines: CategoryLine[] = [...groups.values()].map((g) => {
    const series = input.months.map((m) => {
      const q = byMonth.get(m)!;
      if (q.state === "unknown") return { month: m, amount: null, provisional: true };
      return { month: m, amount: round2(g.rows.filter((r) => r.month === m).reduce((s, r) => s + r.amount, 0)), provisional: q.state === "provisional" };
    });
    const recurringSeries = input.months.map((m) =>
      byMonth.get(m)!.state === "unknown"
        ? { month: m, amount: null }
        : { month: m, amount: round2(g.rows.filter((r) => r.month === m && r.recurring).reduce((s, r) => s + r.amount, 0)) }
    );
    const known = series.filter((p): p is { month: string; amount: number; provisional: boolean } => p.amount !== null);
    const knownRecurring = recurringSeries.filter((p): p is { month: string; amount: number } => p.amount !== null);
    // A recurring charge that stopped shows 0 in its latest month — it is not carried forward.
    const recurringLatest = knownRecurring.at(-1)?.amount ?? null;
    // Recurring part: its latest known amount; the rest: the weighted formula on the discretionary remainder.
    // Average and trend describe the whole signed history of the line.
    const discretionary = recommend(known.map((p, i) => ({ amount: round2(p.amount - (knownRecurring[i]?.amount ?? 0)), provisional: p.provisional })));
    const whole = recommend(known);
    const recommendation: Recommendation =
      discretionary.amount === null ? whole : { ...whole, amount: roundUp10(discretionary.amount + Math.max(0, recurringLatest ?? 0)) };
    const existing = g.categoryId === null ? undefined : input.existingBudgets.find((b) => b.categoryId === g.categoryId);
    return {
      categoryId: g.categoryId,
      group: g.group,
      series,
      recurringSeries,
      recommendation,
      recurringLatest,
      budgetable: BUDGETABLE.has(g.group) && g.categoryId !== null,
      existingBudget: existing ? { amount: existing.amount, source: existing.source } : null,
    };
  });
  lines.sort((a, b) => (b.recommendation.average ?? 0) - (a.recommendation.average ?? 0));

  const sumOf = (pred: (l: CategoryLine) => boolean): number | null => {
    const picked = lines.filter(pred);
    if (picked.some((l) => l.recommendation.amount === null)) return null;
    return round2(picked.reduce((s, l) => s + (l.recommendation.amount ?? 0), 0));
  };
  const incomeSeries = input.months
    .filter((m) => byMonth.get(m)!.state !== "unknown")
    .map((m) => ({ amount: input.income.find((i) => i.month === m)?.amount ?? 0, provisional: byMonth.get(m)!.state === "provisional" }));
  return {
    months: quality,
    lines,
    commitments: input.commitments,
    unverifiedRecurring: input.unverifiedRecurring,
    totals: {
      spending: sumOf((l) => l.group === "spending" && l.budgetable),
      financing: sumOf((l) => l.group === "financing"),
      loanCommitments: round2(input.commitments.filter((c) => c.kind === "loan").reduce((s, c) => s + c.monthlyAmount, 0)),
      expectedIncome: recommend(incomeSeries),
      pendingIncome: round2(input.evidence.filter((e) => byMonth.has(e.month)).reduce((s, e) => s + e.pendingIncome.sum, 0)),
      savingsGoals: input.savingsGoalsMonthly,
    },
    provisional: quality.some((q) => q.state !== "complete"),
    completeMonths: quality.filter((q) => q.state === "complete").length,
  };
}

function emptyEvidence(month: MonthKey): MonthEvidence {
  return {
    month,
    accounts: [],
    cards: [],
    pendingOutgoing: { count: 0, sum: 0 },
    pendingIncome: { count: 0, sum: 0 },
    unitemizedCard: { count: 0, sum: 0 },
    ssotMismatch: false,
  };
}

/** The N calendar months that ended before `today`'s month (Israel business date), oldest first. */
export function completedMonths(today: string, count: 3 | 6 | 12): MonthKey[] {
  const [y, m] = today.split("-").map(Number);
  const out: MonthKey[] = [];
  for (let i = count; i >= 1; i--) {
    const d = new Date(Date.UTC(y!, m! - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}
