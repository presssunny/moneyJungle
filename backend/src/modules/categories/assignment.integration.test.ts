import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import app from "../../app";
import { prisma } from "../../config/database";
import { reconciliationService } from "../bank/reconciliation.service";
import { creditService } from "../credit/credit.service";
import { csrfForSession, sessionCookieName } from "../gate/sessionCookie";
import { buildRuleCategorizer } from "./categorization.service";

// Synthetic only (M7.5b). One category move with the reach she picks: the chosen row, every matching past row of the
// same merchant (bank and card, any year), and an exact merchant rule for later imports — previewed, fingerprinted,
// never touching a row that may hold her own earlier choice unless she opts in, kept through the resolver, and undoable
// without overwriting anything she changed since.
let userId: number, otherId: number, token: string, otherToken: string, acct: number, catA: number, catB: number;
const ids: Record<string, number> = {};
const session = async (id: number) => { const t = crypto.randomBytes(32).toString("hex");
  await prisma.gateSession.create({ data: { userId: id, tokenHash: crypto.createHash("sha256").update(t).digest("hex"), expiresAt: new Date(Date.now() + 600000) } });return t; };
const as = (t: string) => ({ Cookie: `${sessionCookieName}=${t}`, "X-CSRF-Token": csrfForSession(t), Origin: "http://localhost:5173" });
const post = (path: string, body: unknown, t = token) => request(app).post(path).set(as(t)).send(body as object);

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__cat_assign", email: `${crypto.randomUUID()}@example.test` } })).id;
  otherId = (await prisma.user.create({ data: { name: "__cat_assign_other", email: `${crypto.randomUUID()}@example.test` } })).id;
  token = await session(userId);otherToken = await session(otherId);
  catA = (await prisma.category.create({ data: { userId, name: "סופר שלי", type: "expense" } })).id;
  catB = (await prisma.category.create({ data: { userId, name: "בחירה ידנית", type: "expense" } })).id;
  acct = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש" } })).id;
  const bankExpense = async (key: string, description: string, day: string, amount: number, categoryId: number | null, resolution = "expense") => {
    const e = await prisma.expense.create({ data: { userId, amount, categoryId, businessName: description, description, expenseDate: new Date(day), source: "bank_import" } });
    const b = await prisma.bankTransaction.create({ data: { userId, bankAccountId: acct, transactionDate: new Date(day), amount, type: "withdrawal", description, lineKind: "standard", reconcileStatus: "done", resolution, linkedExpenseId: e.id, categoryId } });
    ids[key] = e.id;ids[`${key}Bank`] = b.id;
  };
  await bankExpense("e1", "שופרסל דיל 123", "2025-03-01", 100, null);
  await bankExpense("e2", "שופרסל דיל 456", "2026-06-01", 200, null);
  await bankExpense("e3", "שופרסל אקספרס", "2026-06-02", 30, null); // another branch name — never matched by an exact rule
  await bankExpense("e4", "שופרסל דיל", "2026-07-01", 40, catB); // differs from any rule: possibly her own choice
  await bankExpense("e5", "שופרסל דיל ת\"א", "2026-07-02", 50, null); // a longer spelling — only an alias she approves
  await bankExpense("eF", "החזר הלוואה", "2026-07-03", 900, null, "debt_reduction");
  const imp = await prisma.creditImport.create({ data: { userId, fileName: "c.xlsx", importMonth: 11, importYear: 2024, status: "confirmed" } });
  const card = (businessName: string, day: string, amount: number, transactionType = "regular") => prisma.creditTransaction.create({ data: { userId, creditImportId: imp.id, transactionDate: new Date(day), billingDate: new Date(day), chargeDate: new Date(day), businessName, amount, transactionType } }).then((c) => c.id);
  ids.c1 = await card("שופרסל דיל", "2024-11-03", 70);
  ids.c2 = await card("שופרסל-דיל", "2025-01-04", 80);
  ids.cF = await card("שופרסל דיל", "2025-01-05", 15, "financing");
});
afterAll(async () => { await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });await prisma.$disconnect(); });

