import crypto from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { cardChargeReport } from "../bank/cardChargeReport.service";
import { monthTotals } from "../dashboard/dashboard.service";
import { budgetPlans } from "./budgetPlan.service";
import { budgetsService } from "./budgets.service";
import type { PlanBody } from "./budgets.validation";

// Synthetic only. Tests 6–10 of the smart budget (B2): read-only preview, transactional approval with manual
// protection and audit, stale-preview rejection, user isolation, and the read-only card-charge reconciliation report.
const TODAY = "2026-12-09";
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const users: number[] = [];
afterAll(async () => { await prisma.user.deleteMany({ where: { id: { in: users } } }); await prisma.$disconnect(); });

/** A household with complete Sep–Nov statements: food 300/300/300, fun 100/200/300, a manual Dec food 500 and rent 4000. */
async function household() {
  const userId = (await prisma.user.create({ data: { name: "__smart_plan", email: `${crypto.randomUUID()}@example.test` } })).id;
  users.push(userId);
  const cat = async (name: string) => (await prisma.category.create({ data: { userId, name, type: "expense" } })).id;
  const [food, fun, fresh, rent] = [await cat("מזון"), await cat("בילויים"), await cat("חדשה"), await cat("שכירות")];
  const acct = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש" } })).id;
  await prisma.bankStatementImport.create({ data: { userId, bankAccountId: acct, fileName: "s.xlsx", fileHash: crypto.randomUUID().replace(/-/g, ""), coverageFrom: D("2026-09-01"), coverageTo: D("2026-11-30") } });
  for (const [m, f] of [["09", 100], ["10", 200], ["11", 300]] as const) {
    await prisma.expense.create({ data: { userId, categoryId: food, amount: 300, expenseDate: D(`2026-${m}-15`) } });
    await prisma.expense.create({ data: { userId, categoryId: fun, amount: f, expenseDate: D(`2026-${m}-16`) } });
  }
  await budgetsService.upsert(userId, { categoryId: food, year: 2026, month: 12, amount: 500 });
  await budgetsService.upsert(userId, { categoryId: rent, year: 2026, month: 12, amount: 4000 });
  return { userId, acct, food, fun, fresh, rent };
}
const planOf = (h: Awaited<ReturnType<typeof household>>, over: Partial<PlanBody> = {}): PlanBody => ({
  basis: 3, fromMonth: "2026-12", horizon: 3, overwriteManual: [], excluded: [], acceptProvisional: false,
  items: [
    { categoryId: h.food, mode: "recommended" },
    { categoryId: h.fun, mode: "percent", percent: 10 },
    { categoryId: h.fresh, mode: "amount", amount: 150 },
    { categoryId: h.rent, mode: "locked" },
  ],
  ...over,
});
const budgetsOf = (userId: number) => prisma.budget.findMany({ where: { userId }, orderBy: [{ year: "asc" }, { month: "asc" }, { categoryId: "asc" }], select: { categoryId: true, year: true, month: true, amount: true, source: true, planId: true } });
const status = (p: Promise<unknown>) => p.then(() => 200, (e: { statusCode?: number }) => e.statusCode ?? 500);

