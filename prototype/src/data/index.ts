import { useMemo } from "react";
import { daysInMonth, formatMoney, hasMonthData, monthKey, monthName, pad2, round2, shiftMonth, sum } from "../lib/format";
import { goalSaved, useMock, type MockState } from "../state/mockServer";
import { useApp } from "../state/AppState";
import type { BudgetStatus, Month, Scenario } from "../types";
import { ACCOUNT_COVERAGE, ACHIEVEMENTS, BUDGET_GROUPS, INCOME_CATEGORIES, INSIGHTS, MONTH_COVERAGE, REVIEW } from "./base";
import type { Agenda, AlertItem, BankAccount, BudgetGroup, BudgetGroupView, BudgetOverview, CardInfo, CategoryDef, CategoryRow, CompareRow, CoverageItem, CoverageView, DayInfo, Goal, InsideLine, Loan, LoanPaymentRow, MoneyPicture, NetWorthComponent, NetWorthView, PlanRow, SeriesPoint, Summary, Txn } from "./types";
import { BANKS } from "./base";

export interface Data {
  summary: Summary;
  categories: CategoryRow[];
  budgetOverview: BudgetOverview;
  budgetGroups: BudgetGroupView[];
  uncategorized: { count: number; amount: number | null };
  txns: Txn[];
  cards: CardInfo[];
  banks: BankAccount[];
  loans: Loan[];
  goals: Goal[];
  goalsTotals: { saved: number; target: number; pct: number | null; pctLabel: string | null };
  assets: MockState["assets"];
  netWorth: NetWorthView;
  coverage: CoverageView | null;
  moneyPicture: MoneyPicture;
  loanPayments: LoanPaymentRow[];
  agenda: Agenda[];
  agendaTotal: number | null;
  calendarTotal: number | null;
  undecidedPast: number;
  days: DayInfo[];
  recurring: MockState["recurring"];
  subs: MockState["subs"];
  alerts: AlertItem[];
  activity: MockState["activity"];
  docs: MockState["docs"];
  review: typeof REVIEW;
  customers: MockState["customers"];
  series: SeriesPoint[];
  series12: SeriesPoint[];
  compare: CompareRow[];
  forecast: { id: string; label: string; values: number[] }[];
  insights: string[];
  achievements: typeof ACHIEVEMENTS;
  incomeCategories: typeof INCOME_CATEGORIES;
  nextDebit: { cardId: string; label: string; amount: number | null; date: string | null; estimated: boolean } | null;
  budgetTotals: { target: number | null; spent: number | null; remaining: number | null; overrun: number | null };
  planRows: PlanRow[];
  budgetRev: number;
  mk: string;
}

const HISTORY_JAN_MAY: Record<string, { income: number; spent: number }> = {
  "2026-01": { income: 21200, spent: 16900 }, "2026-02": { income: 21800, spent: 17400 }, "2026-03": { income: 22400, spent: 20100 },
  "2026-04": { income: 21600, spent: 16700 }, "2026-05": { income: 21900, spent: 17100 },
};

const counted = (t: Txn): boolean => !t.pending && !t.exclude && t.direction !== "transfer";
const dayOf = (t: Txn): number => Number(t.date.slice(0, 2));

const cents = (n: number): number => Math.round(n * 100);
const fromCents = (c: number | null): number | null => (c === null ? null : c / 100);
const STATUS_ORDER: Record<BudgetStatus, number> = { overrun: 0, zero: 1, near: 2, full: 3, partial: 4, unknown: 5, within: 6, no_budget: 7 };
export const groupOf = (c: CategoryDef): BudgetGroup => (c.evidence?.verified === true ? c.group : "unclassified");

/** Thresholds use exact cents before any rounding: 99.97% is near, never full; one agora over is an overrun. */
function statusOf(targetC: number | null, spentC: number | null): BudgetStatus {
  if (targetC === null) return "no_budget";
  if (spentC === null) return "unknown";
  if (targetC === 0) return "zero";
  if (spentC > targetC) return "overrun";
  if (spentC === targetC) return "full";
  return spentC * 100 >= targetC * 90 ? "near" : "within";
}

/** Display text only: an amount under the target never reads 100%. */
function pctLabelOf(spentC: number | null, targetC: number | null): string | null {
  if (spentC === null || targetC === null || targetC <= 0) return null;
  const rounded = Math.round((spentC * 100) / targetC);
  return spentC < targetC && rounded >= 100 ? "99.9" : String(rounded);
}

/** One decimal under 10%, a positive amount below 0.1% never shows as 0%, and under 100% never rounds up to 100%. */
function goalPctLabel(savedC: number, targetC: number): string {
  if (targetC <= 0 || savedC <= 0) return "0%";
  const raw = (savedC * 100) / targetC;
  if (raw < 0.1) return "פחות מ־0.1%";
  if (raw < 10) {
    const one = Math.round(raw * 10) / 10;
    if (one < 10) return `${one.toFixed(1)}%`;
  }
  const whole = Math.round(raw);
  return `${raw < 100 ? Math.min(99, whole) : whole}%`;
}