it("category assignment: four scopes, preview and fingerprint, aliases, manual protection, resolver, undo and isolation", async () => {
  const money = async () => JSON.stringify([await prisma.bankTransaction.findMany({ where: { userId }, select: { id: true, amount: true, transactionDate: true, description: true, resolution: true, lineKind: true }, orderBy: { id: "asc" } }),
    await prisma.creditTransaction.findMany({ where: { userId }, select: { id: true, amount: true, transactionDate: true, businessName: true, transactionType: true }, orderBy: { id: "asc" } }),
    (await prisma.expense.findMany({ where: { userId }, select: { amount: true, expenseDate: true } })).map((e) => `${e.amount}@${e.expenseDate.toISOString()}`).sort()]);
  const before = await money();
  const cat = async () => ({ e1: (await prisma.expense.findUnique({ where: { id: ids.e1! } }))?.categoryId, e2: (await prisma.expense.findUnique({ where: { id: ids.e2! } }))?.categoryId,
    e3: (await prisma.expense.findUnique({ where: { id: ids.e3! } }))?.categoryId, e4: (await prisma.expense.findUnique({ where: { id: ids.e4! } }))?.categoryId,
    e5: (await prisma.expense.findUnique({ where: { id: ids.e5! } }))?.categoryId, c1: (await prisma.creditTransaction.findUnique({ where: { id: ids.c1! } }))?.categoryId,
    c2: (await prisma.creditTransaction.findUnique({ where: { id: ids.c2! } }))?.categoryId, cF: (await prisma.creditTransaction.findUnique({ where: { id: ids.cF! } }))?.categoryId,
    b1: (await prisma.bankTransaction.findUnique({ where: { id: ids.e1Bank! } }))?.categoryId });
  const items = [{ source: "expense", id: ids.e1 }];

  // Preview (scope 4, the default in the UI): every matching past row across years and sources; the possibly-manual row waits.
  const p = (await post("/api/categories/assign/preview", { items, categoryId: catA, scope: "all" })).body;
  expect(p.historical).toMatchObject({ count: 3, amount: 350, bySource: { bank: { count: 1, amount: 200 }, credit: { count: 2, amount: 150 } } });
  expect(Object.keys(p.historical.byYear).sort()).toEqual(["2024", "2025", "2026"]);
  expect(p.manual).toMatchObject({ count: 1, amount: 40, included: false });
  expect(p.rules.create).toHaveLength(1);
  expect(p.aliasSuggestions.map((s: { name: string }) => s.name)).toEqual(["שופרסל דיל ת\"א"]);
  expect(p.applies).toMatchObject({ count: 4 });
  expect(await cat()).toMatchObject({ e1: null, e2: null, c1: null }); // a preview changes nothing
  expect((await post("/api/categories/assign/preview", { items, categoryId: catA, scope: "all", overrideManual: true })).body.manual.included).toBe(true);
  expect((await post("/api/categories/assign/preview", { items, categoryId: catA, scope: "historical" })).body.rules.create).toHaveLength(0);
  expect((await post("/api/categories/assign/preview", { items, categoryId: catA, scope: "future" })).body).toMatchObject({ historical: { count: 0 }, applies: { count: 1 }, rules: { create: [{ keyword: "שופרסל דיל 123" }] } });
  // A financial row is explained, not moved.
  const fin = (await post("/api/categories/assign/preview", { items: [{ source: "expense", id: ids.eF }], categoryId: catA, scope: "selected" })).body;
  expect(fin.ineligible).toHaveLength(1);
  expect((await post("/api/categories/assign", { items: [{ source: "expense", id: ids.eF }], categoryId: catA, scope: "selected", confirm: true })).status).toBe(409);

  // The alias joins only once she approves it; applying needs the fingerprint of exactly what she saw.
  const withAlias = (await post("/api/categories/assign/preview", { items, categoryId: catA, scope: "all", aliases: ["שופרסל דיל ת\"א"] })).body;
  expect(withAlias).toMatchObject({ historical: { count: 4 }, applies: { count: 5 } });
  expect(withAlias.rules.create).toHaveLength(2);
  expect((await post("/api/categories/assign", { items, categoryId: catA, scope: "all", aliases: ["שופרסל דיל ת\"א"], confirm: true })).status).toBe(409);
  expect((await post("/api/categories/assign", { items, categoryId: catA, scope: "all", confirm: true, fingerprint: withAlias.fingerprint })).status).toBe(409); // not what she saw
  const done = await post("/api/categories/assign", { items, categoryId: catA, scope: "all", aliases: ["שופרסל דיל ת\"א"], confirm: true, fingerprint: withAlias.fingerprint });
  expect(done.status).toBe(200);
  expect(done.body).toMatchObject({ assigned: 5, rules: { created: 2, updated: 0 } });
  expect(await cat()).toEqual({ e1: catA, e2: catA, e3: null, e4: catB, e5: catA, c1: catA, c2: catA, cF: null, b1: catA });
  expect(await prisma.categoryRule.count({ where: { userId, matchType: "exact", categoryId: catA } })).toBe(2);

  // Future imports: the exact merchant rule wins over the system rules, but never reaches another branch name.
  const categorize = await buildRuleCategorizer(userId);
  expect(categorize("שופרסל דיל 999")).toBe(catA);
  expect(categorize("שופרסל אקספרס")).not.toBe(catA);

  // Undo keeps what she changed since — even a later choice of the same category — and removes the batch's untouched rules.
  await creditService.updateTransaction(userId, ids.c2!, catA); // same category, chosen again later
  await creditService.updateTransaction(userId, ids.c1!, catB);
  const batches = (await request(app).get("/api/categories/assign/batches").set(as(token))).body;
  expect(batches[0]).toMatchObject({ batchId: done.body.batchId, status: "applied", count: 5, rules: 2 });
  expect((await post(`/api/categories/assign/batches/${done.body.batchId}/undo`, {}, otherToken)).status).toBe(404);
  const undo = await post(`/api/categories/assign/batches/${done.body.batchId}/undo`, {});
  expect(undo.body).toEqual({ restored: 3, kept: 2, rulesRemoved: 2, rulesRestored: 0, rulesKept: 0 });
  expect(await cat()).toEqual({ e1: null, e2: null, e3: null, e4: catB, e5: null, c1: catB, c2: catA, cF: null, b1: null });
  expect(await prisma.commitmentDecision.count({ where: { userId, eventKey: `category-manual:bank:${ids.e1Bank}` } })).toBe(0);
  expect((await post(`/api/categories/assign/batches/${done.body.batchId}/undo`, {})).status).toBe(409);
  expect((await request(app).get("/api/categories/assign/batches").set(as(token))).body[0].status).toBe("undone");

  // Every move and the undo left amounts, dates, descriptions and financial classifications exactly as they were.
  expect(await money()).toBe(before);

  // Scope 1 is a manual choice the resolver keeps even when it recreates the expense; a row without one follows the rules.
  expect((await post("/api/categories/assign", { items, categoryId: catA, scope: "selected", confirm: true })).body).toMatchObject({ assigned: 1, rules: { created: 0 } });
  expect((await post("/api/categories/rules", { keyword: "שופרסל", categoryId: catB })).status).toBe(201);
  for (const key of ["e1", "e2"]) {
    await prisma.bankTransaction.update({ where: { id: ids[`${key}Bank`]! }, data: { linkedExpenseId: null } });
    await prisma.expense.delete({ where: { id: ids[key]! } });
  }
  await reconciliationService.resolveAll(userId);
  const recreated = async (key: string) => { const b = await prisma.bankTransaction.findUniqueOrThrow({ where: { id: ids[`${key}Bank`]! } });
    return (await prisma.expense.findUniqueOrThrow({ where: { id: b.linkedExpenseId! } })).categoryId; };
  expect(await recreated("e1")).toBe(catA);
  expect(await recreated("e2")).toBe(catB);

  // Isolation: her rows and batches are invisible to another user.
  expect((await post("/api/categories/assign/preview", { items, categoryId: null, scope: "selected" }, otherToken)).status).toBe(404);
  expect((await request(app).get("/api/categories/assign/batches").set(as(otherToken))).body).toEqual([]);
});
