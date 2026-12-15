import { prisma } from "../../config/database";
import type { MonthCoverage } from "../../types/money.types";
import { businessDate, monthRange, toMonthKey } from "../../utils/date.utils";
import { decimalToNumber } from "../../utils/money.utils";
import { cardChargeReport } from "../bank/cardChargeReport.service";
import { monthCoverageFrom, type StatementRange } from "../bank/statementCoverage.service";
import { incomeClassification } from "../bank/incomeClassification.service";
import { situationOf } from "../journey/picture.service";
import { normalizePayee } from "../bank/statementCommitments.detector";
import { countedExpenseInRange, dashboardRepository } from "./dashboard.repository";
import { recordedMonthTotals, spendInRange, type AccountingRange } from "./monthlyAccounting.service";
import { buildBudgetOverview, buildMonthlyFinancial, type MonthObservation } from "./monthlyOverview.calc";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const nextDay = (day: string) => new Date(Date.parse(day + "T00:00:00Z") + 86_400_000);
const reportedAmount = (amount: number, observed: boolean, complete: boolean) => observed || complete ? amount : null;

function accountingRange(year: number, month: number, today: string): AccountingRange {
  const { start, end } = monthRange(year, month);
  const cutoff = nextDay(today);
  return { start, end: end <= cutoff ? end : cutoff };
}

async function coverageInventory(userId: number) {
  const [accounts, statements, cards, creditRows, profile] = await Promise.all([
    prisma.bankAccount.findMany({ where: { userId }, select: { id: true } }),
    prisma.bankStatementImport.findMany({ where: { userId }, select: { bankAccountId: true, coverageFrom: true, coverageTo: true } }),
    prisma.creditCard.count({ where: { userId } }),
    prisma.creditTransaction.count({ where: { userId } }),
    prisma.financialProfile.findUnique({ where: { userId }, select: { scope: true, situation: true } }),
  ]);
  const scope = profile?.scope;
  const situation = situationOf(profile?.situation);
  const declaredBankOnly = !!scope && typeof scope === "object" && !Array.isArray(scope)
    && scope.accountsListed === true && scope.cardsListed === true && scope.manualOnly !== true
    && situation?.bankAccounts === accounts.length && situation.creditCards === 0 && situation.cashActivity === false;
  return {
    accounts, declaredBankOnly,
    hasCardData: cards > 0 || creditRows > 0,
    ranges: statements.map((s): StatementRange => ({ accountId: s.bankAccountId, from: iso(s.coverageFrom), to: iso(s.coverageTo) })),
  };
}

async function observedMonth(userId: number, monthKey: string, range: AccountingRange, today: string, inventory: Awaited<ReturnType<typeof coverageInventory>>) {
  const { start, end } = range;
  const financial = { gte: start, lt: end };
  const [recorded, bankReview] = await Promise.all([
    recordedMonthTotals(userId, range),
    prisma.bankTransaction.groupBy({
      by: ["resolution", "reconcileStatus"], where: { userId, transactionDate: financial },
      _count: { _all: true },
    }),
  ]);
  const { totals, hasIncome, hasSpending, hasCredit } = recorded;
  const overlapRisk = bankReview.some(row => row.resolution === "credit_card_unitemized")
    && (await cardChargeReport(userId, { from: start, to: end })).rows.some(row => row.match !== "unmatched");
  const unresolved = bankReview.some(row => row.reconcileStatus === "pending" || [
    null, "credit_card_unitemized", "income_review", "outgoing_review", "loan_repayment_unsplit",
  ].includes(row.resolution));
  const canVerify = inventory.declaredBankOnly && !inventory.hasCardData && !unresolved;
  const hasUnconfirmedIncome = canVerify && bankReview.some(row => row.resolution === "income")
    && (await incomeClassification.overview(userId, { month: monthKey })).rows.some(row =>
      row.date <= today && row.bucket === "income_unconfirmed");
  const bankCoverage = monthCoverageFrom(inventory.ranges, monthKey, today);
  const accountCoverage = inventory.accounts.map(({ id }) =>
    monthCoverageFrom(inventory.ranges.filter(r => r.accountId === id), monthKey, today, 0));
  const complete = monthKey < today.slice(0, 7) && canVerify && !hasUnconfirmedIncome
    && accountCoverage.length > 0 && accountCoverage.every(c => c.state === "complete");
  const toDate = monthKey === today.slice(0, 7) && canVerify && !hasUnconfirmedIncome
    && accountCoverage.length > 0 && accountCoverage.every(c => c.state === "to_date" && c.to >= today);
  // A range of observed card purchases, or bank coverage alone in a mixed household, cannot establish completeness.
  let coverage: MonthCoverage = { state: "unknown" };
  if (complete && bankCoverage.state === "complete") coverage = bankCoverage;
  else if (toDate) coverage = { state: "to_date", from: iso(start), to: today };
  else if (bankCoverage.state !== "unknown" || hasIncome || hasSpending) coverage = { state: "partial", from: null, to: null };
  const observation: MonthObservation = {
    monthKey, coverage, overlapRisk,
    income: reportedAmount(totals.incomeTotal, hasIncome, complete),
    spending: reportedAmount(totals.expenseTotal, hasSpending, complete),
    creditSpending: reportedAmount(totals.creditTotal, hasCredit, complete),
  };
  return { totals, observation, bankCoverage };
}

