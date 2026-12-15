import crypto from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { reconciliationService } from "./reconciliation.service";
import { outgoingClassification } from "./outgoingClassification.service";

// Synthetic only. Money out is spending when its words show a purchase or she says so; cash and transfers wait for her,
// and a manual cash expense lowers a withdrawal only through an association she confirmed.
let userId: number, otherId: number, accountId: number, cashCat: number;
const out = (uid: number, acct: number, day: string, amount: number, description: string, extra: object = {}) =>
  prisma.bankTransaction.create({ data: { userId: uid, bankAccountId: acct, transactionDate: new Date(day), amount, type: "withdrawal", description, ...extra } });
const row = (id: number) => prisma.bankTransaction.findUniqueOrThrow({ where: { id } });
const spend = async () => Number((await prisma.expense.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount ?? 0);

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__outgoing_class", email: `${crypto.randomUUID()}@example.test` } })).id;
  otherId = (await prisma.user.create({ data: { name: "__outgoing_other", email: `${crypto.randomUUID()}@example.test` } })).id;
  accountId = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק בדיקה", accountName: "עו\"ש" } })).id;
  cashCat = (await prisma.category.create({ data: { userId, name: "מזומן שלי" } })).id;
});
afterAll(async () => { await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });await prisma.$disconnect(); });

it("keeps old meanings, holds cash and transfers for her, and reconciles cash only through confirmed associations", async () => {
  // A legacy ATM row already counted as spending, with her category.
  const legacyExpense = await prisma.expense.create({ data: { userId, amount: 500, businessName: "כספומט", expenseDate: new Date("2026-11-02"), categoryId: cashCat, source: "bank_import" } });
  const atm = await out(userId, accountId, "2026-11-02", 500, "משיכת מזומן כספומט", { resolution: "expense", reconcileStatus: "done", linkedExpenseId: legacyExpense.id });
  const transfer = await out(userId, accountId, "2026-11-03", 1000, "העברה לדני");
  const shop = await out(userId, accountId, "2026-11-04", 200, "שופרסל דיל");
  const debit = await out(userId, accountId, "2026-11-05", 300, "הוראת קבע חברת חשמל");
  const card = await out(userId, accountId, "2026-11-10", 900, "כרטיסי אשראי לי - 1234", { lineKind: "credit_card_payment" });
  const otherAcct = await prisma.bankAccount.create({ data: { userId: otherId, bankName: "בנק", accountName: "אחר" } });
  const foreign = await out(otherId, otherAcct.id, "2026-11-03", 70, "העברה");
  const flowBefore = Number((await prisma.bankTransaction.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount);

  await reconciliationService.resolveAll(userId);
  expect((await row(transfer.id)).resolution).toBe("outgoing_review"); // unclear transfer: never silently spending
  expect((await row(transfer.id)).linkedExpenseId).toBeNull();
  expect((await row(shop.id)).resolution).toBe("expense"); // merchant stays spending
  expect((await row(debit.id)).resolution).toBe("expense"); // standing order stays spending
  expect(await row(atm.id)).toMatchObject({ resolution: "expense", linkedExpenseId: legacyExpense.id }); // history kept

  const view = await outgoingClassification.overview(userId, { month: "2026-11" });
  expect(view.totals.pending).toEqual({ count: 1, amount: 1000 });
  expect(view.rows.find((r) => r.id === card.id)?.classifiable).toBe(false);
  expect(view.rows.some((r) => r.id === foreign.id)).toBe(false);

  await expect(outgoingClassification.classify(userId, { ids: [transfer.id], classification: "savings" })).rejects.toThrow();
  await expect(outgoingClassification.classify(userId, { ids: [card.id], classification: "expense", confirm: true })).rejects.toThrow();
  await expect(outgoingClassification.classify(userId, { ids: [foreign.id], classification: "expense", confirm: true })).rejects.toThrow();

  await outgoingClassification.classify(userId, { ids: [atm.id], classification: "cash_withdrawal", confirm: true });
  await outgoingClassification.classify(userId, { ids: [transfer.id], classification: "savings", confirm: true });
  expect(await row(atm.id)).toMatchObject({ resolution: "cash_withdrawal", linkedExpenseId: legacyExpense.id });
  expect((await prisma.expense.findUniqueOrThrow({ where: { id: legacyExpense.id } })).categoryId).toBe(cashCat); // category kept
  expect(await row(transfer.id)).toMatchObject({ resolution: "savings_deposit", linkedExpenseId: null });

  // Cash: a manual cash expense counts once — the withdrawal gives up exactly what she tied to it.
  const manual = await prisma.expense.create({ data: { userId, amount: 120, businessName: "שוק", expenseDate: new Date("2026-11-06"), source: "manual" } });
  expect(await spend()).toBe(500 + 200 + 300 + 900 + 120);
  await expect(outgoingClassification.allocateCash(userId, { withdrawalId: shop.id, expenseIds: [manual.id], confirm: true })).rejects.toThrow();
  await outgoingClassification.allocateCash(userId, { withdrawalId: atm.id, expenseIds: [manual.id], confirm: true });
  await reconciliationService.resolveAll(userId);
  await reconciliationService.resolveAll(userId);
  expect(Number((await prisma.expense.findUniqueOrThrow({ where: { id: legacyExpense.id } })).amount)).toBe(380);
  expect(await spend()).toBe(380 + 200 + 300 + 900 + 120);
  expect((await row(atm.id)).resolution).toBe("cash_withdrawal");
  expect((await row(transfer.id)).resolution).toBe("savings_deposit");
  await outgoingClassification.unallocateCash(userId, { expenseIds: [manual.id], confirm: true });
  expect(Number((await prisma.expense.findUniqueOrThrow({ where: { id: legacyExpense.id } })).amount)).toBe(500);

  await outgoingClassification.revert(userId, { ids: [transfer.id], confirm: true });
  expect((await row(transfer.id)).resolution).toBe("outgoing_review");
  const decision = await prisma.commitmentDecision.findFirstOrThrow({ where: { userId, eventKey: `withdrawal-class:${transfer.id}` } });
  expect((decision.history as unknown[]).length).toBe(2);

  // Bank cash flow untouched; one expense per bank row; the other user untouched.
  expect(Number((await prisma.bankTransaction.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount)).toBe(flowBefore);
  const links = (await prisma.bankTransaction.findMany({ where: { userId, linkedExpenseId: { not: null } } })).map((t) => t.linkedExpenseId);
  expect(new Set(links).size).toBe(links.length);
  expect(await row(foreign.id)).toMatchObject({ resolution: null });
});
