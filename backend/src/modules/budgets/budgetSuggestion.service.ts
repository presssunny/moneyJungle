import { prisma } from "../../config/database";
import { businessDate, monthRange } from "../../utils/date.utils";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { cardChargeReport, type CardChargeRow, type ChargeMatch } from "../bank/cardChargeReport.service";
import { monthCoverageFrom, type StatementRange } from "../bank/statementCoverage.service";
import { normalizePayee } from "../bank/statementCommitments.detector";
import { monthTotals, SAVINGS_CATEGORY, spentByCategory } from "../dashboard/dashboard.service";
import { countedExpenseInRange, spendingCreditInMonth } from "../dashboard/dashboard.repository";
import { loansRepository } from "../loans/loans.repository";
import {
  buildSuggestion,
  completedMonths,
  type CommitmentLine,
  type MonthEvidence,
  type MonthKey,
  type RecurringTag,
  type RowGroup,
  type SpendRow,
  type Suggestion,
} from "./budgetSuggestion.calc";

/**
 * Read-only loader for the smart budget. Every figure comes from an existing source of truth:
 * rows are fetched with the same filters as spentByCategory and must add up to it per month and
 * category; income is monthTotals; coverage is monthCoverageFrom. Nothing here writes, and no
 * pending row is ever given a meaning.
 */

const EDGE_SLACK_DAYS = 3;
const DAY_MS = 86_400_000;
const keyOf = (d: Date) => d.toISOString().slice(0, 7);
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const LOAN_LINES = new Set(["loan_interest", "loan_mixed"]);
const monthly = (amount: number, frequency: string) => (frequency === "yearly" ? amount / 12 : frequency === "weekly" ? (amount * 52) / 12 : amount);

export interface SuggestionRequest {
  basis: 3 | 6 | 12;
  excluded?: Array<{ kind: "expense" | "credit"; id: number }>;
  /** The target month's budgets, read by the caller (shown beside the advice, never changed here). */
  existingBudgets?: Array<{ categoryId: number; amount: number; source: "manual" | "generated" }>;
  today?: string;
}

/** A bank card charge counted as un-itemized spending that matches itemized card charges — a possible double count. */
export interface DuplicateWarning {
  month: MonthKey;
  bankTransactionId: number;
  amount: number;
  match: Exclude<ChargeMatch, "unmatched">;
  difference: number | null;
  /** Another bank row fits the same card cycle; neither is assigned it. */
  contested: boolean;
  creditTransactionIds: number[];
}

