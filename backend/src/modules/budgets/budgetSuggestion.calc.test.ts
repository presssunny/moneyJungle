import { describe, expect, it } from "vitest";
import { assessMonth, buildSuggestion, recommend, type MonthEvidence, type SpendRow, type SuggestionInput } from "./budgetSuggestion.calc";

// Synthetic only. Tests 2–5 of the smart budget (B1): month quality, the approved formula, groups, recompute.
const full = (month: string, over: Partial<MonthEvidence> = {}): MonthEvidence => ({
  month,
  accounts: [{ accountId: 1, coverage: { state: "complete", from: `${month}-01`, to: `${month}-28` } }],
  cards: [{ cardId: 1, state: "itemized" }],
  pendingOutgoing: { count: 0, sum: 0 },
  pendingIncome: { count: 0, sum: 0 },
  unitemizedCard: { count: 0, sum: 0 },
  ssotMismatch: false,
  ...over,
});
const M = ["2026-09", "2026-10", "2026-11"];
let id = 0;
const row = (month: string, amount: number, over: Partial<SpendRow> = {}): SpendRow => ({
  month, categoryId: 1, amount, group: "spending", recurring: null, ref: { kind: "credit", id: ++id }, ...over,
});
const input = (over: Partial<SuggestionInput> = {}): SuggestionInput => ({
  months: M, evidence: M.map((m) => full(m)), rows: [], excluded: [], existingBudgets: [], commitments: [],
  unverifiedRecurring: [], income: [], savingsGoalsMonthly: null, ...over,
});

