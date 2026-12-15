import crypto from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { prisma } from "../../config/database";
import { creditBilling } from "../credit/creditBilling.service";
import { alertsService } from "./alerts.service";
import { notifications } from "./notifications.service";

// Synthetic only. Alerts read the money; they never move it. Unknown stays unknown, an unverified installment is not
// "unpaid", a failed source resolves nothing, and every finding has one row per user however many scans race.
let userId: number, otherId: number, accountId: number, reminderId: number, loanEntryDue: number, loanEntryPast: number;
let c1: number, c2: number, c3: number, c5: number, s2: number, unmatchedId: number;
const keys = async (uid = userId) => (await prisma.alert.findMany({ where: { userId: uid, evidenceKey: { not: null } } })).map((a) => a.evidenceKey!);
const byKey = (key: string) => prisma.alert.findFirstOrThrow({ where: { userId, evidenceKey: key } });
const view = async (asOf: string, key: string, extra: { includeHidden?: boolean } = {}) =>
  (await notifications.list(userId, { asOf, ...extra })).alerts.find((a) => a.evidenceKey === key);

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__notifications", email: `${crypto.randomUUID()}@example.test` } })).id;
  otherId = (await prisma.user.create({ data: { name: "__notifications_other", email: `${crypto.randomUUID()}@example.test` } })).id;
  accountId = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש" } })).id;
  c1 = (await prisma.creditCard.create({ data: { userId, name: "ויזה", issuer: "ויזה", lastFour: "1111" } })).id;
  c2 = (await prisma.creditCard.create({ data: { userId, name: "כאל א", issuer: "כאל", lastFour: "3333" } })).id;
  c3 = (await prisma.creditCard.create({ data: { userId, name: "כאל ב", issuer: "כאל", lastFour: "3333" } })).id;
  c5 = (await prisma.creditCard.create({ data: { userId, name: "קבוע", issuer: "ויזה", lastFour: "5555" } })).id;
  await creditBilling.addStatement(userId, { cardId: c1, closingDate: "2026-10-25", dueDate: "2026-11-05", statementBalance: 1500, scheduledDebit: 1500, financingCharges: 10, source: "statement", confirm: true });
  s2 = (await creditBilling.addStatement(userId, { cardId: c1, closingDate: "2026-11-25", dueDate: "2026-12-05", statementBalance: 2000, scheduledDebit: 2000, creditLimit: 2500, financingCharges: 25, source: "statement", confirm: true })).id;
  await creditBilling.setTerms(userId, { cardId: c5, effectiveFrom: "2026-01-01", billingModel: "fixed_repayment", fixedRepayment: 1500, billingDay: 10, source: "user", confirm: true });
  unmatchedId = (await prisma.bankTransaction.create({ data: { userId, bankAccountId: accountId, transactionDate: new Date("2026-12-01"), amount: 900, type: "withdrawal", description: "כרטיסי אשראי 9999", lineKind: "credit_card_payment", resolution: "credit_card_unitemized", reconcileStatus: "done" } })).id;
  const loan = await prisma.loan.create({ data: { userId, loanName: "הלוואה בדיקה", loanType: "bank", monthlyPayment: 1000, startDate: new Date("2026-01-01"), loanNumber: "77" } });
  loanEntryPast = (await prisma.loanScheduleEntry.create({ data: { loanId: loan.id, paymentNumber: 1, paymentDate: new Date("2026-11-20"), principal: 900, interest: 100, total: 1000, balanceAfter: 9000 } })).id;
  loanEntryDue = (await prisma.loanScheduleEntry.create({ data: { loanId: loan.id, paymentNumber: 2, paymentDate: new Date("2026-12-04"), principal: 900, interest: 100, total: 1000, balanceAfter: 8100 } })).id;
  reminderId = (await prisma.reminder.create({ data: { userId, title: "ביטוח רכב", eventDate: new Date("2026-12-06"), type: "expected_expense" } })).id;
});
afterAll(async () => { vi.restoreAllMocks();await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });await prisma.$disconnect(); });

