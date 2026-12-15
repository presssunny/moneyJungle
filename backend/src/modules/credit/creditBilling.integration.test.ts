import crypto from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { creditBilling } from "./creditBilling.service";

// Synthetic only. Unknown stays unknown; terms and statements are what a source (or she) says; a bank repayment is
// allocated to statements only on her confirmation, never beyond what was paid or what the statement asks.
let userId: number, otherId: number, cardId: number, otherCard: number, accountId: number, otherAccount: number;
const repay = (amount: number, day: string, lineKind = "credit_card_payment", uid = userId, acct = accountId) =>
  prisma.bankTransaction.create({ data: { userId: uid, bankAccountId: acct, transactionDate: new Date(day), amount, type: "withdrawal", description: "כרטיסי אשראי 1111", lineKind, resolution: lineKind === "standard" ? "expense" : "credit_card_settled", reconcileStatus: "done" } });

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__credit_billing", email: `${crypto.randomUUID()}@example.test` } })).id;
  otherId = (await prisma.user.create({ data: { name: "__credit_billing_other", email: `${crypto.randomUUID()}@example.test` } })).id;
  cardId = (await prisma.creditCard.create({ data: { userId, name: "ויזה בדיקה", issuer: "ויזה", lastFour: "1111" } })).id;
  otherCard = (await prisma.creditCard.create({ data: { userId: otherId, name: "אחר", issuer: "ויזה", lastFour: "2222" } })).id;
  accountId = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש" } })).id;
  otherAccount = (await prisma.bankAccount.create({ data: { userId: otherId, bankName: "בנק", accountName: "אחר" } })).id;
  const imp = await prisma.creditImport.create({ data: { userId, fileName: "t.xlsx", importMonth: 10, importYear: 2026 } });
  await prisma.creditTransaction.create({ data: { userId, cardId, creditImportId: imp.id, transactionDate: new Date("2026-10-20"), billingDate: new Date("2026-10-20"), chargeDate: new Date("2026-11-02"), businessName: "ריבית", amount: 45, transactionType: "financing" } });
});
afterAll(async () => { await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });await prisma.$disconnect(); });