it("6: the preview is read-only and resolves every mode: advice, ±percent, own amount without history, locked, manual kept", async () => {
  const h = await household();
  const before = JSON.stringify(await budgetsOf(h.userId));
  const p = await budgetPlans.preview(h.userId, planOf(h), TODAY);
  expect(JSON.stringify(await budgetsOf(h.userId))).toBe(before);
  expect(await prisma.budgetPlan.count({ where: { userId: h.userId } })).toBe(0);
  expect(p.previewToken).toMatch(/^[0-9a-f]{64}$/);
  expect(p.months).toEqual(["2026-12", "2027-01", "2027-02"]);
  const at = (month: string, categoryId: number) => p.lines.find((l) => l.month === month && l.categoryId === categoryId);
  // fun 100/200/300 → 0.5×200 + 0.5×300 = 250; +10% = 275 → 280.
  expect(at("2026-12", h.food)).toMatchObject({ action: "keep_manual", amount: 500, previous: { amount: 500, source: "manual" } });
  expect(at("2026-12", h.fun)).toMatchObject({ action: "create", amount: 280 });
  expect(at("2026-12", h.fresh)).toMatchObject({ action: "create", amount: 150 });
  expect(at("2026-12", h.rent)).toMatchObject({ action: "locked", amount: 4000 });
  expect(at("2027-01", h.food)).toMatchObject({ action: "create", amount: 300 });
  expect(at("2027-01", h.rent)).toMatchObject({ action: "locked", amount: null });
  expect(p.totals[0]).toEqual({ month: "2026-12", budgetAfter: 4930, written: 2, keptManual: 1, locked: 1 });
  expect(p).toMatchObject({ provisional: false, requiresProvisionalConsent: false, warnings: [] });
  // A past month is never planned; advice cannot be asked for a category with no history.
  expect(await status(budgetPlans.preview(h.userId, planOf(h, { fromMonth: "2026-11" }), TODAY))).toBe(400);
  expect(await status(budgetPlans.preview(h.userId, planOf(h, { items: [{ categoryId: h.fresh, mode: "recommended" }] }), TODAY))).toBe(400);
});

it("7: approval writes exactly the preview in one transaction, keeps manual budgets, overwrites one only when named, and leaves an audit record", async () => {
  const h = await household();
  const p = await budgetPlans.preview(h.userId, planOf(h), TODAY);
  const r = await budgetPlans.apply(h.userId, { ...planOf(h), previewToken: p.previewToken }, TODAY);
  expect(r).toMatchObject({ written: 8, keptManual: 1, months: ["2026-12", "2027-01", "2027-02"] });
  const rows = await budgetsOf(h.userId);
  const at = (month: number, year: number, categoryId: number) => rows.find((b) => b.year === year && b.month === month && b.categoryId === categoryId);
  expect(at(12, 2026, h.food)).toMatchObject({ source: "manual", planId: null });
  expect(Number(at(12, 2026, h.food)!.amount)).toBe(500);
  expect(at(12, 2026, h.rent)).toMatchObject({ source: "manual" });
  expect(at(1, 2027, h.rent)).toBeUndefined();
  expect(at(12, 2026, h.fun)).toMatchObject({ source: "generated", planId: r.planId });
  expect(Number(at(2, 2027, h.fun)!.amount)).toBe(280);
  expect(rows.filter((b) => b.planId === r.planId)).toHaveLength(8);
  expect(await budgetPlans.list(h.userId)).toEqual([expect.objectContaining({ id: r.planId, basisMonths: 3, basisFrom: "2026-09", basisTo: "2026-11", targetFrom: "2026-12", targetTo: "2027-02", provisional: false, total: 4930, budgetsStillLinked: 8 })]);

  // Replacing her manual Dec food needs her explicit consent; the audit keeps what it replaced.
  const only = planOf(h, { horizon: 1, items: [{ categoryId: h.food, mode: "recommended" }], overwriteManual: [h.food] });
  const p2 = await budgetPlans.preview(h.userId, only, TODAY);
  expect(p2.lines).toEqual([{ month: "2026-12", categoryId: h.food, action: "overwrite_manual", amount: 300, previous: { amount: 500, source: "manual" } }]);
  const r2 = await budgetPlans.apply(h.userId, { ...only, previewToken: p2.previewToken }, TODAY);
  expect((await budgetsOf(h.userId)).find((b) => b.year === 2026 && b.month === 12 && b.categoryId === h.food)).toMatchObject({ source: "generated", planId: r2.planId });
  const audit = await budgetPlans.get(h.userId, r2.planId);
  expect(audit.snapshot).toMatchObject({ lines: [{ action: "overwrite_manual", previous: { amount: 500, source: "manual" } }] });
});

