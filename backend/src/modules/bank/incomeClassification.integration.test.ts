import crypto from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { reconciliationService } from "./reconciliation.service";
import { incomeClassification } from "./incomeClassification.service";
import { incomesService } from "../incomes/incomes.service";

// Synthetic only. An incoming bank row is income when its own words prove it, or when she says so; anything else waits.
let userId: number;let accountId: number;
beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__income_class_test", email: `${crypto.randomUUID()}@example.test` } })).id;
  accountId = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק בדיקה", accountName: "עו\"ש" } })).id;
});
afterAll(async () => { await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);await prisma.$disconnect(); });
const deposit = (day: string, amount: number, description: string, extra: Record<string, unknown> = {}) =>
  prisma.bankTransaction.create({ data: { userId, bankAccountId: accountId, transactionDate: new Date(day), amount, type: "deposit", description, ...extra } });
const row = (id: number) => prisma.bankTransaction.findUniqueOrThrow({ where: { id } });

it("keeps unproven deposits pending, never turns loan money into income, and leaves an earlier meaning alone until she decides", async () => {
  const salary = await deposit("2026-11-09", 9000, "משכורת");
  const unknown = await deposit("2026-11-10", 5000, "זיכוי");
  const drawdown = await deposit("2026-11-11", 50000, "הלוואה - תשלום קרן 555", { lineKind: "loan_principal", loanRef: "555" });
  const earlier = await deposit("2026-10-10", 7000, "זיכוי", { resolution: "income", reconcileStatus: "done" });
  await reconciliationService.resolveAll(userId);

  expect([(await row(salary.id)).resolution, (await row(unknown.id)).resolution, (await row(drawdown.id)).resolution]).toEqual(["income", "income_review", "loan_drawdown"]);
  expect((await row(unknown.id)).linkedIncomeId).toBeNull();
  expect((await row(earlier.id)).resolution).toBe("income"); // an existing meaning changes only by her decision
  const incomes = await prisma.income.findMany({ where: { userId } });
  expect(incomes.map((i) => Number(i.amount)).sort()).toEqual([7000, 9000]);

  const view = await incomeClassification.overview(userId, { year: 2026 });
  expect(view.totals.pending).toEqual({ count: 1, amount: 5000 });
  expect(view.totals.loan).toEqual({ count: 1, amount: 50000 });
  expect(view.availability.months).toEqual(["2026-10", "2026-11"]);
  expect(view.rows.find((r) => r.id === earlier.id)?.bucket).toBe("income_unconfirmed");
  expect(view.rows.find((r) => r.id === unknown.id)).toMatchObject({ description: "זיכוי", amount: 5000, date: "2026-11-10", account: "בנק בדיקה · עו\"ש" });
});

it("applies her explicit, reversible, audited decisions, survives a re-run, and offsets financing with an interest refund", async () => {
  const [unknown] = await prisma.bankTransaction.findMany({ where: { userId, description: "זיכוי", resolution: "income_review" } });
  const refund = await deposit("2026-11-15", 120, "בטול ח ריב הלוו");
  await reconciliationService.resolveAll(userId);
  await expect(incomeClassification.classify(userId, { ids: [unknown!.id], classification: "income", incomeType: "business" })).rejects.toThrow();

  await incomeClassification.classify(userId, { ids: [unknown!.id], classification: "income", incomeType: "business", confirm: true });
  await incomeClassification.classify(userId, { ids: [refund.id], classification: "interest_refund", confirm: true });
  await reconciliationService.resolveAll(userId);
  await reconciliationService.resolveAll(userId);
  const income = await prisma.income.findMany({ where: { userId, amount: 5000 } });
  expect(income.map((i) => [i.type, i.source])).toEqual([["business", "bank_import"]]);
  const r = await row(refund.id);
  expect([r.resolution, r.linkedIncomeId]).toEqual(["financing_credit", null]);
  expect(Number((await prisma.expense.findUniqueOrThrow({ where: { id: r.linkedExpenseId! } })).amount)).toBe(-120);

  await incomeClassification.revert(userId, { ids: [unknown!.id], confirm: true });
  expect((await row(unknown!.id)).resolution).toBe("income_review");
  expect(await prisma.income.count({ where: { userId, amount: 5000 } })).toBe(0);
  const decision = await prisma.commitmentDecision.findFirstOrThrow({ where: { userId, eventKey: `deposit-class:${unknown!.id}` } });
  expect((decision.history as unknown[]).length).toBe(2);

  // A hand-entered income that repeats a bank deposit is stopped until she confirms it is a different one.
  await expect(incomesService.create(userId, { amount: 9000, type: "salary", incomeDate: new Date("2026-11-10"), description: "משכורת" } as never)).rejects.toThrow();
  await incomesService.create(userId, { amount: 9000, type: "salary", incomeDate: new Date("2026-11-10"), description: "משכורת", confirmNotDuplicate: true } as never);
});