function monthSums(ms: MockState, mk: string): { income: number; spent: number } {
  const rows = ms.txns.filter((t) => t.mk === mk && counted(t));
  return { income: sum(rows.filter((t) => t.direction === "income").map((t) => t.amount ?? 0)), spent: sum(rows.filter((t) => t.direction === "expense").map((t) => t.amount ?? 0)) };
}

function seriesFor(ms: MockState, month: Month, span: number, scenario: Scenario): SeriesPoint[] {
  return Array.from({ length: span }, (_, i): SeriesPoint => {
    const m = shiftMonth(month, i - (span - 1));
    const mk = monthKey(m);
    const label = monthName(m);
    const last = i === span - 1;
    if (!hasMonthData(m)) {
      const h = HISTORY_JAN_MAY[mk];
      return h ? { label, income: h.income, spent: h.spent, partial: false } : { label, income: null, spent: null, partial: false };
    }
    if (scenario === "unknown" && last) return { label, income: null, spent: null, partial: true };
    const s = monthSums(ms, mk);
    return { label, income: s.income, spent: s.spent, partial: mk === "2026-12" || (scenario === "partial" && i === span - 3) };
  });
}

/** Synthetic fixture payment whose principal/interest split is missing (only when the loan-split fixture is on). */
export const UNSPLIT_PAYMENT_CENTS = 60000;

/** The split comes from the ledger rows; the payment comes from the loan record. Nothing is derived by a formula. */
function loanPaymentsOf(ms: MockState, principalC: number, interestC: number, unsplit: boolean): LoanPaymentRow[] {
  const loan = ms.loans.find((l) => !l.closed && l.monthly !== null);
  const rows: LoanPaymentRow[] = [];
  if (loan && loan.monthly !== null && (principalC > 0 || interestC > 0)) {
    const paymentC = cents(loan.monthly);
    rows.push({ id: loan.id, loanName: loan.name, paymentCents: paymentC, principalCents: principalC, interestCents: interestC, reconciled: principalC + interestC === paymentC });
  }
  if (unsplit) rows.push({ id: "unsplit", loanName: "הלוואה לדוגמה (פיצול חסר)", paymentCents: UNSPLIT_PAYMENT_CENTS, principalCents: null, interestCents: null, reconciled: true });
  return rows;
}

export const NETWORTH_VARIANTS: { id: string; label: string }[] = [
  { id: "realistic", label: "מציאותי: קרן פנסיה בלי ערך" },
  { id: "all_known", label: "הכול ידוע" },
  { id: "missing_liability", label: "יתרת חוב לא ידועה" },
  { id: "unknown_sign", label: "רכיב בלי סימן ידוע" },
  { id: "overlap", label: "ספירה כפולה אפשרית" },
];

/** Label rule: a lower bound only when liabilities are fully known, every missing part is a non-negative asset and nothing is counted twice. */
function netWorthOf(ms: MockState, variant: string, shown: boolean): NetWorthView {
  if (!shown) return { valueCents: null, value: null, label: "partial", reason: "אין נתונים לחודש הזה.", components: [], atLeast: false };
  const comps: NetWorthComponent[] = [
    ...ms.assets.map((a): NetWorthComponent => ({ id: `a-${a.id}`, label: a.name, kind: "asset", cents: variant === "all_known" && a.value === null ? 2100000 : a.value === null ? null : cents(a.value), signKnown: true, note: variant === "all_known" && a.value === null ? "ערך סינתטי לבדיקה" : a.note })),
    ...BANKS.map((b): NetWorthComponent => ({ id: `b-${b.id}`, label: `${b.name} ${b.last4}`, kind: "cash", cents: b.balance === null ? null : cents(b.balance), signKnown: b.balance !== null, note: b.stale ? "היתרה ישנה" : "יתרת בנק" })),
    ...ms.loans.filter((l) => !l.closed).map((l): NetWorthComponent => ({ id: `l-${l.id}`, label: l.name, kind: "liability", cents: variant === "missing_liability" || l.remaining === null ? null : cents(l.remaining), signKnown: true, note: "יתרת חוב: מופחתת מהשווי, לא הוצאה" })),
  ];
  if (variant === "unknown_sign") comps.push({ id: "x-fx", label: "חשבון מט״ח משותף", kind: "cash", cents: null, signKnown: false, note: "אין נתון, ואי אפשר לדעת אם זו יתרה או חוב" });
  const emergency = ms.goals.find((g) => g.id === "g3");
  if (variant === "overlap" && emergency) comps.push({ id: "x-goal", label: "קרן חירום (יעד חיסכון)", kind: "asset", cents: cents(goalSaved(emergency)), signKnown: true, overlapsWith: "b-b1", note: "יעד חיסכון הוא סימון בתוך הכסף הקיים" });
  const missing = comps.filter((c) => c.cents === null);
  const liabilityMissing = missing.filter((c) => c.kind === "liability");
  const signMissing = missing.filter((c) => c.kind !== "liability" && !(c.kind === "asset" && c.signKnown));
  const doubled = comps.filter((c) => c.overlapsWith !== undefined);
  const names = (rows: NetWorthComponent[]): string => rows.map((c) => c.label).join(", ");
  const plus = comps.filter((c) => c.kind !== "liability").reduce((s, c) => s + (c.cents ?? 0), 0);
  const minus = comps.filter((c) => c.kind === "liability").reduce((s, c) => s + (c.cents ?? 0), 0);
  const valueCents = plus - minus;
  const base = { valueCents, value: valueCents / 100, components: comps };
  if (liabilityMissing.length === 0 && signMissing.length === 0 && doubled.length === 0) {
    return missing.length === 0
      ? { ...base, label: "net", reason: null, atLeast: false }
      : { ...base, label: "lower_bound", reason: `חסר ערך לנכסים שאינם שליליים (${names(missing)}), לכן השווי בפועל לפחות הסכום המוצג.`, atLeast: true };
  }
  const reasons = [
    ...(liabilityMissing.length > 0 ? [`יתרת חוב לא ידועה (${names(liabilityMissing)}): בלעדיה אי אפשר לדעת אם השווי גבוה או נמוך מהמוצג`] : []),
    ...(signMissing.length > 0 ? [`רכיב בלי נתון ובלי סימן ידוע (${names(signMissing)}): ייתכן שהוא חוב`] : []),
    ...(doubled.length > 0 ? [`ספירה כפולה אפשרית: ${names(doubled)} כבר מוכל ביתרת הבנק`] : []),
  ];
  return { ...base, label: "partial", reason: `${reasons.join(". ")}.`, atLeast: false };
}