export async function budgetSuggestion(
  userId: number,
  req: SuggestionRequest
): Promise<Suggestion & { basis: number; targetMonth: MonthKey; warnings: DuplicateWarning[] }> {
  const today = req.today ?? businessDate();
  const months = completedMonths(today, req.basis);
  const first = months[0]!.split("-").map(Number);
  const last = months.at(-1)!.split("-").map(Number);
  const start = monthRange(first[0]!, first[1]!).start;
  const end = monthRange(last[0]!, last[1]!).end;
  const targetMonth = today.slice(0, 7);

  const [expenses, credit, savingsCategories, recurrings, loans, accounts, statements, pending, report, goals, cardRows] = await Promise.all([
    prisma.expense.findMany({ where: countedExpenseInRange(userId, start, end), select: { id: true, expenseDate: true, categoryId: true, amount: true, source: true } }),
    prisma.creditTransaction.findMany({ where: spendingCreditInMonth(userId, start, end), select: { id: true, billingDate: true, categoryId: true, amount: true, transactionType: true } }),
    prisma.category.findMany({ where: { name: SAVINGS_CATEGORY, OR: [{ userId }, { userId: null }] }, select: { id: true } }),
    prisma.recurringPayment.findMany({ where: { userId }, select: { id: true, amount: true, frequency: true, categoryId: true, detectedKey: true, verifiedAt: true, bankStatus: true } }),
    loansRepository.findActive(userId),
    prisma.bankAccount.findMany({ where: { userId }, select: { id: true } }),
    prisma.bankStatementImport.findMany({ where: { userId }, select: { bankAccountId: true, coverageFrom: true, coverageTo: true } }),
    prisma.bankTransaction.findMany({ where: { userId, reconcileStatus: "pending", transactionDate: { gte: start, lt: end } }, select: { transactionDate: true, amount: true, type: true } }),
    cardChargeReport(userId, { from: start, to: end }),
    prisma.savingsGoal.findMany({ where: { userId }, select: { monthlyTarget: true } }),
    // Card itemization span: confirmed rows of any type, all time — which months each card's files reach.
    prisma.creditTransaction.groupBy({ by: ["cardId"], where: { userId, creditImport: { status: "confirmed" } }, _min: { billingDate: true }, _max: { billingDate: true } }),
  ]);

  const linked = expenses.length
    ? await prisma.bankTransaction.findMany({
        where: { userId, linkedExpenseId: { in: expenses.map((e) => e.id) } },
        select: { linkedExpenseId: true, resolution: true, lineKind: true, description: true },
      })
    : [];
  const bankOf = new Map(linked.map((b) => [b.linkedExpenseId!, b]));
  const savings = new Set(savingsCategories.map((c) => c.id));
  // Only a payment the bank itself confirmed is a commitment; a detected-but-unverified one is shown, never assumed.
  const verified = recurrings.filter((r) => r.verifiedAt !== null && r.bankStatus !== "inactive");
  const verifiedKeys = new Set(verified.map((r) => r.detectedKey).filter((k): k is string => !!k));

  const rows: SpendRow[] = [];
  const matched = new Map<string, number>();
  for (const e of expenses) {
    const bank = bankOf.get(e.id);
    let group: RowGroup = "spending";
    if (bank?.resolution === "financing_charge" || bank?.resolution === "financing_credit") group = LOAN_LINES.has(bank.lineKind) ? "loan_interest" : "financing";
    else if (bank?.resolution === "credit_card_unitemized") group = "unitemized_card";
    else if (e.categoryId === null) group = "uncategorized";
    else if (savings.has(e.categoryId)) group = "savings";
    let recurring: RecurringTag | null = e.source === "recurring" ? "materialized_recurring" : null;
    const key = bank?.description ? `recurring:${normalizePayee(bank.description)}` : null;
    if (key && verifiedKeys.has(key)) {
      recurring = "verified_recurring";
      matched.set(key, (matched.get(key) ?? 0) + 1);
    }
    rows.push({ month: keyOf(e.expenseDate), categoryId: e.categoryId, amount: decimalToNumber(e.amount), group, recurring, ref: { kind: "expense", id: e.id } });
  }
  for (const c of credit) {
    const group: RowGroup = c.categoryId === null ? "uncategorized" : savings.has(c.categoryId) ? "savings" : "spending";
    rows.push({
      month: keyOf(c.billingDate),
      categoryId: c.categoryId,
      amount: decimalToNumber(c.amount),
      group,
      recurring: c.transactionType === "standing_order" ? "card_standing_order" : null,
      ref: { kind: "credit", id: c.id },
    });
  }

  const warnings: DuplicateWarning[] = report.rows
    .filter((r): r is CardChargeRow & { match: Exclude<ChargeMatch, "unmatched"> } => r.match !== "unmatched")
    .map((r) => ({
      month: r.month,
      bankTransactionId: r.bankTransactionId,
      amount: r.amount,
      match: r.match,
      difference: r.difference,
      contested: r.contested,
      creditTransactionIds: r.cycle?.creditTransactionIds ?? r.alternatives.flatMap((a) => a.creditTransactionIds),
    }));

  const ranges = statements.map((s): StatementRange => ({ accountId: s.bankAccountId, from: dayOf(s.coverageFrom), to: dayOf(s.coverageTo) }));
  const evidence: MonthEvidence[] = [];
  for (const m of months) {
    const [y, mo] = m.split("-").map(Number);
    // Source-of-truth check: the row breakdown must equal spentByCategory for every category.
    const ssot = await spentByCategory(userId, y!, mo!);
    const mine = new Map<number | null, number>();
    for (const r of rows.filter((x) => x.month === m)) mine.set(r.categoryId, (mine.get(r.categoryId) ?? 0) + r.amount);
    const cats = new Set([...ssot.keys(), ...mine.keys()]);
    const ssotMismatch = [...cats].some((c) => Math.abs(round2(ssot.get(c) ?? 0) - round2(mine.get(c) ?? 0)) > 0.005);

    const { start: ms, end: me } = monthRange(y!, mo!);
    const lastDay = new Date(me.getTime() - DAY_MS);
    const cards = cardRows.map((c) => {
      const from = c._min.billingDate!, to = c._max.billingDate!;
      if (to.getTime() < ms.getTime() || from.getTime() >= me.getTime()) return { cardId: c.cardId ?? 0, state: "untracked" as const };
      const cutStart = from.getTime() > ms.getTime() + EDGE_SLACK_DAYS * DAY_MS;
      const cutEnd = to.getTime() < lastDay.getTime() - EDGE_SLACK_DAYS * DAY_MS;
      return { cardId: c.cardId ?? 0, state: cutStart || cutEnd ? ("partial" as const) : ("itemized" as const) };
    });
    const inMonth = pending.filter((p) => keyOf(p.transactionDate) === m);
    const sum = (xs: typeof inMonth) => ({ count: xs.length, sum: round2(xs.reduce((s, p) => s + decimalToNumber(p.amount), 0)) });
    const lumps = rows.filter((r) => r.month === m && r.group === "unitemized_card");
    const dups = warnings.filter((w) => w.month === m);
    evidence.push({
      suspectedDuplicates: { count: dups.length, sum: round2(dups.reduce((s, w) => s + w.amount, 0)) },
      month: m,
      accounts: accounts.map((a) => ({ accountId: a.id, coverage: monthCoverageFrom(ranges.filter((r) => r.accountId === a.id), m, today) })),
      cards,
      pendingOutgoing: sum(inMonth.filter((p) => p.type !== "deposit")),
      pendingIncome: sum(inMonth.filter((p) => p.type === "deposit")),
      unitemizedCard: { count: lumps.length, sum: round2(lumps.reduce((s, r) => s + r.amount, 0)) },
      ssotMismatch,
    });
  }

  const income = await Promise.all(months.map(async (m) => {
    const [y, mo] = m.split("-").map(Number);
    return { month: m, amount: (await monthTotals(userId, y!, mo!)).incomeTotal };
  }));
  const commitments: CommitmentLine[] = [
    ...loans.map((l) => ({ kind: "loan" as const, refId: l.id, categoryId: null, monthlyAmount: round2(decimalToNumber(l.monthlyPayment)), matchedRows: 0 })),
    ...verified.map((r) => ({ kind: "verified_recurring" as const, refId: r.id, categoryId: r.categoryId, monthlyAmount: round2(monthly(decimalToNumber(r.amount), r.frequency)), matchedRows: r.detectedKey ? matched.get(r.detectedKey) ?? 0 : 0 })),
  ];
  const targets = goals.map((g) => g.monthlyTarget).filter((t): t is NonNullable<typeof t> => t !== null);
  const suggestion = buildSuggestion({
    months,
    evidence,
    rows,
    excluded: req.excluded ?? [],
    existingBudgets: req.existingBudgets ?? [],
    commitments,
    unverifiedRecurring: recurrings.filter((r) => !verified.includes(r)).map((r) => ({ refId: r.id, monthlyAmount: round2(monthly(decimalToNumber(r.amount), r.frequency)) })),
    income,
    savingsGoalsMonthly: targets.length ? round2(targets.reduce((s, t) => s + decimalToNumber(t), 0)) : null,
  });
  return { ...suggestion, basis: req.basis, targetMonth, warnings };
}