async function fixedBudgetSpending(userId: number, { start, end }: AccountingRange) {
  const recurring = await prisma.recurringPayment.findMany({
    where: { userId, bankStatus: "active", debitKind: "standing_order", verifiedSource: "bank_site", verifiedAt: { not: null }, detectedKey: { not: null } },
    select: { id: true, detectedKey: true, amount: true, verifiedAt: true, categoryId: true },
  });
  const fixed = new Map<number, number>();
  if (!recurring.length) return fixed;
  const assignments = await prisma.fundingAssignment.findMany({
    where: { userId, sourceKey: { in: recurring.map(r => `recurring:${r.id}`) } },
    select: { sourceKey: true, bankAccountId: true, confirmedAt: true },
  });
  const funding = new Map(assignments.map(a => [a.sourceKey, a]));
  if (!funding.size) return fixed;
  const byKey = new Map(recurring.map(r => [r.detectedKey, r]));
  const linked = await prisma.bankTransaction.findMany({
    where: { userId, linkedExpenseId: { not: null }, transactionDate: { gte: start, lt: end }, resolution: "expense" },
    select: { linkedExpenseId: true, description: true, bankAccountId: true },
  });
  if (!linked.length) return fixed;
  const expected = new Map(linked.flatMap(b => {
    const terms = byKey.get(`recurring:${normalizePayee(b.description ?? "")}`);
    const assignment = terms && funding.get(`recurring:${terms.id}`);
    if (b.linkedExpenseId === null || !terms || !assignment || assignment.bankAccountId !== b.bankAccountId) return [];
    return [[b.linkedExpenseId, { terms, confirmedAt: assignment.confirmedAt }] as const];
  }));
  if (!expected.size) return fixed;
  const singleLinks = new Set<number>();
  const duplicateLinks = new Set<number>();
  for (const row of linked) {
    if (row.linkedExpenseId === null) continue;
    if (singleLinks.has(row.linkedExpenseId)) duplicateLinks.add(row.linkedExpenseId);
    singleLinks.add(row.linkedExpenseId);
  }
  const expenses = await prisma.expense.findMany({
    where: { ...countedExpenseInRange(userId, start, end), id: { in: [...expected.keys()].filter(id => !duplicateLinks.has(id)) } },
    select: { id: true, categoryId: true, amount: true, expenseDate: true },
  });
  for (const expense of expenses) {
    const match = expected.get(expense.id);
    const terms = match?.terms;
    const amount = Math.round(decimalToNumber(expense.amount) * 100);
    // Verification must already apply when the actual expense is posted, with matching amount and category.
    if (!match || !terms?.verifiedAt || iso(terms.verifiedAt) > iso(expense.expenseDate)
        || iso(match.confirmedAt) > iso(expense.expenseDate) || expense.categoryId === null
        || terms.categoryId !== expense.categoryId || amount <= 0 || Math.round(decimalToNumber(terms.amount) * 100) !== amount) continue;
    fixed.set(expense.categoryId, (fixed.get(expense.categoryId) ?? 0) + amount);
  }
  return new Map([...fixed].map(([category, cents]) => [category, cents / 100]));
}

export async function monthlyOverview(userId: number, year: number, month: number, options?: { budgets?: boolean; today?: string }) {
  const today = options?.today ?? businessDate();
  const prev = new Date(Date.UTC(year, month - 2, 1));
  const monthKey = toMonthKey(year, month);
  const previousKey = toMonthKey(prev.getUTCFullYear(), prev.getUTCMonth() + 1);
  const range = accountingRange(year, month, today);
  const previousRange = accountingRange(prev.getUTCFullYear(), prev.getUTCMonth() + 1, today);
  const inventory = await coverageInventory(userId);
  const [current, previous, spent, categories, budgets, fixed] = await Promise.all([
    observedMonth(userId, monthKey, range, today, inventory),
    observedMonth(userId, previousKey, previousRange, today, inventory),
    spendInRange(userId, range),
    dashboardRepository.categories(userId),
    options?.budgets ? dashboardRepository.budgets(userId, year, month) : Promise.resolve([]),
    options?.budgets ? fixedBudgetSpending(userId, range) : Promise.resolve(new Map<number, number>()),
  ]);
  const financial = { ...buildMonthlyFinancial(current.observation, previous.observation), bankCoverage: current.bankCoverage };
  const budgetOverview = options?.budgets ? buildBudgetOverview(
    financial, budgets.map(b => ({ ...b, amount: decimalToNumber(b.amount) })),
    spent, new Map(categories.map(c => [c.id, c.name])), fixed,
  ) : null;
  return { financial, budgetOverview, budgets, range, spent, categories, current: current.totals, previous: previous.totals, bankCoverage: current.bankCoverage };
}