export function buildData(month: Month, scenario: Scenario, ms: MockState): Data {
  const mk = monthKey(month);
  const has = hasMonthData(month) && scenario !== "empty";
  const unknown = scenario === "unknown";
  const partial = scenario === "partial";

  const rawTxns = has ? ms.txns.filter((t) => t.mk === mk) : [];
  const txns: Txn[] = [...rawTxns]
    .sort((a, b) => dayOf(b) - dayOf(a) || b.id - a.id)
    .map((t) => (unknown && t.source === "credit" && t.direction === "expense" ? { ...t, amount: null } : t));
  const expenseDefs = ms.categories.filter((c) => c.kind === "expense");
  const budget = ms.budgets[mk] ?? {};
  const spentOf = (id: string): number => sum(rawTxns.filter((t) => t.category === id && t.direction === "expense" && counted(t)).map((t) => t.amount ?? 0));

  const categories: CategoryRow[] = has
    ? expenseDefs.flatMap((c): CategoryRow[] => {
        const target = budget[c.id]?.target ?? null;
        const total = spentOf(c.id);
        if (c.group === "periodic" && target === null && total === 0) return [];
        if (unknown && target === 0) return [];
        const spent = unknown || (partial && c.id === "dining") ? null : total;
        const targetC = target === null ? null : cents(target);
        const spentC = spent === null ? null : cents(spent);
        const base = statusOf(targetC, spentC);
        const status: BudgetStatus = partial && (base === "within" || base === "near" || base === "full") ? "partial" : base;
        return [{
          id: c.id, name: c.name, icon: c.icon, group: groupOf(c), evidence: c.evidence, target, spent,
          remaining: targetC !== null && spentC !== null ? (targetC - spentC) / 100 : null,
          targetCents: targetC, spentCents: spentC, excessCents: targetC !== null && spentC !== null && spentC > targetC ? spentC - targetC : 0,
          pct: targetC !== null && targetC > 0 && spentC !== null ? Math.round((spentC * 100) / targetC) : null, pctLabel: pctLabelOf(spentC, targetC),
          status, provenance: budget[c.id]?.provenance ?? "ידני",
        }];
      })
    : [];

  const incomeTotal = sum(rawTxns.filter((t) => t.direction === "income" && counted(t)).map((t) => t.amount ?? 0));
  const spentTotal = sum(rawTxns.filter((t) => t.direction === "expense" && counted(t)).map((t) => t.amount ?? 0));
  const uncatRows = rawTxns.filter((t) => t.direction === "expense" && t.category === null && counted(t));

  const coverage: CoverageItem[] = has
    ? [
        { id: "bank", label: "עו״ש ראשי 5530", state: "verified", note: "עודכן ב־04.12.2026" },
        { id: "visa", label: "ויזה 4821", state: unknown ? "unknown" : "verified", note: unknown ? "אין דוח לחודש הזה" : "עודכן ב־05.12.2026" },
        { id: "mc", label: "מאסטרקארד 7305", state: partial || unknown ? "partial" : "verified", note: partial || unknown ? "ממתין לאישור" : "עודכן ב־11.12.2026" },
      ]
    : [];

  const sumC = (rows: CategoryRow[]): number => rows.reduce((s, c) => s + (c.spentCents ?? 0), 0);
  const budgetedRows = categories.filter((c) => c.targetCents !== null);
  const unbudgetedRows = categories.filter((c) => c.targetCents === null);
  const allKnown = budgetedRows.every((c) => c.spentCents !== null);
  const shown = has && !unknown;
  const targetSumC = budgetedRows.reduce((s, c) => s + (c.targetCents ?? 0), 0);
  const targetSum = targetSumC / 100;
  const budgetedC = shown ? sumC(budgetedRows) : null;
  const unbudgetedC = shown ? sumC(unbudgetedRows) : null;
  const uncatC = shown ? uncatRows.reduce((s, t) => s + cents(t.amount ?? 0), 0) : null;
  const recordedC = budgetedC !== null && unbudgetedC !== null && uncatC !== null ? budgetedC + unbudgetedC + uncatC : null;
  // Remaining is unused room in budgeted categories only; overrun is the sum of excesses. Neither offsets the other.
  const remainingC = shown && allKnown ? budgetedRows.reduce((s, c) => s + Math.max(0, (c.targetCents ?? 0) - (c.spentCents ?? 0)), 0) : null;
  const overrunC = shown ? budgetedRows.reduce((s, c) => s + c.excessCents, 0) : null;
  const netC = remainingC !== null && overrunC !== null ? remainingC - overrunC : null;
  const centsOf = { recorded: recordedC, budgeted: budgetedC, unbudgeted: unbudgetedC, uncategorized: uncatC, remaining: remainingC, overrun: overrunC, net: netC };
  // A recorded overrun is always shown; "partial" only replaces the success statuses (never a confirmed-success tone under partial coverage).
  const overviewStatus: BudgetStatus = unknown || budgetedC === null ? "unknown"
    : overrunC !== null && overrunC > 0 ? "overrun"
    : partial ? "partial"
    : budgetedRows.length === 0 ? "no_budget"
    : statusOf(targetSumC, budgetedC);
  const budgetOverview: BudgetOverview = {
    certainty: unknown ? "unknown" : partial ? "partial" : "verified",
    recorded: fromCents(recordedC), budgeted: fromCents(budgetedC), unbudgeted: fromCents(unbudgetedC), uncategorized: fromCents(uncatC), remaining: fromCents(remainingC), overrun: fromCents(overrunC), net: fromCents(netC),
    cents: centsOf,
    uncategorizedCount: has ? uncatRows.length : 0,
    status: overviewStatus,
  };
  const budgetGroups: BudgetGroupView[] = has
    ? BUDGET_GROUPS.map((g): BudgetGroupView => {
        const rows = categories.filter((c) => c.group === g.id).sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name, "he"));
        const spentC = rows.some((c) => c.spentCents !== null) ? sumC(rows) : null;
        return { id: g.id, title: g.title, note: g.note, categories: rows, count: rows.length, spent: fromCents(spentC), spentCents: spentC, incomplete: rows.some((c) => c.spentCents === null) };
      })
    : [];
  const budgetTotals = has
    ? { target: targetSum, spent: allKnown ? budgetOverview.budgeted : null, remaining: budgetOverview.remaining, overrun: budgetOverview.overrun }
    : { target: null, spent: null, remaining: null, overrun: null };

  const summary: Summary = has
    ? {
        hasData: true,
        income: unknown ? null : incomeTotal,
        spent: unknown ? null : spentTotal,
        left: unknown ? null : round2(incomeTotal - spentTotal),
        certainty: unknown ? "unknown" : partial ? "partial" : "verified",
        caption: partial ? "עד כה, לפי הנתונים שהתקבלו. דוח מאסטרקארד 7305 עוד לא אושר." : unknown ? "עוד אין דוחות לחודש הזה, לכן הסכומים לא ידועים." : null,
        budgetUsePct: unknown || partial || !allKnown || targetSumC === 0 || budgetedC === null ? null : Math.round((budgetedC * 100) / targetSumC),
        coverage,
      }
    : { hasData: false, income: null, spent: null, left: null, certainty: "unknown", caption: null, budgetUsePct: null, coverage: [] };

  const cards: CardInfo[] = has ? ms.cards.map((c): CardInfo => (unknown ? { ...c, nextAmount: null, chargeDate: c.id === "visa4821" ? c.chargeDate : null } : partial && c.id === "mc7305" ? { ...c, nextAmountKind: "partial" as const } : c)) : [];
  const banks: BankAccount[] = has ? BANKS.map((b): BankAccount => (unknown ? { ...b, balance: null } : b)) : [];
  const loans: Loan[] = has ? ms.loans.map((l): Loan => (unknown && !l.closed ? { ...l, remaining: null } : l)) : [];
  const visa = cards.find((c) => c.id === "visa4821");

  const sumCents = (rows: Txn[]): number => rows.reduce((s, t) => s + cents(t.amount ?? 0), 0);
  const principalRows = rawTxns.filter((t) => t.exclude === "principal" && !t.pending);
  const loanSplitUnknown = ms.marks["fixture:loansplit"] === "unknown";
  const incomeC = shown ? sumCents(rawTxns.filter((t) => t.direction === "income" && counted(t))) : null;
  const spentAllC = shown ? sumCents(rawTxns.filter((t) => t.direction === "expense" && counted(t))) : null;
  const principalC = shown ? sumCents(principalRows) : null;
  const unsplitC = shown ? (loanSplitUnknown ? UNSPLIT_PAYMENT_CENTS : 0) : null;
  const leftC = incomeC !== null && spentAllC !== null ? incomeC - spentAllC : null;
  const cashFlowC = leftC !== null && principalC !== null && unsplitC !== null ? leftC - principalC - unsplitC : null;
  const bankC = banks.length > 0 && banks.every((b) => b.balance !== null) ? banks.reduce((s, b) => s + cents(b.balance ?? 0), 0) : null;
  const moneyPicture: MoneyPicture = { incomeMinusExpenseCents: leftC, principalCents: principalC, unsplitCents: unsplitC, cashFlowCents: cashFlowC, bankBalanceCents: bankC, bankAsOf: banks[0]?.asOf ?? "" };
  const loanPayments = shown ? loanPaymentsOf(ms, sumCents(principalRows), sumCents(rawTxns.filter((t) => t.category === "interest" && t.direction === "expense" && counted(t))), loanSplitUnknown) : [];

  const covBase = MONTH_COVERAGE[mk];
  const coverageView: CoverageView | null = has && covBase
    ? {
        month: { approved: unknown || partial ? false : covBase.approved, pending: covBase.pending, calendar: unknown ? "unknown" : partial ? "partial" : covBase.calendar },
        accounts: ACCOUNT_COVERAGE.map((a) => (unknown && a.id === "visa4821" ? { ...a, approved: false, calendar: "unknown" as const } : partial && a.id === "mc7305" ? { ...a, approved: false } : a)),
      }
    : null;

  const agenda: Agenda[] = has
    ? ms.agenda.map((a): Agenda => {
        if (a.decided) return a;
        if (a.id === "ag2") return { ...a, amount: visa?.nextAmount ?? null };
        if (unknown) return { ...a, amount: null, kind: "unknown" };
        return partial && a.id === "ag4" ? { ...a, kind: "partial" } : a;
      })
    : [];
  const upcoming = agenda.filter((a) => !a.decided);
  const agendaTotal = upcoming.length === 0 || upcoming.some((a) => a.amount === null) ? null : sum(upcoming.map((a) => a.amount ?? 0));

  const last = daysInMonth(month);
  const dayMap = new Map<number, { name: string; amount: number | null }[]>();
  const put = (day: number, name: string, amount: number | null): void => {
    if (day < 1 || day > last) return;
    dayMap.set(day, [...(dayMap.get(day) ?? []), { name, amount: unknown ? null : amount }]);
  };
  if (has) {
    ms.recurring.forEach((r) => put(r.day, r.name, r.amount));
    cards.forEach((c) => { if (c.chargeDate && c.nextAmount !== null) put(Number(c.chargeDate.slice(0, 2)), `חיוב ${c.issuer} ${c.last4}`, c.nextAmount); });
    ms.agenda.filter((a) => !a.decided && a.date.slice(3) === `${pad2(month.m)}.${month.y}` && !/^ag[1-6]$/.test(a.id)).forEach((a) => put(Number(a.date.slice(0, 2)), a.name, a.amount));
  }
  const days: DayInfo[] = [...dayMap.entries()].sort((a, b) => a[0] - b[0]).map(([day, items]): DayInfo => ({ day, items, total: items.some((i) => i.amount === null) ? null : sum(items.map((i) => i.amount ?? 0)) }));
  const calendarTotal = days.length === 0 || days.some((d) => d.total === null) ? null : sum(days.map((d) => d.total ?? 0));

  const prevMonth = shiftMonth(month, -1);
  const prevMk = monthKey(prevMonth);
  const prevRows = ms.txns.filter((t) => t.mk === prevMk && t.direction === "expense" && counted(t));
  const hasPrev = hasMonthData(prevMonth);
  // Comparable = both months fully covered. The mock has no overlapping statements, so overlap never blocks.
  const calendarOk = (k: string): boolean => MONTH_COVERAGE[k]?.calendar !== "partial";
  const bothCovered = !unknown && !partial && hasPrev && calendarOk(mk) && calendarOk(prevMk);
  const compare: CompareRow[] = categories.map((c): CompareRow => {
    const since = expenseDefs.find((def) => def.id === c.id)?.since;
    const trackedBefore = since === undefined || since <= prevMk;
    const previous = !hasPrev || unknown || !trackedBefore ? null : sum(prevRows.filter((t) => t.category === c.id).map((t) => t.amount ?? 0));
    const prevC = previous === null ? null : cents(previous);
    const curC = c.spentCents;
    const delta = bothCovered && curC !== null && prevC !== null ? (curC - prevC) / 100 : null;
    const pct = delta !== null && curC !== null && prevC !== null && prevC > 0 ? Math.round(((curC - prevC) * 100) / prevC) : null;
    const reason = delta !== null && pct !== null ? null
      : partial ? "כיסוי חלקי: אין השוואה"
      : unknown || curC === null ? "אין נתון לחודש הנוכחי: אין השוואה"
      : !calendarOk(mk) || !calendarOk(prevMk) ? "חודש בכיסוי חלקי: אין השוואה"
      : previous === null ? "חודש קודם לא ידוע"
      : "חודש קודם ₪0: אין אחוז";
    return { id: c.id, name: c.name, icon: c.icon, current: c.spent, previous, delta, pct, reason };
  });

  const goals: Goal[] = has ? ms.goals.map((g): Goal => {
    const saved = goalSaved(g);
    const savedC = cents(saved);
    const targetC = cents(g.target);
    return { id: g.id, name: g.name, target: g.target, saved, pct: targetC > 0 ? (savedC * 100) / targetC : 0, pctLabel: goalPctLabel(savedC, targetC) };
  }) : [];
  const goalsSaved = sum(goals.map((g) => g.saved));
  const goalsTarget = sum(goals.map((g) => g.target));
  const assets = has ? ms.assets.map((a) => (unknown ? { ...a, value: null } : a)) : [];
  const netWorth = netWorthOf(ms, ms.marks["fixture:networth"] ?? "realistic", has && !unknown);

  const overrunAlerts: AlertItem[] = has && !unknown ? categories.filter((c) => c.status === "overrun" || (c.status === "zero" && (c.spentCents ?? 0) > 0)).map((c): AlertItem => ({ id: `ov-${c.id}`, title: `חריגה בקטגוריית ${c.name}`, text: "ההוצאה גבוהה מהיעד החודשי.", when: "היום", tone: "alert", read: ms.readIds.includes(`ov-${c.id}`) })) : [];
  const alerts = has ? [...overrunAlerts, ...ms.alerts.map((a): AlertItem => (ms.readIds.includes(a.id) ? { ...a, read: true } : a))].filter((a) => !ms.dismissed.includes(a.id)) : [];

  const review = has
    ? [REVIEW[0], ...(uncatRows.length > 0 ? [{ id: "rv2", title: `${uncatRows.length} תנועות ללא קטגוריה`, why: "הן נספרות בסך ההוצאות אך לא בקטגוריה.", blocking: false, to: "/transactions?tab=expenses&view=uncategorized" }] : []), REVIEW[2]]
    : [];

  const planRows: PlanRow[] = has
    ? expenseDefs.map((c): PlanRow => ({ id: c.id, name: c.name, group: groupOf(c), financing: c.financing === true, histAvg: unknown ? null : c.histAvg, histMonths: c.histMonths, recommended: unknown ? null : c.recommended, current: budget[c.id]?.target ?? null, provenance: budget[c.id]?.provenance ?? null, periodic: c.periodic ?? null }))
    : [];

  return {
    summary, categories, budgetOverview, budgetGroups, txns, cards, banks, loans, goals,
    goalsTotals: { saved: goalsSaved, target: goalsTarget, pct: goalsTarget > 0 ? (cents(goalsSaved) * 100) / cents(goalsTarget) : null, pctLabel: goalsTarget > 0 ? goalPctLabel(cents(goalsSaved), cents(goalsTarget)) : null },
    assets, netWorth, coverage: coverageView, moneyPicture, loanPayments,
    uncategorized: { count: has ? uncatRows.length : 0, amount: has && !unknown ? sum(uncatRows.map((t) => t.amount ?? 0)) : null },
    agenda, agendaTotal: has && !unknown ? agendaTotal : null, calendarTotal, undecidedPast: has ? ms.undecidedPast : 0, days,
    recurring: has ? ms.recurring : [], subs: has ? ms.subs : [], alerts, activity: has ? ms.activity : [], docs: has ? ms.docs : [], review,
    customers: ms.customers, series: has ? seriesFor(ms, month, 6, scenario) : [], series12: has ? seriesFor(ms, month, 12, scenario) : [], compare,
    forecast: has ? [
      { id: "keep", label: "ללא שינוי בהרגלים", values: [6400, 6500, 6300, 6600, 6400, 6700] },
      { id: "cut5", label: "קיצוץ של 5% בהוצאות משתנות", values: [6900, 7000, 6800, 7100, 6900, 7200] },
      { id: "cut10", label: "קיצוץ של 10% בהוצאות משתנות", values: [7400, 7500, 7300, 7600, 7400, 7700] },
    ] : [],
    insights: has ? INSIGHTS : [], achievements: has ? ACHIEVEMENTS : [], incomeCategories: INCOME_CATEGORIES,
    nextDebit: has && visa ? { cardId: visa.id, label: `${visa.issuer} ${visa.last4}`, amount: visa.nextAmount, date: visa.chargeDate, estimated: true } : null,
    budgetTotals, planRows, budgetRev: ms.budgetRev, mk,
  };
}

