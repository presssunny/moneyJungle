import crypto from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { prisma } from "../../config/database";
import { normalizePayee } from "../bank/statementCommitments.detector";
import { creditBilling } from "../credit/creditBilling.service";
import { buildUpcoming } from "../dashboard/cashflow.service";
import { loanReconciliation } from "../loans/loanReconciliation.service";
import { obligations } from "./obligations.service";

// Synthetic only. One projection of what will leave the bank: a statement replaces only the card rows charged on its
// own due date (M7.5b: exact date, never a nearby day or a purchase date), a verified loan payment is not forecast again,
// a recurring debit is dropped only when its debits are tied to that very card or loan, every unknown stays unknown,
// and unknown terms, missing statements and ambiguous cycles or card identities show up as coverage gaps.
let userId: number, otherId: number, acct: number, A: number, B: number, C: number, D: number, E: number, F: number, L: number, M: number;
let r1: number, r2: number, r3: number, r4: number, entry1: number, entry2: number;
const FROM = new Date("2026-12-01T00:00:00.000Z"), TO = new Date("2027-02-01T00:00:00.000Z");
const bank = (amount: number, day: string, description: string, lineKind: string, extra: Record<string, unknown> = {}) =>
  prisma.bankTransaction.create({ data: { userId, bankAccountId: acct, transactionDate: new Date(day), amount, type: "withdrawal", description, lineKind, reconcileStatus: "done", ...extra } });

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__obligations", email: `${crypto.randomUUID()}@example.test` } })).id;
  otherId = (await prisma.user.create({ data: { name: "__obligations_other", email: `${crypto.randomUUID()}@example.test` } })).id;
  acct = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש" } })).id;
  const card = (name: string, lastFour: string) => prisma.creditCard.create({ data: { userId, name, issuer: "כאל", lastFour } }).then((c) => c.id);
  [A, B, C, D, E] = [await card("סטטמנט", "1111"), await card("קבוע", "2222"), await card("לא ידוע", "3333"), await card("כפול א", "4444"), await card("כפול ב", "4444")];
  F = await card("יום אחרי", "6666");
  const imp = await prisma.creditImport.create({ data: { userId, fileName: "t.xlsx", importMonth: 12, importYear: 2026, status: "confirmed" } });
  const row = (cardId: number, charge: string, amount: number) => prisma.creditTransaction.create({ data: { userId, cardId, creditImportId: imp.id, transactionDate: new Date("2026-11-01"),
    billingDate: new Date(charge), chargeDate: new Date(charge), businessName: "חנות", amount, transactionType: "regular" } });
  await row(A, "2026-12-10", 100); await row(A, "2026-12-10", 200); await row(A, "2027-01-10", 150);
  await row(B, "2026-12-15", 1200); await row(C, "2026-12-20", 400); await row(D, "2026-12-22", 50); await row(E, "2026-12-22", 60);
  await row(F, "2026-12-13", 90); // charged a day after its statement's due date — not evidence of that cycle
  await creditBilling.addStatement(userId, { cardId: A, closingDate: "2026-11-25", dueDate: "2026-12-10", statementBalance: 1000, scheduledDebit: 950, source: "statement", confirm: true });
  const paid = await bank(200, "2026-12-01", "כרטיסי אשראי 1111", "credit_card_payment", { resolution: "credit_card_settled" });
  const stmt = (await creditBilling.overview(userId, {})).cards.find((c) => c.cardId === A)!.statements[0]!;
  await creditBilling.allocate(userId, { statementId: stmt.id, bankTransactionId: paid.id, amount: 200, confirm: true });
  await creditBilling.addStatement(userId, { cardId: F, closingDate: "2026-11-27", dueDate: "2026-12-12", statementBalance: 500, scheduledDebit: 500, source: "statement", confirm: true });
  await creditBilling.setTerms(userId, { cardId: B, effectiveFrom: "2026-01-01", billingModel: "fixed_repayment", fixedRepayment: 500, billingDay: 15, source: "user", confirm: true });

  L = (await prisma.loan.create({ data: { userId, loanName: "לוח בנק", loanType: "bank", monthlyPayment: 1000, startDate: new Date("2026-01-05"), loanNumber: "88", scheduleSource: "bank_file" } })).id;
  entry1 = (await prisma.loanScheduleEntry.create({ data: { loanId: L, paymentNumber: 1, paymentDate: new Date("2026-12-05"), principal: 900, interest: 100, total: 1000, balanceAfter: 9000 } })).id;
  entry2 = (await prisma.loanScheduleEntry.create({ data: { loanId: L, paymentNumber: 2, paymentDate: new Date("2027-01-05"), principal: 900, interest: 100, total: 1000, balanceAfter: 8100 } })).id;
  const p1 = await bank(1000, "2026-12-05", "הלוואה 88", "loan_mixed", { loanRef: "88" });
  const p2 = await bank(400, "2026-12-28", "הלוואה 88", "loan_mixed", { loanRef: "88" });
  await loanReconciliation.match(userId, { entryId: entry1, bankTransactionIds: [p1.id], confirm: true });
  await loanReconciliation.match(userId, { entryId: entry2, bankTransactionIds: [p2.id], confirm: true });
  M = (await prisma.loan.create({ data: { userId, loanName: "מחושבת", loanType: "bank", monthlyPayment: 300, startDate: new Date("2026-06-03"), scheduleSource: "computed" } })).id;

  // R1: every recent debit of its payee is a card settlement, but none is tied to a statement — the same transaction type is
  // not evidence of the same obligation. R4: both debits are allocated to statements of card A — evidence. R2: mixed. R3: by hand.
  const cardPayee = "ישראכרט חיוב חודשי", mixedPayee = "ועד בית רחוב";
  await bank(700, "2026-10-15", cardPayee, "credit_card_payment", { resolution: "credit_card_unitemized" });
  await bank(700, "2026-11-15", cardPayee, "credit_card_payment", { resolution: "credit_card_unitemized" });
  await bank(200, "2026-10-10", mixedPayee, "standard", { resolution: "expense" });
  await bank(200, "2026-11-10", mixedPayee, "credit_card_payment", { resolution: "credit_card_unitemized" });
  r1 = (await prisma.recurringPayment.create({ data: { userId, name: "ישראכרט", amount: 700, nextPaymentDate: new Date("2026-12-15"), detectedKey: `recurring:${normalizePayee(cardPayee)}` } })).id;
  r2 = (await prisma.recurringPayment.create({ data: { userId, name: "ועד בית", amount: 200, nextPaymentDate: new Date("2026-12-10"), detectedKey: `recurring:${normalizePayee(mixedPayee)}` } })).id;
  const maxPayee = "מקס חיוב כרטיס";
  for (const [closing, due, paidOn] of [["2026-09-25", "2026-10-10", "2026-10-12"], ["2026-10-25", "2026-11-10", "2026-11-12"]] as const) {
    const st = await creditBilling.addStatement(userId, { cardId: A, closingDate: closing, dueDate: due, statementBalance: 300, scheduledDebit: 300, source: "statement", confirm: true });
    const pay = await bank(300, paidOn, maxPayee, "credit_card_payment", { resolution: "credit_card_settled" });
    await creditBilling.allocate(userId, { statementId: st.id, bankTransactionId: pay.id, amount: 300, confirm: true });
  }
  r4 = (await prisma.recurringPayment.create({ data: { userId, name: "מקס", amount: 300, nextPaymentDate: new Date("2026-12-12"), detectedKey: `recurring:${normalizePayee(maxPayee)}` } })).id;
  r3 = (await prisma.recurringPayment.create({ data: { userId, name: "חשמל", amount: 250, nextPaymentDate: new Date("2026-12-20") } })).id;
  await prisma.reminder.create({ data: { userId, title: "חידוש רישיון", eventDate: new Date("2026-12-28"), type: "expected_expense" } });
  await bank(80, "2026-11-30", "זיכוי ריבית 88", "interest_credit", { type: "deposit", loanRef: "88" });
});
afterAll(async () => { vi.restoreAllMocks();await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });await prisma.$disconnect(); });

