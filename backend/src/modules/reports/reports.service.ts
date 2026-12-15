import { prisma } from "../../config/database";
import { businessDate, monthRange, toMonthKey } from "../../utils/date.utils";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { countedExpenseInRange, spendingCreditInMonth } from "../dashboard/dashboard.repository";
import { recordedMonthTotals } from "../dashboard/monthlyAccounting.service";
import { monthlyOverview } from "../dashboard/monthlyOverview.service";
import { INCOME_TYPE_LABELS } from "../incomes/incomes.validation";



export const reportsService = {
  async monthly(userId: number, year: number, month: number) {
    const { financial, current, previous, spent, categories, range: { start, end } } = await monthlyOverview(userId, year, month);

    const [incomeGroups, expenses, creditTransactions] = await Promise.all([
        prisma.income.groupBy({
          by: ["type"],
          where: { userId, incomeDate: { gte: start, lt: end } },
          _sum: { amount: true },
        }),
        prisma.expense.findMany({
          where: countedExpenseInRange(userId, start, end),
          select: { expenseDate: true, amount: true },
        }),
        prisma.creditTransaction.findMany({
          where: spendingCreditInMonth(userId, start, end),
          select: { billingDate: true, amount: true },
        }),
      ]);

    const incomeByType = incomeGroups
      .map((group) => ({
        type: group.type,
        label: INCOME_TYPE_LABELS[group.type] ?? group.type,
        value: round2(decimalToNumber(group._sum.amount)),
      }))
      .sort((a, b) => b.value - a.value);

    const categoryById = new Map(categories.map((c) => [c.id, c]));
    const byCategory = [...spent.entries()]
      .map(([categoryId, value]) => {
        const category = categoryId !== null ? categoryById.get(categoryId) : undefined;
        return {
          name: category?.name ?? "לא מסווג",
          color: category?.color ?? "#6D6875",
          icon: category?.icon ?? "❓",
          value: round2(value),
        };
      })
      .filter((c) => c.value > 0)
      .sort((a, b) => b.value - a.value);

    // Cumulative daily spending across the month (manual + confirmed credit)
    const daysInMonth = Math.max(0, (end.getTime() - start.getTime()) / 86_400_000);
    const perDay = Array.from({ length: daysInMonth }, () => 0);
    for (const expense of expenses) {
      perDay[expense.expenseDate.getUTCDate() - 1] += decimalToNumber(expense.amount);
    }
    for (const tx of creditTransactions) {
      perDay[tx.billingDate.getUTCDate() - 1] += decimalToNumber(tx.amount);
    }
    let running = 0;
    const dailySpending = perDay.map((value, index) => {
      running += value;
      return { day: index + 1, daily: round2(value), cumulative: round2(running) };
    });

    return {
      monthKey: financial.monthKey,
      previousMonthKey: financial.comparison.monthKey,
      financial,
      current,
      previous,
      delta: {
        income: round2(current.incomeTotal - previous.incomeTotal),
        expense: round2(current.expenseTotal - previous.expenseTotal),
        balance: round2(current.balance - previous.balance),
      },
      incomeByType,
      byCategory,
      dailySpending,
    };
  },

  /** Income/expense/balance for the last N months (for the yearly trend view). */
  async trend(userId: number, year: number, month: number, months = 12) {
    const cutoff = new Date(`${businessDate()}T00:00:00Z`);
    cutoff.setUTCDate(cutoff.getUTCDate() + 1);
    const rows: Array<{
      monthKey: string;
      incomeTotal: number;
      expenseTotal: number;
      balance: number;
      recordedIncome: number | null;
      recordedSpending: number | null;
      recordedBalance: number | null;
    }> = [];
    for (let offset = months - 1; offset >= 0; offset -= 1) {
      const d = new Date(year, month - 1 - offset, 1);
      const y = d.getFullYear();
      const m = d.getMonth() + 1;
      const { start, end } = monthRange(y, m);
      const { totals, hasIncome, hasSpending } = await recordedMonthTotals(userId, { start, end: end < cutoff ? end : cutoff });
      rows.push({
        monthKey: toMonthKey(y, m), ...totals,
        recordedIncome: hasIncome ? totals.incomeTotal : null,
        recordedSpending: hasSpending ? totals.expenseTotal : null,
        recordedBalance: hasIncome && hasSpending ? totals.balance : null,
      });
    }
    return rows;
  },
};
