import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../app";
import { prisma } from "../../config/database";
import { csrfForSession, sessionCookieName } from "../gate/sessionCookie";

// Synthetic only: an income takes only an income category of hers (or the system's); moving one carries its deposit along.
let userId: number, otherId: number, token: string, legacyId: number, bankIncomeId: number, bankTxId: number, otherIncomeId: number, expenseCatId: number, foreignCatId: number;
const headers = () => ({ Cookie: `${sessionCookieName}=${token}`, "X-CSRF-Token": csrfForSession(token), Origin: "http://localhost:5173" });
const get = (path: string) => request(app).get(path).set(headers());
const post = (path: string, body: object) => request(app).post(path).set(headers()).send(body);

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__inc_cat", email: `${crypto.randomUUID()}@example.test` } })).id;
  otherId = (await prisma.user.create({ data: { name: "__inc_cat_other", email: `${crypto.randomUUID()}@example.test` } })).id;
  token = crypto.randomBytes(32).toString("hex");
  await prisma.gateSession.create({ data: { userId, tokenHash: crypto.createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 600000) } });
  expenseCatId = (await prisma.category.create({ data: { userId, name: "הוצאה שלי", type: "expense" } })).id;
  foreignCatId = (await prisma.category.create({ data: { userId: otherId, name: "של אחרת", type: "income" } })).id;
  legacyId = (await prisma.income.create({ data: { userId, type: "salary", amount: 9000, incomeDate: new Date("2026-04-09") } })).id;
  bankIncomeId = (await prisma.income.create({ data: { userId, type: "business", amount: 1200, incomeDate: new Date("2026-11-20"), source: "bank_import" } })).id;
  const account = await prisma.bankAccount.create({ data: { userId, bankName: "בנק בדיקה", accountName: "עו\"ש" } });
  bankTxId = (await prisma.bankTransaction.create({ data: { userId, bankAccountId: account.id, transactionDate: new Date("2026-11-20"), description: "לקוח", amount: 1200, type: "deposit", resolution: "income", linkedIncomeId: bankIncomeId } })).id;
  otherIncomeId = (await prisma.income.create({ data: { userId: otherId, type: "salary", amount: 1, incomeDate: new Date("2026-06-01") } })).id;
});
afterAll(async () => { await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });await prisma.$disconnect(); });

describe("income categories", () => {
  it("keeps old incomes as they were, validates owner and type, and moves incomes with their deposit only on confirmation", async () => {
    // Backward compatible: an income from before the migration has no category and keeps its type.
    const before = await get("/api/incomes/ledger?period=all");
    expect(before.body.items.find((i: { id: number }) => i.id === legacyId)).toMatchObject({ type: "salary", categoryId: null, category: null });

    const cat = await post("/api/categories", { name: "עבודה צדדית", type: "income" });
    expect(cat.status).toBe(201);
    const catId = cat.body.id as number;
    expect((await post("/api/incomes", { amount: 300, type: "extra", incomeDate: "2026-05-02", categoryId: expenseCatId })).status).toBe(400);
    expect((await post("/api/incomes", { amount: 300, type: "extra", incomeDate: "2026-05-02", categoryId: foreignCatId })).status).toBe(400);
    const created = await post("/api/incomes", { amount: 300, type: "extra", incomeDate: "2026-05-02", categoryId: catId });
    expect(created.body).toMatchObject({ categoryId: catId, type: "extra" });

    const items = [{ source: "income", id: legacyId }, { source: "income", id: bankIncomeId }];
    expect((await post("/api/categories/assign", { items, categoryId: catId })).status).toBe(400);
    expect((await post("/api/categories/assign", { items, categoryId: expenseCatId, confirm: true })).status).toBe(400);
    expect((await post("/api/categories/assign", { items: [...items, { source: "expense", id: 1 }], categoryId: catId, confirm: true })).status).toBe(400);
    expect((await post("/api/categories/assign", { items: [{ source: "income", id: otherIncomeId }], categoryId: catId, confirm: true })).status).toBe(404);
    expect((await post("/api/categories/assign", { items, categoryId: catId, confirm: true })).body).toMatchObject({ assigned: 2, rule: null });
    expect((await prisma.bankTransaction.findUnique({ where: { id: bankTxId } }))).toMatchObject({ categoryId: catId, resolution: "income", linkedIncomeId: bankIncomeId });
    expect((await prisma.income.findUnique({ where: { id: legacyId } }))).toMatchObject({ categoryId: catId, type: "salary" });
    expect((await prisma.income.findUnique({ where: { id: otherIncomeId } }))?.categoryId).toBeNull();

    // The category filter spans the whole chosen range, not the selected month.
    const filtered = await get(`/api/incomes/ledger?year=2026&month=12&from=2026-04-01&to=2026-12-03&category=${catId}`);
    expect(filtered.body).toMatchObject({ filteredCount: 3, filteredTotal: 10500 });
    expect((await get("/api/incomes/ledger?period=all&uncat=1")).body.filteredCount).toBe(0);
  });
});
