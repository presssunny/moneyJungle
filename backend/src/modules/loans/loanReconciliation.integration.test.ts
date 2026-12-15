import crypto from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { loanReconciliation } from "./loanReconciliation.service";

// Synthetic only. An installment is paid when a bank payment she confirmed covers it — never because its date passed,
// never by amount alone; one bank payment pays one installment; nothing here moves money or changes a loan record.
let userId: number, otherId: number, accountId: number, loanId: number;
const entries: number[] = [];
const bankRow = (day: string, amount: number, lineKind: string, resolution: string, loanRef: string | null, uid = userId, acct = accountId) =>
  prisma.bankTransaction.create({ data: { userId: uid, bankAccountId: acct, transactionDate: new Date(day), amount, type: "withdrawal", description: `הלוואה ${loanRef ?? ""}`, lineKind, resolution, reconcileStatus: "done", loanRef } });

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__loan_recon", email: `${crypto.randomUUID()}@example.test` } })).id;
  otherId = (await prisma.user.create({ data: { name: "__loan_recon_other", email: `${crypto.randomUUID()}@example.test` } })).id;
  accountId = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק בדיקה", accountName: "עו\"ש" } })).id;
  const loan = await prisma.loan.create({ data: { userId, loanName: "הלוואת בדיקה", loanType: "bank", loanNumber: "108", originalAmount: 3000, currentBalance: 2500, monthlyPayment: 1000, startDate: new Date("2026-08-01"), scheduleSource: "bank_file" } });
  loanId = loan.id;
  // Variable installments: 1,050 / 1,230 / 1,110 (principal + interest), balances from the bank's own file.
  for (const [n, day, p, i, bal] of [[1, "2026-09-10", 1000, 50, 2000], [2, "2026-10-10", 1200, 30, 800], [3, "2026-12-10", 800, 310, 0]] as const) {
    entries.push((await prisma.loanScheduleEntry.create({ data: { loanId, paymentNumber: n, paymentDate: new Date(day), principal: p, interest: i, total: p + i, balanceAfter: bal } })).id);
  }
});
afterAll(async () => { await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });await prisma.$disconnect(); });

it("pays an installment only through a confirmed, evidenced bank payment, once, and never by date or amount alone", async () => {
  const p1 = await bankRow("2026-09-11", 1000, "loan_principal", "debt_reduction", "108");   // evidenced: loan no. + date + principal
  const i1 = await bankRow("2026-09-11", 50, "loan_interest", "financing_charge", "108");    //            + interest
  const lookalike = await bankRow("2026-10-10", 1230, "standard", "expense", null);         // same amount, no loan evidence
  const part = await bankRow("2026-10-12", 600, "loan_mixed", "loan_repayment_unsplit", "108");
  const fee = await bankRow("2026-10-12", 148, "loan_fee", "financing_charge", "108");
  const otherAcct = await prisma.bankAccount.create({ data: { userId: otherId, bankName: "בנק", accountName: "אחר" } });
  const foreign = await bankRow("2026-09-11", 1050, "loan_mixed", "loan_repayment_unsplit", "108", otherId, otherAcct.id);
  const flowBefore = Number((await prisma.bankTransaction.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount);
  const expensesBefore = await prisma.expense.count({ where: { userId } });

  const view = await loanReconciliation.overview(userId, { asOf: "2026-11-15" });
  const loan = view.loans.find((l) => l.loanId === loanId)!;
  // Past due but unproven is not paid; the future one is the next scheduled repayment, at its own (variable) amount.
  expect(loan.installments.map((x) => x.status)).toEqual(["overdue_unverified", "overdue_unverified", "scheduled"]);
  expect(loan.nextScheduled).toMatchObject({ entryId: entries[2], total: 1110 });
  expect(loan.installments[0]!.proposal).toMatchObject({ bankTransactionIds: [p1.id, i1.id], evidence: "loan_ref_date_amount" });
  expect(loan.installments[1]!.proposal).toBeNull(); // the 1,230 look-alike has no loan evidence
  expect(loan.fees.map((f) => f.id)).toEqual([fee.id]);
  expect(loan.reportedBalance).toBe(2500);
  expect(loan.verifiedOutstanding).toBe(3000); // nothing verified yet
  expect(view.unmatchedBank.map((r) => r.id)).toEqual(expect.arrayContaining([p1.id, i1.id, part.id]));
  expect(view.unmatchedBank.some((r) => r.id === foreign.id || r.id === lookalike.id)).toBe(false);

  await expect(loanReconciliation.match(userId, { entryId: entries[0], bankTransactionIds: [p1.id, i1.id] })).rejects.toThrow(); // no confirm
  await expect(loanReconciliation.match(otherId, { entryId: entries[0], bankTransactionIds: [foreign.id], confirm: true })).rejects.toThrow(); // not her loan
  await expect(loanReconciliation.match(userId, { entryId: entries[0], bankTransactionIds: [foreign.id], confirm: true })).rejects.toThrow(); // not her row
  await loanReconciliation.match(userId, { entryId: entries[0]!, bankTransactionIds: [p1.id, i1.id], confirm: true });
  await expect(loanReconciliation.match(userId, { entryId: entries[1]!, bankTransactionIds: [p1.id], confirm: true })).rejects.toThrow(); // used once only
  await loanReconciliation.match(userId, { entryId: entries[1]!, bankTransactionIds: [part.id], confirm: true }); // partial, not invented

  const after = (await loanReconciliation.overview(userId, { asOf: "2026-11-15" })).loans.find((l) => l.loanId === loanId)!;
  expect(after.installments.map((x) => x.status)).toEqual(["paid_verified", "partially_paid", "scheduled"]);
  expect(after.verifiedOutstanding).toBe(2000); // only the fully verified installment's principal; no split of the partial one
  expect(after.installments[0]!.matched).toMatchObject({ principal: 1000, interest: 50, amount: 1050 });

  await loanReconciliation.unmatch(userId, { entryIds: [entries[0]!], confirm: true });
  const reverted = (await loanReconciliation.overview(userId, { asOf: "2026-11-15" })).loans.find((l) => l.loanId === loanId)!;
  expect(reverted.installments[0]!.status).toBe("overdue_unverified");
  const decision = await prisma.commitmentDecision.findFirstOrThrow({ where: { userId, eventKey: `loan-match:${entries[0]}` } });
  expect((decision.history as unknown[]).length).toBe(2);

  // Nothing financial moved: bank flow, expenses, schedule and the loan record are as they were.
  expect(Number((await prisma.bankTransaction.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount)).toBe(flowBefore);
  expect(await prisma.expense.count({ where: { userId } })).toBe(expensesBefore);
  expect(Number((await prisma.loan.findUniqueOrThrow({ where: { id: loanId } })).currentBalance)).toBe(2500);
  expect(await prisma.loanScheduleEntry.count({ where: { loanId } })).toBe(3);
  expect(await prisma.commitmentDecision.count({ where: { userId: otherId } })).toBe(0);
});
