import type { MonthCoverage } from "../../types/money.types";
import { percent, round2 } from "../../utils/money.utils";

export interface MonthObservation {
  monthKey: string;
  income: number | null;
  spending: number | null;
  creditSpending: number | null;
  coverage: MonthCoverage;
  overlapRisk: boolean;
}

export interface BudgetTarget {
  id: number;
  categoryId: number;
  amount: number;
  source: "manual" | "generated";
  planId: number | null;
}

const difference = (a: number | null, b: number | null) => a === null || b === null ? null : round2(a - b);
const cents = (value: number) => Math.round(value * 100);
const sum = (values: readonly number[]) => values.reduce((total, value) => total + cents(value), 0) / 100;
const sumObserved = (values: readonly number[], complete: boolean) => values.length || complete ? sum(values) : null;

export function buildMonthlyFinancial(current: MonthObservation, previous: MonthObservation) {
  const balance = difference(current.income, current.spending);
  const comparable = [current, previous].every(m => m.coverage.state === "complete" && !m.overlapRisk);
  return {
    ...current,
    balance,
    comparison: {
      monthKey: previous.monthKey,
      income: previous.income,
      spending: previous.spending,
      balance: difference(previous.income, previous.spending),
      coverage: previous.coverage,
      overlapRisk: previous.overlapRisk,
      incomeDelta: comparable ? difference(current.income, previous.income) : null,
      spendingDelta: comparable ? difference(current.spending, previous.spending) : null,
      balanceDelta: comparable ? difference(balance, difference(previous.income, previous.spending)) : null,
    },
  };
}

export type MonthlyFinancial = ReturnType<typeof buildMonthlyFinancial>;
type BudgetStatus = "no_budget" | "unknown" | "partial" | "within" | "overrun";

export function buildBudgetOverview(
  financial: MonthlyFinancial,
  budgets: readonly BudgetTarget[],
  spent: ReadonlyMap<number | null, number>,
  categoryNames: ReadonlyMap<number, string>,
  fixed: ReadonlyMap<number, number> = new Map(),
) {
  const complete = financial.coverage.state === "complete" && !financial.overlapRisk;
  const targets = new Map(budgets.map(b => [b.categoryId, b]));
  const ids = new Set([...targets.keys(), ...[...spent.keys()].filter((id): id is number => id !== null)]);
  const categories = [...ids].map(categoryId => {
    const budget = targets.get(categoryId);
    const target = budget?.amount ?? null;
    const actual = spent.has(categoryId) ? round2(spent.get(categoryId)!) : complete ? 0 : null;
    const remaining = difference(target, actual);
    const fixedAmount = fixed.get(categoryId) ?? null;
    return {
      categoryId, name: categoryNames.get(categoryId) ?? "קטגוריה לא ידועה",
      budgetId: budget?.id ?? null,
      target,
      spent: actual,
      remaining,
      overrun: remaining === null ? null : Math.max(0, -remaining),
      usedPercent: target !== null && target > 0 && actual !== null && complete ? percent(actual, target) : null,
      source: budget?.source ?? null,
      planId: budget?.planId ?? null,
      fixed: fixedAmount,
      variable: null,
      unclassified: actual === null ? null : round2(actual - (fixedAmount ?? 0)),
    };
  });
  const inScope = categories.filter(c => c.budgetId !== null);
  const target = budgets.length ? sum(budgets.map(b => b.amount)) : null;
  const budgetedSpending = target === null ? null : sumObserved(inScope.flatMap(c => c.spent === null ? [] : [c.spent]), complete);
  const remaining = difference(target, budgetedSpending);
  const overruns = inScope.filter(c => (c.overrun ?? 0) > 0);
  const overrun = budgetedSpending === null ? null : sum(overruns.map(c => c.overrun!));
  const status: BudgetStatus = target === null ? "no_budget"
    : budgetedSpending === null ? "unknown"
    : overruns.length ? "overrun"
    : complete && target > 0 ? "within"
    : "partial";
  return {
    target, recordedSpending: financial.spending, budgetedSpending, remaining, overrun, status,
    usedPercent: target !== null && target > 0 && budgetedSpending !== null && complete ? percent(budgetedSpending, target) : null,
    overrunCount: overruns.length,
    zeroBudgetOverrun: sum(overruns.filter(c => c.target === 0).map(c => c.overrun!)),
    unbudgetedSpending: sumObserved(categories.filter(c => c.budgetId === null).flatMap(c => c.spent === null ? [] : [c.spent]), complete),
    uncategorizedSpending: spent.has(null) ? round2(spent.get(null)!) : complete ? 0 : null,
    categories,
  };
}

export type BudgetOverview = ReturnType<typeof buildBudgetOverview>;