it("notifications lifecycle: one row per finding under races, offsets, uncertainty, preferences, resolution and isolation", async () => {
  const money = async () => JSON.stringify([
    (await prisma.bankTransaction.aggregate({ where: { userId }, _sum: { amount: true }, _count: { _all: true } })),
    await prisma.expense.count({ where: { userId } }), await prisma.creditTransaction.count({ where: { userId } }),
    await prisma.loan.findMany({ where: { userId }, select: { currentBalance: true, status: true } }), await prisma.loanScheduleEntry.count({ where: { loan: { userId } } }),
    await prisma.commitmentDecision.count({ where: { userId } }), await prisma.creditStatement.count({ where: { userId } }), await prisma.creditStatementPayment.count({ where: { userId } }),
  ]);
  const before = await money();

  // Concurrency: three scans at once still leave exactly one row per evidence key.
  await Promise.all([1, 2, 3].map(() => notifications.scan(userId, { asOf: "2026-12-03", force: true })));
  const k1 = await keys();
  expect(new Set(k1).size).toBe(k1.length);
  const debitD3 = `card-debit:${s2}:2026-12-05:d3`;
  const identity = `card-identity:${Math.min(c2, c3)}-${Math.max(c2, c3)}`;
  const reminderKey = `reminder:${reminderId}:2026-12-06:d3`;
  expect(k1).toEqual(expect.arrayContaining([debitD3, identity, reminderKey, `fixed-repayment:${c5}:2026-12-10:d7`, `loan-due:${loanEntryDue}:2026-12-04:d1`,
    `loan-unverified:${loanEntryPast}`, `card-unmatched:${unmatchedId}`, `card-utilization:${c1}:${s2}`, `card-financing-up:${c1}:${s2}`, `card-billing-unknown:${c2}`, `card-billing-unknown:${c3}`]));
  expect(k1.some((k) => k.startsWith(`card-billing-unknown:${c1}`) || k.startsWith(`card-billing-unknown:${c5}`))).toBe(false); // known models are not "unknown"
  expect(k1.some((k) => k.startsWith(`card-utilization:${c2}`) || k.startsWith(`card-utilization:${c5}`))).toBe(false); // no utilization without a printed balance and limit

  // Uncertainty: stated, never rounded to zero or to "unpaid".
  const debit = (await view("2026-12-03", debitD3))!;
  expect(debit).toMatchObject({ amount: 2000, certainty: "verified", link: "/credit", state: "active" });
  const unverified = (await view("2026-12-03", `loan-unverified:${loanEntryPast}`))!;
  expect(unverified.message).toContain("לא נמצא תשלום מאומת");
  expect(unverified.message).not.toContain("לא שולם");
  expect(unverified.certainty).not.toBe("verified");
  const rem = (await view("2026-12-03", reminderKey))!;
  expect(rem.amount).toBeNull();
  expect(rem.message).toContain("לא ידוע");
  expect(rem.message).not.toMatch(/₪\s?0(\.00)?(?!\d)/);
  expect((await view("2026-12-03", `fixed-repayment:${c5}:2026-12-10:d7`))!.certainty).toBe("user_reported");

  // Offsets: the next reminder for the same obligation is a new key; the earlier one is superseded, not duplicated.
  await notifications.scan(userId, { asOf: "2026-12-04", force: true });
  expect((await byKey(`card-debit:${s2}:2026-12-05:d1`)).withdrawnAt).toBeNull();
  expect((await byKey(debitD3)).withdrawnAt).not.toBeNull();

  // Lifecycle: read/unread, soft dismissal that survives rescans, snooze that hides until its date.
  const idAlert = await byKey(identity);
  await notifications.markRead(userId, { id: idAlert.id, read: true });
  expect((await byKey(identity)).isRead).toBe(true);
  await notifications.markRead(userId, { id: idAlert.id, read: false });
  expect((await byKey(identity)).isRead).toBe(false);
  await expect(notifications.dismiss(userId, { id: idAlert.id })).rejects.toThrow(); // needs confirmation
  await notifications.dismiss(userId, { id: idAlert.id, confirm: true });
  await notifications.scan(userId, { asOf: "2026-12-04", force: true });
  const kept = await prisma.alert.findMany({ where: { userId, evidenceKey: identity } });
  expect(kept).toHaveLength(1);
  expect(kept[0]!.dismissedAt).not.toBeNull();
  expect(await view("2026-12-04", identity)).toBeUndefined();
  expect((await view("2026-12-04", identity, { includeHidden: true }))!.state).toBe("dismissed");
  const unmatched = await byKey(`card-unmatched:${unmatchedId}`);
  await alertsService.remove(userId, unmatched.id); // DELETE is a soft dismissal
  expect((await prisma.alert.findUniqueOrThrow({ where: { id: unmatched.id } })).dismissedAt).not.toBeNull();
  const remRow = await byKey(reminderKey);
  await notifications.snooze(userId, { id: remRow.id, until: "2026-12-05", confirm: true });
  expect(await view("2026-12-03", reminderKey)).toBeUndefined();
  expect((await view("2026-12-03", reminderKey, { includeHidden: true }))!.state).toBe("snoozed");
  expect((await view("2026-12-06", reminderKey, { includeHidden: true }))!.state).not.toBe("snoozed");

  // Evidence updates in place; a resolved condition is withdrawn and, if it returns, the same row reopens.
  await prisma.reminder.update({ where: { id: reminderId }, data: { estimatedAmount: 450 } });
  await notifications.scan(userId, { asOf: "2026-12-03", force: true });
  expect((await view("2026-12-03", reminderKey, { includeHidden: true }))!).toMatchObject({ id: remRow.id, amount: 450 });
  await prisma.reminder.update({ where: { id: reminderId }, data: { isActive: false } });
  await notifications.scan(userId, { asOf: "2026-12-03", force: true });
  expect((await byKey(reminderKey)).withdrawnAt).not.toBeNull();
  await prisma.reminder.update({ where: { id: reminderId }, data: { isActive: true } });
  await notifications.scan(userId, { asOf: "2026-12-03", force: true });
  const reopened = await byKey(reminderKey);
  expect(reopened).toMatchObject({ id: remRow.id, withdrawnAt: null });

  // A failed source resolves nothing it owns.
  const spy = vi.spyOn(creditBilling, "overview").mockRejectedValueOnce(new Error("source down"));
  const partial = await notifications.scan(userId, { asOf: "2026-12-20", force: true });
  spy.mockRestore();
  expect(partial.complete).toBe(false);
  expect(partial.failed).toContain("cards");
  expect((await byKey(`card-debit:${s2}:2026-12-05:d1`)).withdrawnAt).toBeNull();

  // Throttle: a repeat scan is skipped until a financial change invalidates it.
  await notifications.scan(userId, { asOf: "2026-12-03", force: true });
  expect((await notifications.scan(userId, { asOf: "2026-12-03" })).skipped).toBe(true);
  notifications.invalidate(userId);
  expect((await notifications.scan(userId, { asOf: "2026-12-03" })).skipped).toBe(false);

  // Preferences: strict and versioned; minAmount never hides an unknown amount; a disabled type is neither shown nor raised.
  expect(await notifications.getPreferences(userId)).toEqual({ version: 1, leadDays: [7, 3, 1], paymentDay: false, minAmount: 0, types: {} });
  await expect(notifications.setPreferences(userId, { version: 1, leadDays: [7], paymentDay: false, minAmount: 0, types: {}, extra: 1 })).rejects.toThrow();
  await expect(notifications.setPreferences(userId, { version: 1, leadDays: [0], paymentDay: false, minAmount: 0, types: {} })).rejects.toThrow();
  await expect(notifications.setPreferences(userId, { version: 2, leadDays: [7], paymentDay: false, minAmount: 0, types: {} })).rejects.toThrow();
  await notifications.setPreferences(userId, { version: 1, leadDays: [7, 3, 1], paymentDay: true, minAmount: 1200, types: { loan_installment_unverified: false } });
  const filtered = (await notifications.list(userId, { asOf: "2026-12-03" })).alerts.map((a) => a.evidenceKey);
  expect(filtered).not.toContain(reminderKey); // 450 < 1,200
  expect(filtered).not.toContain(`loan-unverified:${loanEntryPast}`); // type disabled
  expect(filtered).toContain(`card-billing-unknown:${c2}`); // no amount: never filtered as if it were zero
  await prisma.alert.updateMany({ where: { userId, evidenceKey: `loan-unverified:${loanEntryPast}` }, data: { withdrawnAt: new Date() } });
  await notifications.scan(userId, { asOf: "2026-12-06", force: true });
  expect((await keys()).filter((k) => k === `loan-unverified:${loanEntryPast}`)).toHaveLength(1);
  expect((await byKey(`loan-unverified:${loanEntryPast}`)).withdrawnAt).not.toBeNull(); // disabled: not raised again
  expect(await keys()).toContain(`reminder:${reminderId}:2026-12-06:d0`); // payment-day reminder

  // Isolation and integrity.
  await notifications.scan(otherId, { asOf: "2026-12-03", force: true });
  expect((await notifications.list(otherId, { asOf: "2026-12-03", includeHidden: true })).alerts.some((a) => (a.evidenceKey ?? "").includes(String(c1)))).toBe(false);
  await expect(notifications.dismiss(otherId, { id: reopened.id, confirm: true })).rejects.toThrow();
  await expect(notifications.snooze(otherId, { id: reopened.id, until: "2026-12-30", confirm: true })).rejects.toThrow();
  expect(await notifications.getPreferences(otherId)).toMatchObject({ minAmount: 0 });
  expect(await money()).toBe(before);
});