export function useData(): Data {
  const { month, scenario } = useApp();
  const ms = useMock();
  return useMemo(() => buildData(month, scenario, ms), [month, scenario, ms]);
}

export function categoryName(id: string | null, ms: MockState): string | null {
  return id ? ms.categories.find((c) => c.id === id)?.name ?? null : null;
}

/** "What is inside this amount": plain filters over the month's rows, grouped so accounting, cash flow and commitments never blend. */
export type InsideMetric = "income" | "spent" | "left" | "budget" | "category" | "nextDebit" | "savings" | "networth" | "calendar" | "reports"
  | "budget_recorded" | "budget_budgeted" | "budget_unbudgeted" | "budget_uncategorized" | "budget_remaining" | "budget_overrun";
export interface InsideView { accounting: InsideLine[]; cashflow: InsideLine[]; commitments: InsideLine[]; excluded: InsideLine[]; accountingTotal: number | null }

export function insideOf(d: Data, ms: MockState, metric: InsideMetric, categoryId: string | null): InsideView {
  const line = (t: Txn): InsideLine => ({ id: `t${t.id}`, label: t.desc, date: t.date, amount: t.amount, certainty: t.amount === null ? "unknown" : t.source === "credit" && t.pending ? "pending" : "actual", note: t.category ? categoryName(t.category, ms) ?? undefined : "ללא קטגוריה" });
  const income = d.txns.filter((t) => t.direction === "income" && counted(t));
  const spent = d.txns.filter((t) => t.direction === "expense" && counted(t));
  const out: InsideView = { accounting: [], cashflow: [], commitments: [], excluded: [], accountingTotal: null };
  const excludedAll = d.txns.filter((t) => t.direction !== "income" && !counted(t) && t.direction !== "transfer").map((t): InsideLine => ({ id: `x${t.id}`, label: t.desc, date: t.date, amount: t.amount, certainty: t.pending ? "pending" : "actual", note: t.pending ? "ממתין לאישור: עד האישור הוא לא נספר" : t.excludeNote ?? "לא נספר" }));
  const transfers = d.txns.filter((t) => t.direction === "transfer").map((t): InsideLine => ({ id: `x${t.id}`, label: t.desc, date: t.date, amount: t.amount, certainty: "actual", note: "העברה בין חשבונות שלך: לא הכנסה ולא הוצאה" }));
  const cardLines = d.cards.map((c): InsideLine => ({ id: `c${c.id}`, label: `חיוב ${c.issuer} ${c.last4}`, date: c.chargeDate, amount: c.nextAmount, certainty: c.nextAmount === null ? "unknown" : c.nextAmountKind === "verified" ? "actual" : "estimated", note: "לפי מועד החיוב בבנק (תזרים), לא לפי חודש הקנייה" }));
  const agendaLines = d.agenda.filter((a) => !a.decided).map((a): InsideLine => ({ id: `a${a.id}`, label: a.name, date: a.date, amount: a.amount, certainty: a.amount === null ? "unknown" : a.kind === "verified" ? "actual" : "estimated", note: "התחייבות עתידית: לא נספרת מעל הפועל" }));
  if (metric === "income" || metric === "left" || metric === "reports") { out.accounting.push(...income.map(line)); out.accountingTotal = d.summary.income; }
  if (metric === "spent" || metric === "left" || metric === "reports") { out.accounting.push(...spent.map(line)); out.accountingTotal = metric === "left" ? d.summary.left : d.summary.spent; }
  if (metric === "budget") { out.accounting.push(...spent.filter((t) => t.category !== null && d.categories.some((c) => c.id === t.category && c.target !== null)).map(line)); out.accountingTotal = d.budgetTotals.spent; }
  if (metric === "category") { out.accounting.push(...spent.filter((t) => t.category === categoryId).map(line)); out.accountingTotal = d.categories.find((c) => c.id === categoryId)?.spent ?? null; }
  const isSum = metric === "budget_recorded" || metric === "budget_budgeted" || metric === "budget_unbudgeted" || metric === "budget_uncategorized";
  const isGap = metric === "budget_remaining" || metric === "budget_overrun";
  if (isSum) {
    const inRow = (t: Txn, withTarget: boolean): boolean => {
      const row = d.categories.find((c) => c.id === t.category);
      return row !== undefined && row.spentCents !== null && (row.targetCents !== null) === withTarget;
    };
    const picked = metric === "budget_uncategorized" ? spent.filter((t) => t.category === null)
      : metric === "budget_budgeted" ? spent.filter((t) => inRow(t, true))
      : metric === "budget_unbudgeted" ? spent.filter((t) => inRow(t, false))
      : spent.filter((t) => t.category === null || inRow(t, true) || inRow(t, false));
    out.accounting.push(...picked.map(line));
    out.accountingTotal = metric === "budget_recorded" ? d.budgetOverview.recorded : metric === "budget_budgeted" ? d.budgetOverview.budgeted : metric === "budget_unbudgeted" ? d.budgetOverview.unbudgeted : d.budgetOverview.uncategorized;
    out.excluded.push(...excludedAll, ...transfers);
    out.cashflow.push(...cardLines);
  }
  if (isGap) {
    const exactMoney = (c: number): string => formatMoney(c / 100, { exact: true });
    out.accounting.push(...d.categories.flatMap((c): InsideLine[] => {
      if (c.targetCents === null || c.spentCents === null) return [];
      const room = metric === "budget_remaining" ? c.targetCents - c.spentCents : c.excessCents;
      if (room <= 0) return [];
      return [{ id: `g${c.id}`, label: c.name, date: null, amount: room / 100, certainty: "actual", note: `יעד ${exactMoney(c.targetCents)}, הוצאה ${exactMoney(c.spentCents)}` }];
    }));
    out.accountingTotal = metric === "budget_remaining" ? d.budgetOverview.remaining : d.budgetOverview.overrun;
    const side = (id: string, label: string, amount: number | null, note: string): InsideLine => ({ id, label, date: null, amount, certainty: amount === null ? "unknown" : "actual", note });
    if (metric === "budget_remaining") out.excluded.push(side("xr1", "הוצאות בקטגוריות ללא יעד", d.budgetOverview.unbudgeted, "לא נכנסות ל\"נותר\" ולא לחריגה, כי אין להן יעד."), side("xr2", "הוצאות ללא קטגוריה", d.budgetOverview.uncategorized, "לא שייכות לקטגוריה עם יעד."));
    else out.excluded.push(side("xo1", "מרווח שלא נוצל בקטגוריות אחרות", d.budgetOverview.remaining, "לא מקזז חריגה: כל חריגה נספרת במלואה."));
  }
  if (metric === "income" || metric === "spent" || metric === "left" || metric === "reports" || metric === "budget" || metric === "category") {
    out.excluded.push(...(metric === "income" ? [] : excludedAll.filter((x) => metric !== "category" || ms.txns.find((t) => `x${t.id}` === x.id)?.category === categoryId)), ...(metric === "category" || metric === "income" ? [] : transfers));
    if (metric === "income" || metric === "left" || metric === "reports") out.excluded.push(...d.txns.filter((t) => t.direction === "income" && !counted(t)).map((t): InsideLine => ({ id: `x${t.id}`, label: t.desc, date: t.date, amount: t.amount, certainty: "pending", note: "ממתין לאישור" })));
  }
  if (metric === "nextDebit") out.cashflow.push(...cardLines);
  if (metric === "spent" || metric === "left" || metric === "reports") out.cashflow.push(...cardLines);
  if (metric === "calendar") { out.cashflow.push(...d.days.flatMap((x) => x.items.map((i, k): InsideLine => ({ id: `d${x.day}-${k}`, label: i.name, date: `${pad2(x.day)}.${pad2(Number(d.mk.slice(5)))}`, amount: i.amount, certainty: i.amount === null ? "unknown" : "estimated", note: "לפי מועד החיוב" })))); out.accountingTotal = d.calendarTotal; }
  if (metric !== "savings" && metric !== "networth" && metric !== "category") out.commitments.push(...agendaLines);
  if (metric === "savings") { out.accounting.push(...ms.goals.map((g): InsideLine => ({ id: `g${g.id}`, label: g.name, date: null, amount: goalSaved(g), certainty: "actual", note: `התקדמות שנרשמה ידנית מתוך ${g.target.toLocaleString("en-US")}` }))); out.accountingTotal = d.goalsTotals.saved; out.excluded.push({ id: "gnote", label: "יעד חיסכון הוא סימון בתוך הכסף הקיים", date: null, amount: null, certainty: "estimated", note: "הסכום עשוי לחפוף ליתרות הבנק, ולכן אינו נוסף אליהן" }); }
  if (metric === "networth") {
    out.accounting.push(...d.assets.map((a): InsideLine => ({ id: `s${a.id}`, label: a.name, date: null, amount: a.value, certainty: a.value === null ? "unknown" : "actual", note: a.note })));
    out.accounting.push(...d.banks.map((b): InsideLine => ({ id: `b${b.id}`, label: `${b.name} ${b.last4}`, date: b.asOf, amount: b.balance, certainty: b.balance === null ? "unknown" : b.stale ? "estimated" : "actual", note: b.stale ? "היתרה ישנה" : "יתרת בנק" })));
    out.excluded.push(...d.loans.filter((l) => !l.closed).map((l): InsideLine => ({ id: `l${l.id}`, label: `${l.name}: מופחת מהשווי`, date: null, amount: l.remaining, certainty: l.remaining === null ? "unknown" : "actual", note: "יתרת חוב. לא הוצאה" })));
    out.accountingTotal = d.netWorth.value;
  }
  return out;
}
