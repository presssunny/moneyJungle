import crypto from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { monthTotals } from "../dashboard/dashboard.service";
import { budgetSuggestion } from "./budgetSuggestion.service";

// Synthetic only. Test 1 of the smart budget (B1): the history is the source of truth itself — card bills the credit
// tab itemizes, transfers, principal, card financing/loan rows and unconfirmed imports never enter it, an interest
// refund keeps its sign, and a pending bank row stays out of every figure (and makes the month provisional).
let userId: number, food: number, fin: number, lump: number;
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__smart_budget", email: `${crypto.randomUUID()}@example.test` } })).id;
  const cat = async (name: string) => (await prisma.category.create({ data: { userId, name, type: "expense" } })).id;
  food = await cat("מזון"); fin = await cat("ריבית ועמלות בנק"); lump = await cat("חיובי אשראי ללא פירוט");
  const acct = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש" } })).id;
  await prisma.bankStatementImport.create({ data: { userId, bankAccountId: acct, fileName: "s.xlsx", fileHash: crypto.randomUUID().replace(/-/g, ""), coverageFrom: D("2026-09-01"), coverageTo: D("2026-11-30") } });
  const spend = async (categoryId: number, amount: number, bank: { amount: number; type: string; lineKind: string; resolution: string }) => {
    const e = await prisma.expense.create({ data: { userId, categoryId, amount, expenseDate: D("2026-11-10"), source: "bank_import" } });
    await prisma.bankTransaction.create({ data: { userId, bankAccountId: acct, transactionDate: D("2026-11-10"), amount: bank.amount, type: bank.type, lineKind: bank.lineKind, reconcileStatus: "done", resolution: bank.resolution, linkedExpenseId: e.id } });
  };
  await spend(food, 300, { amount: 300, type: "withdrawal", lineKind: "standard", resolution: "expense" });
  await spend(fin, 40, { amount: 40, type: "withdrawal", lineKind: "overdraft_interest", resolution: "financing_charge" });
  await spend(fin, -40, { amount: 40, type: "deposit", lineKind: "interest_credit", resolution: "financing_credit" });
  await spend(lump, 500, { amount: 500, type: "withdrawal", lineKind: "credit_card_payment", resolution: "credit_card_unitemized" });
  const bankOnly = (amount: number, lineKind: string, reconcileStatus: string, resolution: string) =>
    prisma.bankTransaction.create({ data: { userId, bankAccountId: acct, transactionDate: D("2026-11-12"), amount, type: "withdrawal", lineKind, reconcileStatus, resolution } });
  await bankOnly(900, "credit_card_payment", "excluded", "credit_card_settled");
  await bankOnly(1200, "standard", "done", "internal_transfer");
  await bankOnly(700, "loan_principal", "done", "debt_reduction");
  await bankOnly(4500, "standard", "pending", "outgoing_review");

  const card = (await prisma.creditCard.create({ data: { userId, name: "בדיקה", issuer: "ויזה", lastFour: "7777" } })).id;
  const imp = async (status: "confirmed" | "pending") => (await prisma.creditImport.create({ data: { userId, fileName: `${status}.xlsx`, importMonth: 11, importYear: 2026, status } })).id;
  const ok = await imp("confirmed"), draft = await imp("pending");
  const tx = (creditImportId: number, amount: number, transactionType: string) =>
    prisma.creditTransaction.create({ data: { userId, cardId: card, creditImportId, categoryId: food, transactionDate: D("2026-11-05"), billingDate: D("2026-11-05"), businessName: "חנות", amount, transactionType } });
  await tx(ok, 200, "regular");
  await tx(ok, 50, "standing_order");
  await tx(ok, 1000, "financing");
  await tx(ok, 300, "loan_repayment");
  await tx(draft, 777, "regular");
});
afterAll(async () => { await prisma.user.deleteMany({ where: { id: userId } }); await prisma.$disconnect(); });

it("1: history equals the source of truth — no double count, signs kept, pending and unconfirmed rows stay out", async () => {
  const s = await budgetSuggestion(userId, { basis: 3, today: "2026-12-09" });
  expect(s.months.map((q) => q.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
  expect(s.months.every((q) => !q.evidence.ssotMismatch)).toBe(true);
  const nov = s.months[2]!;
  expect(nov.state).toBe("provisional");
  expect(nov.reasons).toEqual(expect.arrayContaining(["pending_outgoing", "unitemized_card", "card_partial"]));
  expect(nov.evidence.pendingOutgoing).toEqual({ count: 1, sum: 4500 });
  // Months with statements but no card file are provisional ("card_untracked"), with real zeros — not unknown.
  expect(s.months[0]).toMatchObject({ state: "provisional", reasons: ["card_untracked"] });

  const line = (group: string, categoryId: number) => s.lines.find((l) => l.group === group && l.categoryId === categoryId)!;
  expect(line("spending", food).series.map((p) => p.amount)).toEqual([0, 0, 550]);
  expect(line("spending", food).recurringSeries.at(-1)!.amount).toBe(50);
  expect(line("financing", fin).series.map((p) => p.amount)).toEqual([0, 0, 0]);
  expect(line("unitemized_card", lump)).toMatchObject({ budgetable: false });
  expect(line("unitemized_card", lump).series.at(-1)!.amount).toBe(500);

  // Every November figure adds up to the dashboard's own month total: 300 + 40 − 40 + 500 + 200 + 50.
  const novTotal = s.lines.reduce((sum, l) => sum + (l.series[2]!.amount ?? 0), 0);
  expect(novTotal).toBe(1050);
  expect((await monthTotals(userId, 2026, 11)).expenseTotal).toBe(1050);
});
