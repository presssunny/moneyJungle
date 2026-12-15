import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../app";
import { prisma } from "../../config/database";
import { csrfForSession, sessionCookieName } from "../gate/sessionCookie";

// Synthetic only: a custom period is the period (never clipped to the selected month), and a category is moved only on her confirmation.
let userId: number, otherId: number, token: string, fuelId: number, foreignCatId: number;
let manualAprId: number, bankExpId: number, bankTxId: number, creditAprId: number, otherExpId: number;
const headers = () => ({ Cookie: `${sessionCookieName}=${token}`, "X-CSRF-Token": csrfForSession(token), Origin: "http://localhost:5173" });
const get = (path: string) => request(app).get(path).set(headers());
const post = (path: string, body: object) => request(app).post(path).set(headers()).send(body);

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__period", email: `${crypto.randomUUID()}@example.test` } })).id;
  otherId = (await prisma.user.create({ data: { name: "__period_other" } })).id;
  token = crypto.randomBytes(32).toString("hex");
  await prisma.gateSession.create({ data: { userId, tokenHash: crypto.createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 600000) } });
  fuelId = (await prisma.category.create({ data: { userId, name: "דלק בדיקה" } })).id;
  foreignCatId = (await prisma.category.create({ data: { userId: otherId, name: "זרה" } })).id;
  manualAprId = (await prisma.expense.create({ data: { userId, amount: 100, businessName: "תחנה", expenseDate: new Date("2026-04-01"), categoryId: fuelId } })).id;
  await prisma.expense.create({ data: { userId, amount: 40, businessName: "קפה", expenseDate: new Date("2026-11-30") } });
  await prisma.expense.create({ data: { userId, amount: 7, businessName: "אחרי הטווח", expenseDate: new Date("2026-12-04") } });
  bankExpId = (await prisma.expense.create({ data: { userId, amount: 500, businessName: "משיכה", expenseDate: new Date("2026-12-02"), source: "bank_import" } })).id;
  const account = await prisma.bankAccount.create({ data: { userId, bankName: "בנק בדיקה", accountName: "עו\"ש" } });
  bankTxId = (await prisma.bankTransaction.create({ data: { userId, bankAccountId: account.id, transactionDate: new Date("2026-12-02"), description: "משיכה", amount: 500, type: "withdrawal", resolution: "expense", linkedExpenseId: bankExpId } })).id;
  const imp = await prisma.creditImport.create({ data: { userId, fileName: "c", importMonth: 4, importYear: 2026, status: "confirmed" } });
  creditAprId = (await prisma.creditTransaction.create({ data: { userId, creditImportId: imp.id, businessName: "פז", amount: 200, transactionDate: new Date("2026-04-10"), billingDate: new Date("2026-04-10"), categoryId: fuelId } })).id;
  otherExpId = (await prisma.expense.create({ data: { userId: otherId, amount: 999, businessName: "זר", expenseDate: new Date("2026-05-05") } })).id;
  await prisma.income.createMany({ data: [
    { userId, type: "salary", amount: 9000, incomeDate: new Date("2026-04-09") },
    { userId, type: "salary", amount: 9100, incomeDate: new Date("2026-12-03") },
    { userId, type: "gift", amount: 50, incomeDate: new Date("2025-12-31") },
    { userId: otherId, type: "salary", amount: 1, incomeDate: new Date("2026-06-01") },
  ] });
});
afterAll(async () => { await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } }); await prisma.$disconnect(); });