it("obligations: one projection — statement cycles, fixed repayments, verified loans, evidenced recurring dedupe, unknowns kept", async () => {
  const snap = async () => JSON.stringify([await prisma.bankTransaction.aggregate({ where: { userId }, _sum: { amount: true }, _count: { _all: true } }),
    await prisma.creditTransaction.count({ where: { userId } }), await prisma.expense.count({ where: { userId } }), await prisma.commitmentDecision.count({ where: { userId } }),
    await prisma.recurringPayment.count({ where: { userId } }), await prisma.loan.findMany({ where: { userId }, select: { currentBalance: true, status: true } })]);
  const before = await snap();
  const res = await obligations(userId, { from: FROM, to: TO });
  const ev = (key: string) => res.events.find((e) => e.key === key);
  const sup = (key: string) => res.suppressed.find((s) => s.key === key);

  // Cards: the statement replaces its own cycle only, net of what was already paid; later installments stay.
  expect(ev(`credit:${A}:2026-12-10`)).toMatchObject({ kind: "credit", amount: 750, certainty: "verified" });
  expect(sup(`credit-rows:${A}:2026-12-10`)).toMatchObject({ amount: 300, reason: "statement_cycle" });
  expect(ev(`credit:${A}:2027-01-10`)).toMatchObject({ amount: 150, certainty: "estimated" });
  expect(ev(`credit:${B}:2026-12-15`)).toMatchObject({ amount: 500, certainty: "user_reported" });
  expect(ev(`credit:${B}:2027-01-15`)).toMatchObject({ amount: 500 });
  expect(sup(`credit-rows:${B}:2026-12-15`)).toMatchObject({ amount: 1200, reason: "fixed_repayment_cycle" });
  expect(ev(`credit:${C}:2026-12-20`)).toMatchObject({ amount: 400, certainty: "estimated" });
  expect([ev(`credit:${D}:2026-12-22`)?.amount, ev(`credit:${E}:2026-12-22`)?.amount]).toEqual([50, 60]); // same last four, never merged
  // A row charged one day off its statement's due date stays (estimated) beside the statement — the cycle is ambiguous.
  expect(ev(`credit:${F}:2026-12-12`)).toMatchObject({ amount: 500, certainty: "verified" });
  expect(ev(`credit:${F}:2026-12-13`)).toMatchObject({ amount: 90, certainty: "estimated" });
  expect(sup(`credit-rows:${F}:2026-12-13`)).toBeUndefined();

  // Loans: verified payment not forecast again; a partial one only for what remains; schedule beats monthlyPayment.
  expect(ev(`loan:${L}:2026-12-05`)).toBeUndefined();
  expect(sup(`loan:${L}:2026-12-05`)).toMatchObject({ reason: "loan_verified", amount: 1000 });
  expect(ev(`loan:${L}:2027-01-05`)).toMatchObject({ amount: 600, certainty: "verified" });
  expect(res.events.filter((e) => e.key?.startsWith(`loan:${L}:`))).toHaveLength(1);
  expect(res.events.filter((e) => e.key?.startsWith(`loan:${M}:`)).map((e) => [e.amount, e.certainty])).toEqual([[300, "estimated"], [300, "estimated"]]);

  // Recurring: dropped only with evidence; otherwise kept with its own certainty.
  expect(res.events.find((e) => e.key?.startsWith(`recurring:${r1}:`))).toMatchObject({ amount: 700, certainty: "estimated" });
  expect(res.suppressed.some((s) => s.key.startsWith(`recurring:${r1}:`))).toBe(false);
  expect(res.events.some((e) => e.key?.startsWith(`recurring:${r4}:`))).toBe(false);
  expect(res.suppressed.find((s) => s.key.startsWith(`recurring:${r4}:`))).toMatchObject({ reason: "recurring_is_card", coveredBy: `card:${A}` });
  expect(res.events.find((e) => e.key?.startsWith(`recurring:${r2}:`))).toMatchObject({ amount: 200, certainty: "estimated" });
  expect(res.events.find((e) => e.key?.startsWith(`recurring:${r3}:`))).toMatchObject({ amount: 250, certainty: "user_reported" });

  // Unknowns stay null; no inflow (interest refund) is ever an obligation; coverage is honest.
  const reminder = res.events.find((e) => e.kind === "reminder")!;
  expect(reminder).toMatchObject({ amount: null, certainty: "unknown" });
  expect(res.events.every((e) => e.amount === null || e.amount > 0)).toBe(true);
  // Every known obligation stays, and coverage names exactly what keeps the card side from being complete.
  expect(res.coverage).toMatchObject({ complete: false, failed: [] });
  expect(res.coverage.gaps).toEqual(expect.arrayContaining([`card_terms_unknown:${C}`, `statement_missing:${C}:2026-12`, `card_terms_unknown:${A}`, `statement_missing:${A}:2027-01`,
    `statement_cycle_ambiguous:${F}:2026-12-13`, `card_identity_ambiguous:${Math.min(D, E)},${Math.max(D, E)}`]));
  expect(res.coverage.gaps.some((g) => g.split(":")[1] === String(B))).toBe(false); // fixed repayment covers its cycle exactly
  expect(res.coverage.unknownCount).toBeGreaterThanOrEqual(1);

  // The cash-flow entry point carries the same projection.
  const up = await buildUpcoming(userId, 62, FROM);
  const known = Math.round(res.events.reduce((s, e) => s + (e.amount ?? 0), 0) * 100) / 100;
  expect(up.total).toEqual({ knownTotal: known, unknownCount: res.events.filter((e) => e.amount === null).length });
  expect(up.events.filter((e) => e.kind === "credit").length).toBe(res.events.filter((e) => e.kind === "credit").length);

  // A failed source keeps every known obligation and says coverage is incomplete — no statement, so rows come back.
  const spy = vi.spyOn(creditBilling, "overview").mockRejectedValueOnce(new Error("down"));
  const partial = await obligations(userId, { from: FROM, to: TO });
  spy.mockRestore();
  expect(partial.coverage.complete).toBe(false);
  expect(partial.coverage.failed).toContain("credit_billing");
  expect(partial.events.find((e) => e.key === `credit:${A}:2026-12-10`)).toMatchObject({ amount: 300, certainty: "estimated" });
  expect(partial.events.find((e) => e.key === `loan:${L}:2027-01-05`)).toMatchObject({ amount: 600 });

  expect((await obligations(otherId, { from: FROM, to: TO })).events).toHaveLength(0);
  expect(await snap()).toBe(before);
});