it("keeps unknown as unknown, and allocates repayments only on confirmation, never beyond the payment or the statement", async () => {
  const r1 = await repay(3000, "2026-11-02"), r2 = await repay(2000, "2026-12-02"), r3 = await repay(8000, "2026-12-03"), r4 = await repay(1000, "2026-12-04");
  const plain = await repay(500, "2026-11-05", "standard");
  const foreign = await repay(700, "2026-11-02", "credit_card_payment", otherId, otherAccount);
  const flowBefore = Number((await prisma.bankTransaction.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount);
  const expensesBefore = await prisma.expense.count({ where: { userId } });
  const creditBefore = await prisma.creditTransaction.count({ where: { userId } });

  const blank = (await creditBilling.overview(userId, { asOf: "2026-11-15" })).cards.find((c) => c.cardId === cardId)!;
  expect(blank).toMatchObject({ billingModel: "unknown", terms: null, outstanding: null, availableCredit: null, nextScheduledDebit: null });
  expect(blank.financing.total).toBe(45);

  await expect(creditBilling.setTerms(userId, { cardId, effectiveFrom: "2026-01-01", billingModel: "fixed_repayment", fixedRepayment: 3000, creditLimit: 20000, source: "user" })).rejects.toThrow(); // no confirm
  await expect(creditBilling.setTerms(userId, { cardId: otherCard, effectiveFrom: "2026-01-01", billingModel: "full_monthly", source: "user", confirm: true })).rejects.toThrow(); // not her card
  await expect(creditBilling.setTerms(userId, { cardId, effectiveFrom: "2026-05-01", effectiveTo: "2026-04-01", billingModel: "unknown", source: "user", confirm: true })).rejects.toThrow(); // reversed range
  await creditBilling.setTerms(userId, { cardId, effectiveFrom: "2026-01-01", billingModel: "fixed_repayment", fixedRepayment: 3000, creditLimit: 20000, source: "user", confirm: true });
  await expect(creditBilling.setTerms(userId, { cardId, effectiveFrom: "2026-06-01", billingModel: "revolving", source: "user", confirm: true })).rejects.toThrow(); // overlaps the open range

  const s1 = await creditBilling.addStatement(userId, { cardId, closingDate: "2026-10-25", dueDate: "2026-11-02", statementBalance: 12000, minimumDue: 500, source: "statement", verifiedAt: "2026-10-26", confirm: true });
  const s2 = await creditBilling.addStatement(userId, { cardId, closingDate: "2026-11-25", dueDate: "2026-12-02", statementBalance: 9000, source: "statement", confirm: true });
  let card = (await creditBilling.overview(userId, { asOf: "2026-11-15" })).cards.find((c) => c.cardId === cardId)!;
  expect(card.billingModel).toBe("fixed_repayment");
  expect(card.outstanding).toMatchObject({ amount: 9000, asOf: "2026-11-25", certainty: "verified" }); // as printed, never summed from rows
  // M7.5: no card row after the closing date — spending since is unknown, so available credit is not estimated.
  expect(card.availableCredit).toBeNull();
  const st1 = card.statements.find((s) => s.id === s1.id)!;
  expect(st1).toMatchObject({ minimumDue: 500, scheduled: { amount: 3000, certainty: "estimated" }, actual: 0 }); // minimum is not the debit
  expect(card.nextScheduledDebit).toMatchObject({ statementId: s2.id, amount: 3000, dueDate: "2026-12-02" });

  await expect(creditBilling.allocate(userId, { statementId: s1.id, bankTransactionId: r1.id, amount: 3000 })).rejects.toThrow(); // no confirm
  await expect(creditBilling.allocate(userId, { statementId: s1.id, bankTransactionId: plain.id, amount: 500, confirm: true })).rejects.toThrow(); // not a card repayment
  await expect(creditBilling.allocate(userId, { statementId: s1.id, bankTransactionId: foreign.id, amount: 700, confirm: true })).rejects.toThrow(); // not her row
  await creditBilling.allocate(userId, { statementId: s1.id, bankTransactionId: r1.id, amount: 3000, confirm: true });
  await expect(creditBilling.allocate(userId, { statementId: s1.id, bankTransactionId: r1.id, amount: 1, confirm: true })).rejects.toThrow(); // same pair twice
  await expect(creditBilling.allocate(userId, { statementId: s2.id, bankTransactionId: r1.id, amount: 1, confirm: true })).rejects.toThrow(); // beyond the bank payment
  await creditBilling.allocate(userId, { statementId: s2.id, bankTransactionId: r2.id, amount: 2000, confirm: true });
  await expect(creditBilling.allocate(userId, { statementId: s2.id, bankTransactionId: r3.id, amount: 8000, confirm: true })).rejects.toThrow(); // beyond the statement (2,000 + 8,000 > 9,000)
  // Concurrent requests for the same 1,000 payment: exactly one wins.
  const race = await Promise.allSettled([
    creditBilling.allocate(userId, { statementId: s1.id, bankTransactionId: r4.id, amount: 1000, confirm: true }),
    creditBilling.allocate(userId, { statementId: s2.id, bankTransactionId: r4.id, amount: 1000, confirm: true }),
  ]);
  expect(race.filter((r) => r.status === "fulfilled").length).toBe(1);

  card = (await creditBilling.overview(userId, { asOf: "2026-11-15" })).cards.find((c) => c.cardId === cardId)!;
  expect(card.statements.find((s) => s.id === s1.id)!.status).toBe("paid_as_scheduled");
  const view = await creditBilling.overview(userId, { asOf: "2026-11-15" });
  expect(view.unmatchedRepayments.map((r) => r.id)).toContain(r3.id);
  expect(view.unmatchedRepayments.some((r) => r.id === r1.id || r.id === plain.id || r.id === foreign.id)).toBe(false);

  const alloc = await prisma.creditStatementPayment.findFirstOrThrow({ where: { statementId: s1.id, bankTransactionId: r1.id } });
  await expect(creditBilling.release(userId, { paymentId: alloc.id })).rejects.toThrow(); // no confirm
  await expect(creditBilling.release(otherId, { paymentId: alloc.id, confirm: true })).rejects.toThrow(); // not hers
  await creditBilling.release(userId, { paymentId: alloc.id, confirm: true });
  await creditBilling.allocate(userId, { statementId: s1.id, bankTransactionId: r1.id, amount: 3000, confirm: true }); // reactivates the same row
  const again = await prisma.creditStatementPayment.findUniqueOrThrow({ where: { id: alloc.id } });
  expect(again.active).toBe(true);
  expect((again.history as unknown[]).length).toBe(3);

  // Nothing financial moved; the other user saw nothing.
  expect(Number((await prisma.bankTransaction.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount)).toBe(flowBefore);
  expect(await prisma.expense.count({ where: { userId } })).toBe(expensesBefore);
  expect(await prisma.creditTransaction.count({ where: { userId } })).toBe(creditBefore);
  expect((await creditBilling.overview(otherId, {})).cards.every((c) => c.cardId === otherCard && c.statements.length === 0)).toBe(true);
});