describe("ledger periods", () => {
  it("an expense range overrides the selected month, keeps both ends inclusive, and filters categories across sources", async () => {
    const range = await get("/api/expenses/ledger?year=2026&month=12&from=2026-04-01&to=2026-12-03");
    expect(range.status).toBe(200);
    expect(range.body).toMatchObject({ filteredCount: 4, filteredTotal: 840, range: { kind: "range", from: "2026-04-01", to: "2026-12-03" } });
    const fuel = await get(`/api/expenses/ledger?year=2026&month=12&from=2026-04-01&to=2026-12-03&category=${fuelId}`);
    expect(fuel.body.items.map((r: { businessName: string }) => r.businessName).sort()).toEqual(["פז", "תחנה"]);
    const open = await get("/api/expenses/ledger?year=2026&month=12&from=2026-11-01");
    expect(open.body).toMatchObject({ filteredCount: 3, range: { kind: "range", from: "2026-11-01", to: null } });
    const year = await get("/api/expenses/ledger?year=2026&month=12&period=year");
    expect(year.body).toMatchObject({ filteredCount: 5, filteredTotal: 847, range: { kind: "year", from: "2026-01-01", to: "2026-12-31" } });
    const all = await get("/api/expenses/ledger?period=all");
    expect(all.body).toMatchObject({ filteredCount: 5, range: { kind: "all", from: null, to: null } });
    expect(all.body.items.map((r: { businessName: string }) => r.businessName)).not.toContain("זר");
    expect((await get("/api/expenses/ledger?from=2026-12-03&to=2026-04-01")).status).toBe(400);
  });

  it("an income range uses the same semantics", async () => {
    const range = await get("/api/incomes/ledger?year=2026&month=12&from=2026-04-01&to=2026-12-03");
    expect(range.body).toMatchObject({ filteredCount: 2, filteredTotal: 18100, range: { kind: "range", from: "2026-04-01", to: "2026-12-03" } });
    const all = await get("/api/incomes/ledger?period=all");
    expect(all.body).toMatchObject({ filteredCount: 3, filteredTotal: 18150 });
    const year = await get("/api/incomes/ledger?year=2025&month=3&period=year");
    expect(year.body).toMatchObject({ filteredCount: 1, range: { kind: "year", from: "2025-01-01", to: "2025-12-31" } });
    expect((await get("/api/incomes/ledger?from=2026-05-01&to=2026-04-01")).status).toBe(400);
  });

  it("creates a category inline, and reassigns manual, bank and card rows only on her confirmation", async () => {
    const created = await post("/api/categories", { name: "  רכב חדש " , type: "expense" });
    expect(created.status).toBe(201);
    expect((await post("/api/categories", { name: "רכב חדש", type: "expense" })).status).toBe(409);
    const catId = created.body.id as number;
    const items = [{ source: "expense", id: manualAprId }, { source: "expense", id: bankExpId }, { source: "credit", id: creditAprId }];
    expect((await post("/api/categories/assign", { items, categoryId: catId })).status).toBe(400);
    expect((await post("/api/categories/assign", { items: [{ source: "expense", id: otherExpId }], categoryId: catId, confirm: true })).status).toBe(404);
    expect((await post("/api/categories/assign", { items, categoryId: foreignCatId, confirm: true })).status).toBe(400);
    const done = await post("/api/categories/assign", { items, categoryId: catId, confirm: true });
    expect(done.body).toMatchObject({ assigned: 3, rule: null });
    expect((await prisma.expense.findUnique({ where: { id: bankExpId } }))?.categoryId).toBe(catId);
    expect((await prisma.bankTransaction.findUnique({ where: { id: bankTxId } }))?.categoryId).toBe(catId);
    expect((await prisma.creditTransaction.findUnique({ where: { id: creditAprId } }))?.categoryId).toBe(catId);
    expect((await prisma.expense.findUnique({ where: { id: otherExpId } }))?.categoryId).toBeNull();
    expect(await prisma.categoryRule.count({ where: { userId } })).toBe(0);
    const withRule = await post("/api/categories/assign", { items: [{ source: "credit", id: creditAprId }], categoryId: catId, confirm: true, rule: { keyword: "פז" } });
    expect(withRule.body.rule).toMatchObject({ keyword: "פז", categoryId: catId });
    expect((await prisma.expense.findFirst({ where: { userId, businessName: "קפה" } }))?.categoryId).toBeNull();
  });
});