it("8: a stale preview is rejected with 409 and writes nothing; provisional advice needs explicit consent", async () => {
  const h = await household();
  const p = await budgetPlans.preview(h.userId, planOf(h), TODAY);
  await budgetsService.upsert(h.userId, { categoryId: h.rent, year: 2026, month: 12, amount: 4100 });
  expect(await status(budgetPlans.apply(h.userId, { ...planOf(h), previewToken: p.previewToken }, TODAY))).toBe(409);
  // New history changes the advice: the old token is stale too.
  const p2 = await budgetPlans.preview(h.userId, planOf(h), TODAY);
  await prisma.expense.create({ data: { userId: h.userId, categoryId: h.fun, amount: 50, expenseDate: D("2026-11-20") } });
  expect(await status(budgetPlans.apply(h.userId, { ...planOf(h), previewToken: p2.previewToken }, TODAY))).toBe(409);
  expect(await prisma.budgetPlan.count({ where: { userId: h.userId } })).toBe(0);

  // A pending bank row makes November provisional: advice-based plans need acceptProvisional.
  await prisma.bankTransaction.create({ data: { userId: h.userId, bankAccountId: h.acct, transactionDate: D("2026-11-21"), amount: 4500, type: "withdrawal", reconcileStatus: "pending", resolution: "outgoing_review" } });
  const p3 = await budgetPlans.preview(h.userId, planOf(h), TODAY);
  expect(p3).toMatchObject({ provisional: true, requiresProvisionalConsent: true });
  expect(await status(budgetPlans.apply(h.userId, { ...planOf(h), previewToken: p3.previewToken }, TODAY))).toBe(400);
  expect(await status(budgetPlans.apply(h.userId, { ...planOf(h), acceptProvisional: true, previewToken: p3.previewToken }, TODAY))).toBe(200);
  // Own amounts only need no consent even then.
  const own = planOf(h, { fromMonth: "2027-03", horizon: 1, items: [{ categoryId: h.fresh, mode: "amount", amount: 90 }] });
  expect(await budgetPlans.preview(h.userId, own, TODAY)).toMatchObject({ provisional: true, requiresProvisionalConsent: false });
});

it("9: users are isolated, and her own later edit turns a generated budget back into a protected manual one", async () => {
  const a = await household();
  const b = await household();
  const p = await budgetPlans.preview(a.userId, planOf(a), TODAY);
  const r = await budgetPlans.apply(a.userId, { ...planOf(a), previewToken: p.previewToken }, TODAY);
  expect(await status(budgetPlans.get(b.userId, r.planId))).toBe(404);
  expect(await budgetPlans.list(b.userId)).toEqual([]);
  expect(await status(budgetPlans.preview(b.userId, planOf(b, { items: [{ categoryId: a.fresh, mode: "amount", amount: 10 }] }), TODAY))).toBe(400);
  const s = await budgetPlans.suggestions(b.userId, 3, TODAY);
  // B sees only her own: her history (food, fun) and her kept budgets (food, rent) — never A's categories.
  const own = [b.food, b.fun, b.rent].sort((x, y) => x - y);
  expect(s.lines.every((l) => l.categoryId === null || own.includes(l.categoryId))).toBe(true);
  expect(s.categories.map((c) => c.id).sort((x, y) => x - y)).toEqual(own);
  expect(await budgetsOf(b.userId)).toHaveLength(2);

  await budgetsService.upsert(a.userId, { categoryId: a.fun, year: 2026, month: 12, amount: 333 });
  expect((await budgetsOf(a.userId)).find((x) => x.year === 2026 && x.month === 12 && x.categoryId === a.fun)).toMatchObject({ source: "manual", planId: null });
  const again = await budgetPlans.preview(a.userId, planOf(a, { horizon: 1 }), TODAY);
  expect(again.lines.find((l) => l.categoryId === a.fun)).toMatchObject({ action: "keep_manual", amount: 333 });
});