describe("smart budget calculation", () => {
  it("2: a month is complete only with complete evidence; any gap is provisional; no evidence is unknown, never 0", () => {
    expect(assessMonth(full("2026-11")).state).toBe("complete");
    // One pending row of 1 ₪ is enough — completeness is never a share of the month.
    const tiny = assessMonth(full("2026-11", { pendingOutgoing: { count: 1, sum: 1 } }));
    expect(tiny).toMatchObject({ state: "provisional", reasons: ["pending_outgoing"] });
    const gaps = assessMonth(full("2026-11", {
      accounts: [{ accountId: 1, coverage: { state: "complete", from: "2026-11-01", to: "2026-11-30" } }, { accountId: 2, coverage: { state: "unknown" } }],
      cards: [{ cardId: 1, state: "partial" }, { cardId: 2, state: "untracked" }],
      unitemizedCard: { count: 1, sum: 500 },
    }));
    expect(gaps.reasons).toEqual(["account_untracked", "card_partial", "card_untracked", "unitemized_card"]);
    expect(assessMonth(full("2026-11", { accounts: [{ accountId: 1, coverage: { state: "unknown" } }] })).state).toBe("unknown");

    // An unknown month is left out of the series as null — the average is over the two months that exist.
    const s = buildSuggestion(input({
      evidence: [full("2026-09", { accounts: [{ accountId: 1, coverage: { state: "unknown" } }] }), full("2026-10"), full("2026-11", { pendingOutgoing: { count: 2, sum: 4500 } })],
      rows: [row("2026-09", 999), row("2026-10", 100), row("2026-11", 300)],
    }));
    const line = s.lines.find((l) => l.categoryId === 1)!;
    expect(line.series.map((p) => p.amount)).toEqual([null, 100, 300]);
    expect(line.recommendation).toMatchObject({ monthsUsed: 2, average: 200, provisional: true });
    expect(s).toMatchObject({ provisional: true, completeMonths: 1 });
  });

  it("3: 0.5 × average + 0.5 × later half, held within the months, clamped at 0, rounded up to 10; history keeps its sign", () => {
    const of = (xs: number[]) => recommend(xs.map((amount) => ({ amount, provisional: false })));
    expect(of([5072, 4571, 3363, 2822, 3799, 3057])).toMatchObject({ amount: 3510, average: 3780.67, recentAverage: 3226, trendPct: -25.59, trend: "down", monthsUsed: 6 });
    expect(of([2300, 8900, 9700, 10200, 6800, 6708])).toMatchObject({ amount: 7670, trendPct: 13.44, trend: "up" });
    expect(of([100, 104, 98])).toMatchObject({ trend: "stable" });
    expect(of([3500, 3500])).toMatchObject({ amount: 3500 });
    // Signed: a refund month stays negative in the average; only the recommendation is clamped.
    expect(of([-50, 100, 200])).toMatchObject({ average: 83.33, amount: 150 });
    expect(of([-300, -100])).toMatchObject({ amount: 0, average: -200 });
    const s = buildSuggestion(input({ rows: [row("2026-09", -50), row("2026-10", 100), row("2026-11", 200)] }));
    expect(s.lines[0]!.series.map((p) => p.amount)).toEqual([-50, 100, 200]);
    expect(recommend([])).toMatchObject({ amount: null, trend: "unknown" });
  });

  it("4: groups stay apart; recurrence is per row, never a whole category; unverified recurring is not assumed", () => {
    const rows = M.flatMap((m) => [
      row(m, 100),
      row(m, 50, { recurring: "card_standing_order" }),
      row(m, 40, { categoryId: 7, group: "financing" }),
      row(m, -40, { categoryId: 7, group: "financing" }),
      row(m, 30, { categoryId: 7, group: "loan_interest" }),
      row(m, 500, { categoryId: 8, group: "unitemized_card" }),
      row(m, 70, { categoryId: null, group: "uncategorized" }),
      row(m, 200, { categoryId: 9, group: "savings" }),
    ]);
    const s = buildSuggestion(input({
      rows,
      commitments: [{ kind: "loan", refId: 1, categoryId: null, monthlyAmount: 2058.9, matchedRows: 0 }],
      unverifiedRecurring: [{ refId: 5, monthlyAmount: 4500 }],
    }));
    const line = (group: string, categoryId: number | null) => s.lines.find((l) => l.group === group && l.categoryId === categoryId)!;
    // Category 1: 100 discretionary + 50 standing order; the latest recurring amount is added once, not averaged in twice.
    expect(line("spending", 1)).toMatchObject({ recurringLatest: 50, budgetable: true, recommendation: { amount: 150, average: 150 } });
    expect(line("spending", 1).recurringSeries.map((p) => p.amount)).toEqual([50, 50, 50]);
    expect(line("financing", 7)).toMatchObject({ budgetable: true, recommendation: { amount: 0, average: 0 } });
    expect(line("loan_interest", 7).budgetable).toBe(false);
    expect(line("unitemized_card", 8).budgetable).toBe(false);
    expect(line("uncategorized", null).budgetable).toBe(false);
    expect(line("savings", 9).budgetable).toBe(true);
    // Totals: spending holds only spending lines; loans come from the loan, not from history; 4,500 unverified stays out.
    expect(s.totals).toMatchObject({ spending: 150, financing: 0, loanCommitments: 2058.9 });
    expect(s.unverifiedRecurring).toEqual([{ refId: 5, monthlyAmount: 4500 }]);
  });

  it("5: recomputing after a pending row is classified changes the advice, never the approved budget or the inputs", () => {
    const base = input({
      evidence: M.map((m) => full(m, m === "2026-11" ? { pendingOutgoing: { count: 1, sum: 600 } } : {})),
      rows: M.map((m) => row(m, 300)),
      existingBudgets: [{ categoryId: 1, amount: 999, source: "manual" }],
      income: M.map((m) => ({ month: m, amount: 10000 })),
    });
    const frozen = JSON.stringify(base);
    const before = buildSuggestion(base);
    expect(JSON.stringify(base)).toBe(frozen);
    expect(before.months.at(-1)!.state).toBe("provisional");
    expect(before.lines[0]).toMatchObject({ existingBudget: { amount: 999, source: "manual" }, recommendation: { amount: 300, provisional: true } });

    // She classifies the pending 600 ₪ as spending in category 1: it arrives as a real row and the month is complete.
    const classified = { ...base, evidence: M.map((m) => full(m)), rows: [...base.rows, row("2026-11", 600, { ref: { kind: "expense", id: 9001 } })] };
    const after = buildSuggestion(classified);
    expect(after.months.every((q) => q.state === "complete")).toBe(true);
    // 300, 300, 900: 0.5 × 500 + 0.5 × 900 = 700.
    expect(after.lines[0]).toMatchObject({ existingBudget: { amount: 999, source: "manual" }, recommendation: { amount: 700, average: 500, provisional: false } });
    expect(after.totals.expectedIncome).toMatchObject({ amount: 10000, provisional: false });
    // An exclusion she marks drops only that row from the advice.
    expect(buildSuggestion({ ...classified, excluded: [{ kind: "expense", id: 9001 }] }).lines[0]!.recommendation.amount).toBe(300);
  });
});
