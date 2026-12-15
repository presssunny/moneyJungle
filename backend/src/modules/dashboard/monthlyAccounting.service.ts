import { monthRange } from "../../utils/date.utils";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { dashboardRepository } from "./dashboard.repository";

export interface AccountingRange { start: Date; end: Date }

export async function recordedMonthTotals(userId: number, { start, end }: AccountingRange) {
  const [incomes, expenses, credit] = await Promise.all([
    dashboardRepository.sumIncomes(userId, start, end),
    dashboardRepository.sumExpenses(userId, start, end),
    dashboardRepository.sumConfirmedCredit(userId, start, end),
  ]);
  const incomeTotal = round2(decimalToNumber(incomes._sum.amount));
  const expenseTotal = round2(decimalToNumber(expenses._sum.amount) + decimalToNumber(credit._sum.amount));
  const creditTotal = round2(decimalToNumber(credit._sum.amount));
  return {
    totals: { incomeTotal, expenseTotal, creditTotal, balance: round2(incomeTotal - expenseTotal) },
    hasIncome: incomes._sum.amount !== null,
    hasSpending: expenses._sum.amount !== null || credit._sum.amount !== null,
    hasCredit: credit._sum.amount !== null,
  };
}

export async function monthTotals(userId: number, year: number, month: number) {
  return (await recordedMonthTotals(userId, monthRange(year, month))).totals;
}

/** Manual expenses and approved purchase-month credit share one signed category rollup. */
export async function spendInRange(userId: number, { start, end }: AccountingRange) {
  const [expenses, credit] = await Promise.all([
    dashboardRepository.expensesByCategory(userId, start, end),
    dashboardRepository.creditByCategory(userId, start, end),
  ]);
  const cents = new Map<number | null, number>();
  for (const group of [...expenses, ...credit]) {
    const key = group.categoryId ?? null;
    cents.set(key, (cents.get(key) ?? 0) + Math.round(decimalToNumber(group._sum.amount) * 100));
  }
  return new Map([...cents].map(([category, value]) => [category, value / 100]));
}

export function spentByCategory(userId: number, year: number, month: number) {
  return spendInRange(userId, monthRange(year, month));
}