it("10: the card-charge report names exact, partial, ambiguous and unmatched charges with ids, cards and cycles; it changes nothing", async () => {
  const h = await household();
  const lump = (await prisma.category.create({ data: { userId: h.userId, name: "חיובי אשראי ללא פירוט", type: "expense" } })).id;
  const card = async (lastFour: string) => (await prisma.creditCard.create({ data: { userId: h.userId, name: "כרטיס", issuer: "ויזה", lastFour } })).id;
  const [c1, c2] = [await card("1111"), await card("2222")];
  const imp = (await prisma.creditImport.create({ data: { userId: h.userId, fileName: "c.xlsx", importMonth: 11, importYear: 2026, status: "confirmed" } })).id;
  const tx = async (cardId: number, label: string, charge: string, amount: number) =>
    (await prisma.creditTransaction.create({ data: { userId: h.userId, cardId, creditImportId: imp, categoryId: h.food, transactionDate: D(charge), billingDate: D(charge), chargeDate: D(charge), businessName: "חנות", amount, transactionType: "regular", rawData: { "0": label } } })).id;
  const x = [await tx(c1, "ויזה 1111", "2026-11-10", 100), await tx(c1, "ויזה 1111", "2026-11-10", 200)];
  const y = [await tx(c2, "ויזה 2222", "2026-11-10", 300)];
  const z = [await tx(c2, "ויזה 2222", "2026-10-10", 1000)];
  const v = [await tx(c1, "ויזה 1111", "2026-09-10", 1000)];
  const charge = async (date: string, amount: number, description: string) => {
    const e = await prisma.expense.create({ data: { userId: h.userId, categoryId: lump, amount, expenseDate: D(date), source: "bank_import" } });
    return (await prisma.bankTransaction.create({ data: { userId: h.userId, bankAccountId: h.acct, transactionDate: D(date), amount, type: "withdrawal", description, lineKind: "credit_card_payment", reconcileStatus: "done", resolution: "credit_card_unitemized", linkedExpenseId: e.id } })).id;
  };
  const ambiguous = await charge("2026-11-11", 300, "חיוב כרטיס אשראי");
  const exact = await charge("2026-10-12", 1000, "ויזה 9999");
  const partial = await charge("2026-09-11", 1100, "ויזה 1111");
  const unmatched = await charge("2026-11-25", 50, "ויזה 1111");
  const before = { nov: await monthTotals(h.userId, 2026, 11), oct: await monthTotals(h.userId, 2026, 10) };

  const report = await cardChargeReport(h.userId);
  const row = (id: number) => report.rows.find((r) => r.bankTransactionId === id)!;
  expect(row(exact)).toMatchObject({ match: "exact", difference: 0, bankCard: { lastFour: "9999" }, cardIdentityDiffers: true, coverage: { covered: false },
    cycle: { cardId: c2, cardLastFour: "2222", fileCards: ["2222"], chargeDate: "2026-10-10", creditTransactionIds: z, total: 1000 } });
  expect(row(partial)).toMatchObject({ match: "partial", difference: 100, cardIdentityDiffers: false, cycle: { cardId: c1, creditTransactionIds: v } });
  expect(row(ambiguous)).toMatchObject({ match: "ambiguous", cycle: null, difference: null });
  expect(row(ambiguous).alternatives.map((a) => a.creditTransactionIds)).toEqual(expect.arrayContaining([x.sort((p, q) => p - q), y]));
  expect(row(unmatched)).toMatchObject({ match: "unmatched", cycle: null });
  expect(report.totals).toEqual({ exact: { count: 1, sum: 1000 }, partial: { count: 1, sum: 1100 }, ambiguous: { count: 1, sum: 300 }, unmatched: { count: 1, sum: 50 } });

  // Warnings reach the historical advice; nothing is deducted or reclassified.
  const s = await budgetPlans.suggestions(h.userId, 3, TODAY);
  expect(s.warnings.map((w) => [w.bankTransactionId, w.match]).sort()).toEqual([[ambiguous, "ambiguous"], [exact, "exact"], [partial, "partial"]].sort());
  expect(s.months.every((q) => q.reasons.includes("suspected_duplicate_card"))).toBe(true);
  expect(s.months[2]!.evidence.suspectedDuplicates).toEqual({ count: 1, sum: 300 });
  expect({ nov: await monthTotals(h.userId, 2026, 11), oct: await monthTotals(h.userId, 2026, 10) }).toEqual(before);
  expect(await prisma.bankTransaction.count({ where: { userId: h.userId, resolution: "credit_card_unitemized" } })).toBe(4);
});
