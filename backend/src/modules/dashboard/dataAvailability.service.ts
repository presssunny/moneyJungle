import { prisma } from "../../config/database";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { NON_SPENDING_TYPES } from "../credit/creditParser.service";
import { countedExpense, spendingCredit } from "./dashboard.repository";

/** What the app holds for one calendar month, per source. Counts are records, not proof the month is complete. */
export interface MonthAvailability {
  monthKey: string;
  incomeCount: number;
  expenseCount: number;
  bankCount: number;
  credit: { spendingCount: number; spendingTotal: number; financingCount: number; pendingCount: number };
}
/** First and last record date and the latest month holding records: a span, never a claim of continuous coverage. */
export interface SourceSpan { firstDate: string | null; lastDate: string | null; latestMonth: string | null; monthCount: number }
export interface DataAvailability { months: MonthAvailability[]; combined: SourceSpan; credit: SourceSpan & { latestPendingMonth: string | null } }

type DayRows = Array<{ day: Date; count: number; total?: number }>;
const iso = (d: Date) => d.toISOString().slice(0, 10);

function span(days: string[], monthsWith: string[]): SourceSpan {
  const sorted = [...days].sort();
  return { firstDate: sorted[0] ?? null, lastDate: sorted.at(-1) ?? null, latestMonth: [...monthsWith].sort().at(-1) ?? null, monthCount: monthsWith.length };
}

/**
 * Records per month for one user, aggregated in the database by day (a constant five grouped queries, whatever the
 * history length) and folded into months here. Card rows sit in their purchase month (billingDate), exactly as
 * spending is attributed; spending totals use the one spending selector, so they equal the dashboard's figures.
 */
export async function dataAvailability(userId: number): Promise<DataAvailability> {
  const [incomes, expenses, bank, spending, financing, pending] = await Promise.all([
    prisma.income.groupBy({ by: ["incomeDate"], where: { userId }, _count: { _all: true } }),
    prisma.expense.groupBy({ by: ["expenseDate"], where: { userId, ...countedExpense() }, _count: { _all: true } }),
    prisma.bankTransaction.groupBy({ by: ["transactionDate"], where: { userId }, _count: { _all: true } }),
    prisma.creditTransaction.groupBy({ by: ["billingDate"], where: { userId, ...spendingCredit }, _count: { _all: true }, _sum: { amount: true } }),
    prisma.creditTransaction.groupBy({ by: ["billingDate"], where: { userId, transactionType: { in: [...NON_SPENDING_TYPES] }, creditImport: { status: "confirmed" } }, _count: { _all: true } }),
    prisma.creditTransaction.groupBy({ by: ["billingDate"], where: { userId, creditImport: { status: { not: "confirmed" } } }, _count: { _all: true } }),
  ]);
  const rows = {
    income: incomes.map((g) => ({ day: g.incomeDate, count: g._count._all })),
    expense: expenses.map((g) => ({ day: g.expenseDate, count: g._count._all })),
    bank: bank.map((g) => ({ day: g.transactionDate, count: g._count._all })),
    spending: spending.map((g) => ({ day: g.billingDate, count: g._count._all, total: decimalToNumber(g._sum.amount) })),
    financing: financing.map((g) => ({ day: g.billingDate, count: g._count._all })),
    pending: pending.map((g) => ({ day: g.billingDate, count: g._count._all })),
  } satisfies Record<string, DayRows>;

  const months = new Map<string, MonthAvailability>();
  const month = (day: Date) => {
    const key = iso(day).slice(0, 7);
    const entry = months.get(key) ?? { monthKey: key, incomeCount: 0, expenseCount: 0, bankCount: 0, credit: { spendingCount: 0, spendingTotal: 0, financingCount: 0, pendingCount: 0 } };
    months.set(key, entry);
    return entry;
  };
  for (const r of rows.income) month(r.day).incomeCount += r.count;
  for (const r of rows.expense) month(r.day).expenseCount += r.count;
  for (const r of rows.bank) month(r.day).bankCount += r.count;
  for (const r of rows.spending) { const m = month(r.day);m.credit.spendingCount += r.count;m.credit.spendingTotal += r.total; }
  for (const r of rows.financing) month(r.day).credit.financingCount += r.count;
  for (const r of rows.pending) month(r.day).credit.pendingCount += r.count;
  const list = [...months.values()].sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  for (const m of list) m.credit.spendingTotal = round2(m.credit.spendingTotal);

  const confirmedCredit = [...rows.spending, ...rows.financing];
  const combinedDays = [...rows.income, ...rows.expense, ...rows.bank, ...confirmedCredit].map((r) => iso(r.day));
  const creditCount = (m: MonthAvailability) => m.credit.spendingCount + m.credit.financingCount;
  return {
    months: list,
    combined: span(combinedDays, list.filter((m) => m.incomeCount + m.expenseCount + m.bankCount + creditCount(m) > 0).map((m) => m.monthKey)),
    credit: {
      ...span(confirmedCredit.map((r) => iso(r.day)), list.filter((m) => creditCount(m) > 0).map((m) => m.monthKey)),
      latestPendingMonth: list.filter((m) => m.credit.pendingCount > 0).map((m) => m.monthKey).at(-1) ?? null,
    },
  };
}
