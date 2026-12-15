import crypto from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { creditBilling } from "../credit/creditBilling.service";
import { buildUpcoming } from "../dashboard/cashflow.service";
import { commitments } from "../journey/commitments.service";
import { businessDate } from "../journey/journey.utils";
import { notifications } from "../alerts/notifications.service";
import { getForecast } from "../reports/forecast.service";
import { obligations } from "./obligations.service";

// Synthetic only, dated from today so every consumer's own "now" agrees. The same obligations reach the forecast,
// the cash-flow window and the alerts; the commitments agenda never lists a card bill twice; available credit is only
// what the source reported (M7.5b — never estimated from card rows); an insufficient-balance alert needs full coverage and her account allocation.
let userId: number, acct: number, card: number, reminderId: number;
const today = businessDate();
const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00.000Z`) + n * 864e5);
const d = (n: number) => plus(n).toISOString().slice(0, 10);

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__consistency", email: `${crypto.randomUUID()}@example.test` } })).id;
  acct = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש", anchorBalance: 1000, anchorDate: plus(-1) } })).id;
  card = (await prisma.creditCard.create({ data: { userId, name: "בדיקה", issuer: "ויזה", lastFour: "7777" } })).id;
  const imp = await prisma.creditImport.create({ data: { userId, fileName: "c.xlsx", importMonth: 1, importYear: 2027, status: "confirmed" } });
  await prisma.creditTransaction.create({ data: { userId, cardId: card, creditImportId: imp.id, transactionDate: plus(-40), billingDate: plus(40), chargeDate: plus(40), businessName: "חנות", amount: 320, transactionType: "regular" } });
  await prisma.recurringPayment.create({ data: { userId, name: "שכירות", amount: 900, nextPaymentDate: plus(5) } });
  reminderId = (await prisma.reminder.create({ data: { userId, title: "ביטוח", eventDate: plus(3), type: "expected_expense" } })).id;
});
afterAll(async () => { await prisma.user.deleteMany({ where: { id: userId } });await prisma.$disconnect(); });

it("consistency: one projection across forecast, cash flow and alerts; guarded available credit and balance alerts", async () => {
  // Forecast months carry exactly the obligations of those months — card rows included.
  const forecast = await getForecast(userId, { monthlyIncomeChange: 0, monthlyExpenseChange: 0, oneTimeExpense: 0, oneTimeMonth: 1 }, []);
  const up = await buildUpcoming(userId, 400);
  for (const m of forecast.commitments) {
    const known = Math.round(up.events.filter((e) => e.date.startsWith(m.monthKey)).reduce((s, e) => s + (e.amount ?? 0), 0) * 100) / 100;
    expect(m.total.knownTotal).toBe(known);
  }
  expect(up.events.find((e) => e.kind === "credit")).toMatchObject({ amount: 320, certainty: "estimated" });

  // The commitments agenda keeps its own card bills — never a second copy from the projection.
  const agenda = await commitments(userId);
  const keys = agenda.map((r) => r.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys.filter((k) => k === `credit:${card}:${d(40)}`).length).toBeLessThanOrEqual(1);

  // Available credit: only the printed figure, with its date; card rows after the closing are not enough to estimate it.
  await creditBilling.setTerms(userId, { cardId: card, effectiveFrom: d(-200), billingModel: "full_monthly", creditLimit: 5000, source: "user", confirm: true });
  await creditBilling.addStatement(userId, { cardId: card, closingDate: d(-30), dueDate: d(-20), statementBalance: 2000, source: "statement", confirm: true });
  let c = (await creditBilling.overview(userId, {})).cards[0]!;
  expect(c.availableCredit).toBeNull();
  const imp = await prisma.creditImport.findFirstOrThrow({ where: { userId } });
  await prisma.creditTransaction.create({ data: { userId, cardId: card, creditImportId: imp.id, transactionDate: plus(-10), billingDate: plus(20), chargeDate: plus(20), businessName: "אחרי סגירה", amount: 300, transactionType: "regular" } });
  c = (await creditBilling.overview(userId, {})).cards[0]!;
  expect(c.availableCredit).toBeNull();
  await creditBilling.addStatement(userId, { cardId: card, closingDate: d(-2), dueDate: d(8), statementBalance: 2300, availableCredit: 2600, scheduledDebit: 2300, source: "statement", confirm: true });
  c = (await creditBilling.overview(userId, {})).cards[0]!;
  expect(c.availableCredit).toMatchObject({ amount: 2600, certainty: "verified", asOf: d(-2) });

  // Insufficient balance: nothing while any amount is unknown or any obligation lacks her account allocation.
  const shortKeys = async () => { await notifications.scan(userId, { force: true });return (await prisma.alert.findMany({ where: { userId, type: "balance_insufficient", withdrawnAt: null } })).map((a) => a.evidenceKey); };
  await prisma.financialProfile.create({ data: { userId, spendingAccountId: acct } });
  expect(await shortKeys()).toEqual([]); // reminder amount unknown
  await prisma.reminder.update({ where: { id: reminderId }, data: { estimatedAmount: 400 } });
  expect(await shortKeys()).toEqual([]); // nothing allocated to an account yet
  const window = await obligations(userId, { from: plus(0), to: plus(14) });
  const sources = [...new Set(window.events.map((e) => e.key!.split(":").slice(0, 2).join(":")))];
  await prisma.fundingAssignment.createMany({ data: sources.map((sourceKey) => ({ userId, sourceKey, bankAccountId: acct })) });
  const raised = await shortKeys();
  expect(raised).toHaveLength(1); // 1,000 − 400 − 900 (− 2,300 card) < 0
  expect(raised[0]).toMatch(new RegExp(`^balance-short:${acct}:`));
});
