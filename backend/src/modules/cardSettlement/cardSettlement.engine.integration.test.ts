import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import app from "../../app";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { reconciliationService } from "../bank/reconciliation.service";
import { monthTotals, spentByCategory } from "../dashboard/dashboard.service";
import { expensesService } from "../expenses/expenses.service";
import { csrfForSession, sessionCookieName } from "../gate/sessionCookie";
import { reportsService } from "../reports/reports.service";
import { invalidateBrokenSettlements } from "./settlementGuard.service";
import { settlementEngine, type SettlementInput } from "./settlementEngine.service";

// C3 — the card-settlement engine and API. Planned tests 5–8 of the C milestone. Synthetic users only, on an
// isolated database (C3_ISOLATED=1, live port 3307 refused). The feature flag is switched on inside this process
// only, for these synthetic households, and switched off again afterwards; the live environment keeps it off.

const url = new URL(process.env.DATABASE_URL ?? "mysql://none@127.0.0.1:1/none");
const isolated = process.env.C3_ISOLATED === "1" && url.port !== "3307";
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const users: number[] = [];
const plain = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
const rows = async (sql: string): Promise<Array<Record<string, unknown>>> => plain(await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(sql));
async function snapshot() {
  const cols = await rows(`SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name <> '_prisma_migrations' ORDER BY table_name, ordinal_position`);
  const byTable = new Map<string, string[]>();
  for (const { t, c } of cols as Array<{ t: string; c: string }>) byTable.set(t, [...(byTable.get(t) ?? []), c]);
  const out: Record<string, unknown> = {};
  for (const [t, cs] of byTable) {
    const concat = cs.map((c) => `IFNULL(CAST(\`${c}\` AS CHAR), '\\\\N')`).join(", ");
    out[t] = (await rows(`SELECT COUNT(*) n, COALESCE(SUM(CRC32(CONCAT_WS('|', ${concat}))), 0) h FROM \`${t}\``))[0];
  }
  return out;
}
let baseline: Record<string, unknown> = {};
beforeAll(async () => {
  if (!isolated) return;
  baseline = await snapshot();
  env.CARD_SETTLEMENT_ENABLED = true;
});
afterAll(async () => {
  env.CARD_SETTLEMENT_ENABLED = false;
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
});

async function owner(name: string) {
  const userId = (await prisma.user.create({ data: { name, email: `${crypto.randomUUID()}@example.test` } })).id;
  users.push(userId);
  const token = crypto.randomBytes(32).toString("hex");
  await prisma.gateSession.create({ data: { userId, tokenHash: crypto.createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 3_600_000) } });
  return { userId, headers: { Cookie: `${sessionCookieName}=${token}`, "X-CSRF-Token": csrfForSession(token), Origin: "http://localhost:5173" } };
}

/**
 * One household with the B6 shape: a card cycle of 600 + 400 charged on 15/10, a 320 installment with no charge
 * date, and bank card debits each counted as a lump expense ("credit_card_unitemized") — the double count.
 */
async function household(name = "__c3_engine") {
  const o = await owner(name);
  const { userId } = o;
  const lump = (await prisma.category.create({ data: { userId, name: "חיוב אשראי ללא פירוט", type: "expense" } })).id;
  const food = (await prisma.category.create({ data: { userId, name: "מזון", type: "expense" } })).id;
  const acct = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש" } })).id;
  const card = await prisma.creditCard.create({ data: { userId, name: "ויזה כאל", issuer: "כאל", lastFour: "2349" } });
  const imp = await prisma.creditImport.create({ data: { userId, fileName: "c.xlsx", importMonth: 10, importYear: 2026, totalTransactions: 3, totalAmount: 1320, status: "confirmed", fileHash: crypto.randomUUID().replace(/-/g, "") } });
  // Credit rows count in the month of their billingDate (the attribution date): a row added later is billed in
  // December unless it belongs to October's figures, so the October deltas below stay exact.
  const credit = (businessName: string, amount: number, chargeDate: Date | null, cardId = card.id, billing = "2026-10-01") => prisma.creditTransaction.create({ data: {
    creditImportId: imp.id, userId, cardId, transactionDate: D(billing), billingDate: D(billing), chargeDate, businessName, amount, paymentCount: 1, transactionType: "regular" } });
  const line = async (date: string, amount: number, description = "כאל חיוב כרטיסי אשראי 3704") => {
    const expense = await prisma.expense.create({ data: { userId, categoryId: lump, amount, expenseDate: D(date), source: "bank_import", businessName: description } });
    const bank = await prisma.bankTransaction.create({ data: { userId, bankAccountId: acct, transactionDate: D(date), description, amount, type: "withdrawal", lineKind: "credit_card_payment", reconcileStatus: "done", resolution: "credit_card_unitemized", linkedExpenseId: expense.id } });
    return { bank, expense };
  };
  const c1 = await credit("סופר", 600, D("2026-10-15"));
  const c2 = await credit("מסעדה", 400, D("2026-10-15"));
  const x = await credit("רהיט — תשלום 2 מתוך 3", 320, null);
  const explained = await line("2026-10-17", 1320);
  const exact = await line("2026-10-16", 1000);
  await prisma.expense.create({ data: { userId, categoryId: food, amount: 200, expenseDate: D("2026-10-20") } });
  return { ...o, lump, food, acct, card, imp, credit, line, c1, c2, x, explained, exact };
}
type Household = Awaited<ReturnType<typeof household>>;
const input = (h: Household, bankTransactionId: number, chargeDate = "2026-10-15", explanationIds: number[] = []): SettlementInput => ({ bankTransactionId, cardId: h.card.id, chargeDate, explanationIds });
const figures = async (h: Household) => ({
  total: (await monthTotals(h.userId, 2026, 10)).expenseTotal,
  lump: (await spentByCategory(h.userId, 2026, 10)).get(h.lump) ?? 0,
  report: (await reportsService.monthly(h.userId, 2026, 10)).current.expenseTotal,
});
const ids = async (userId: number) => ({
  expenses: (await prisma.expense.findMany({ where: { userId }, select: { id: true, amount: true }, orderBy: { id: "asc" } })).map((e) => [e.id, Number(e.amount)]),
  bank: (await prisma.bankTransaction.findMany({ where: { userId }, select: { id: true, amount: true, linkedExpenseId: true }, orderBy: { id: "asc" } })).map((b) => [b.id, Number(b.amount), b.linkedExpenseId]),
  credit: (await prisma.creditTransaction.findMany({ where: { userId }, select: { id: true, amount: true, chargeDate: true, cardId: true }, orderBy: { id: "asc" } })).map((c) => [c.id, Number(c.amount), c.chargeDate?.toISOString() ?? null, c.cardId]),
});
const preview = (h: Household, body: SettlementInput) => request(app).post("/api/credit/settlements/preview").set(h.headers).send(body);
const approve = (h: Household, body: SettlementInput, token: string, consent: unknown = true) => request(app).post("/api/credit/settlements/approve").set(h.headers).send({ ...body, token, consent });
const status = async (error: Promise<unknown>) => { try { await error; return 0; } catch (e: unknown) { return Number(plain(e).statusCode ?? plain(e).status); } };

it.skipIf(!isolated)("5: the full lifecycle — suggest, preview, explicit approval, the lump stops counting with every row and id kept, revoke restores it exactly, approve again, reject", async () => {
  const h = await household();
  const before = await figures(h);
  const rowsBefore = await ids(h.userId);

  const s = await request(app).get("/api/credit/settlements/suggestions").set(h.headers);
  expect(s.status).toBe(200);
  const byBank = new Map<number, { candidates: Array<Record<string, unknown>>; unavailable: unknown[] }>(s.body.lines.map((l: { bankTransactionId: number }) => [l.bankTransactionId, l]));
  expect(byBank.get(h.exact.bank.id)?.candidates).toEqual([{ cardId: h.card.id, cardName: "ויזה כאל", cardLastFour: "2349", chargeDate: "2026-10-15", total: 1000, count: 2, dayGap: 1, companyNamed: true, contested: false }]);
  // 1,320 is not exact: nothing is suggested, and the 320 installment is never offered.
  expect(byBank.get(h.explained.bank.id)?.candidates).toEqual([]);

  const p = await preview(h, input(h, h.exact.bank.id));
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  expect(p.body).toMatchObject({ kind: "exact", difference: 0, expenseToExclude: { id: h.exact.expense.id, amount: 1000 }, cycle: { chargeDate: "2026-10-15", total: 1000, count: 2, dayGap: 1 }, bankTransaction: { card: { company: "cal", digits: "3704" } } });
  // No consent, no approval.
  expect((await approve(h, input(h, h.exact.bank.id), p.body.token, false)).status).toBe(400);
  expect(await prisma.cardSettlementMatch.count({ where: { userId: h.userId } })).toBe(0);

  const a = await approve(h, input(h, h.exact.bank.id), p.body.token);
  expect(a.status, JSON.stringify(a.body)).toBe(201);
  expect(a.body).toMatchObject({ status: "approved", version: 0, kind: "exact", difference: 0 });
  expect(await prisma.expense.findUniqueOrThrow({ where: { id: h.exact.expense.id }, select: { settlementMatchId: true } })).toEqual({ settlementMatchId: a.body.id });
  expect(await prisma.bankTransaction.findUniqueOrThrow({ where: { id: h.exact.bank.id }, select: { resolution: true, reconcileStatus: true, linkedExpenseId: true } }))
    .toEqual({ resolution: "credit_card_settled", reconcileStatus: "excluded", linkedExpenseId: h.exact.expense.id });
  expect(await ids(h.userId)).toEqual(rowsBefore);
  expect(await figures(h)).toEqual({ total: before.total - 1000, lump: before.lump - 1000, report: before.report - 1000 });
  expect(await invalidateBrokenSettlements(prisma, h.userId, "check")).toEqual({ stale: [], released: [] });
  const offered = (await request(app).get("/api/credit/settlements/suggestions").set(h.headers)).body.lines.map((l: { bankTransactionId: number }) => l.bankTransactionId);
  expect(offered).not.toContain(h.exact.bank.id);

  // Revoke: a stale version is refused; the right one restores every figure and the bank line's earlier meaning.
  expect((await request(app).post(`/api/credit/settlements/${a.body.id}/revoke`).set(h.headers).send({ version: 3 })).status).toBe(409);
  const r = await request(app).post(`/api/credit/settlements/${a.body.id}/revoke`).set(h.headers).send({ version: 0 });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(await figures(h)).toEqual(before);
  expect(await prisma.bankTransaction.findUniqueOrThrow({ where: { id: h.exact.bank.id }, select: { resolution: true, reconcileStatus: true, reconcileNote: true, linkedExpenseId: true } }))
    .toEqual({ resolution: "credit_card_unitemized", reconcileStatus: "done", reconcileNote: null, linkedExpenseId: h.exact.expense.id });
  expect(await ids(h.userId)).toEqual(rowsBefore);
  let m = await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: a.body.id } });
  expect([m.status, m.activeBankKey, m.activeCycleKey, m.version, plain(m.history).map((e: { action: string }) => e.action)]).toEqual(["revoked", null, null, 1, ["approved", "revoked"]]);

  // Reversible: the same pairing can be approved again and revoked again.
  const p2 = await preview(h, input(h, h.exact.bank.id));
  const a2 = await approve(h, input(h, h.exact.bank.id), p2.body.token);
  expect(a2.status).toBe(201);
  expect((await figures(h)).total).toBe(before.total - 1000);
  expect((await request(app).post(`/api/credit/settlements/${a2.body.id}/revoke`).set(h.headers).send({ version: 0 })).status).toBe(200);
  expect(await figures(h)).toEqual(before);

  // Reject: recorded, nothing else changes, and the pairing is not offered again while the rows stay the same.
  const p3 = await preview(h, input(h, h.exact.bank.id));
  const rej = await request(app).post("/api/credit/settlements/reject").set(h.headers).send({ ...input(h, h.exact.bank.id), token: p3.body.token });
  expect(rej.status, JSON.stringify(rej.body)).toBe(201);
  expect(await figures(h)).toEqual(before);
  expect(await ids(h.userId)).toEqual(rowsBefore);
  const after = (await request(app).get("/api/credit/settlements/suggestions").set(h.headers)).body.lines.find((l: { bankTransactionId: number }) => l.bankTransactionId === h.exact.bank.id);
  expect(after.candidates).toEqual([]);
  expect(after.unavailable).toEqual([expect.objectContaining({ chargeDate: "2026-10-15", reason: "rejected_by_her" })]);
  const list = (await request(app).get("/api/credit/settlements").set(h.headers)).body;
  expect(list.map((x: { status: string }) => x.status)).toEqual(["revoked", "revoked", "rejected"]);
  m = await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: rej.body.id } });
  expect([m.activeBankKey, m.activeCycleKey]).toEqual([null, null]);
  await prisma.user.deleteMany({ where: { id: h.userId } });
}, 120_000);

it.skipIf(!isolated)("6: one-to-one — a contested cycle goes to one approval only, concurrent approvals cannot both win, occupied or already-settled cycles and other card companies are unavailable", async () => {
  const h = await household();
  const rival = await h.line("2026-10-14", 1000);
  const s = (await settlementEngine.suggestions(h.userId)).lines;
  for (const id of [h.exact.bank.id, rival.bank.id]) expect(s.find((l) => l.bankTransactionId === id)?.candidates.map((c) => [c.chargeDate, c.contested])).toEqual([["2026-10-15", true]]);

  // Both previewed, both approved at once: exactly one wins, the other is refused and changes nothing.
  const [pa, pb] = await Promise.all([settlementEngine.preview(h.userId, input(h, h.exact.bank.id)), settlementEngine.preview(h.userId, input(h, rival.bank.id))]);
  const results = await Promise.allSettled([
    settlementEngine.approve(h.userId, input(h, h.exact.bank.id), pa.token, true),
    settlementEngine.approve(h.userId, input(h, rival.bank.id), pb.token, true),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  const lost = results.find((r) => r.status === "rejected");
  expect(lost && lost.status === "rejected" ? Number(plain(lost.reason).statusCode) : 0).toBe(409);
  expect(await prisma.cardSettlementMatch.count({ where: { userId: h.userId, status: "approved" } })).toBe(1);
  expect(await prisma.expense.count({ where: { userId: h.userId, settlementMatchId: { not: null } } })).toBe(1);
  const winner = (await prisma.cardSettlementMatch.findFirstOrThrow({ where: { userId: h.userId, status: "approved" } }));
  const loserId = winner.bankTransactionId === h.exact.bank.id ? rival.bank.id : h.exact.bank.id;

  // The held cycle is unavailable to the other line; the held line cannot take another cycle.
  expect(await status(settlementEngine.preview(h.userId, input(h, loserId)))).toBe(409);
  const loserLine = (await settlementEngine.suggestions(h.userId)).lines.find((l) => l.bankTransactionId === loserId)!;
  expect([loserLine.candidates, loserLine.unavailable.map((u) => u.reason)]).toEqual([[], ["cycle_matched"]]);
  await h.credit("ספרים", 1000, D("2026-10-13"));
  expect(await status(settlementEngine.preview(h.userId, input(h, winner.bankTransactionId!, "2026-10-13")))).toBe(409);

  // Two revokes of the same version: one succeeds; then the released cycle is free for the other line.
  const revokes = await Promise.allSettled([settlementEngine.revoke(h.userId, winner.id, 0), settlementEngine.revoke(h.userId, winner.id, 0)]);
  expect(revokes.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  const again = await settlementEngine.preview(h.userId, input(h, loserId));
  expect((await settlementEngine.approve(h.userId, input(h, loserId), again.token, true)).status).toBe("approved");

  // A cycle the resolver already settled against another bank line is not available.
  await h.credit("חשמל", 700, D("2026-11-15"));
  await prisma.bankTransaction.create({ data: { userId: h.userId, bankAccountId: h.acct, transactionDate: D("2026-11-15"), description: "כאל חיוב כרטיסי אשראי", amount: 700, type: "withdrawal", lineKind: "credit_card_payment", reconcileStatus: "excluded", resolution: "credit_card_settled" } });
  const lumpNov = await h.line("2026-11-16", 700);
  const nov = (await settlementEngine.suggestions(h.userId)).lines.find((l) => l.bankTransactionId === lumpNov.bank.id)!;
  expect([nov.candidates, nov.unavailable.map((u) => [u.chargeDate, u.reason])]).toEqual([[], [["2026-11-15", "cycle_settled_by_bank_row"]]]);
  expect(await status(settlementEngine.preview(h.userId, input(h, lumpNov.bank.id, "2026-11-15")))).toBe(409);

  // Another card company is never a candidate, and cannot be previewed.
  const max = await prisma.creditCard.create({ data: { userId: h.userId, name: "מקס", issuer: "מקס", lastFour: "5555" } });
  await h.credit("ביגוד", 450, D("2026-12-10"), max.id);
  const dec = await h.line("2026-12-10", 450);
  expect((await settlementEngine.suggestions(h.userId)).lines.find((l) => l.bankTransactionId === dec.bank.id)?.candidates).toEqual([]);
  expect(await status(settlementEngine.preview(h.userId, { bankTransactionId: dec.bank.id, cardId: max.id, chargeDate: "2026-12-10", explanationIds: [] }))).toBe(400);
  await prisma.user.deleteMany({ where: { id: h.userId } });
}, 120_000);

it.skipIf(!isolated)("7: a difference is excluded only when rows she picks explain it to the agora; an installment without a billing date is never allocated for her and never twice", async () => {
  const h = await household();
  const reason = async (body: SettlementInput) => { try { await settlementEngine.preview(h.userId, body); return "ok"; } catch (e: unknown) { const x = plain(e); return `${x.statusCode}`; } };

  // No explanation: the 320 difference is refused.
  await expect(settlementEngine.preview(h.userId, input(h, h.explained.bank.id))).rejects.toThrow(/320.*אינו מוסבר/);
  const y = await h.credit("שורה בלי מועד", 300, null, h.card.id, "2026-12-01");
  const dated = await h.credit("שורה עם מועד", 320, D("2026-11-01"), h.card.id, "2026-12-01");
  const other = await prisma.creditCard.create({ data: { userId: h.userId, name: "כאל שני", issuer: "כאל", lastFour: "7777" } });
  const foreignCard = await h.credit("כרטיס אחר", 320, null, other.id, "2026-12-01");
  const stranger = await household("__c3_stranger");
  const before = await figures(h);
  const creditBefore = (await ids(h.userId)).credit;
  expect(await reason(input(h, h.explained.bank.id, "2026-10-15", [y.id]))).toBe("400"); // 300 ≠ 320
  expect(await reason(input(h, h.explained.bank.id, "2026-10-15", [dated.id]))).toBe("400"); // has its own charge date
  expect(await reason(input(h, h.explained.bank.id, "2026-10-15", [foreignCard.id]))).toBe("400"); // another card
  expect(await reason(input(h, h.explained.bank.id, "2026-10-15", [stranger.x.id]))).toBe("404"); // not hers
  expect(await reason(input(h, h.explained.bank.id, "2026-10-15", [h.x.id, h.x.id]))).toBe("400"); // twice
  expect(await reason(input(h, h.exact.bank.id, "2026-10-15", [y.id]))).toBe("400"); // nothing to explain
  // Not even a suggestion carries an explanation: they are hers to pick.
  expect(JSON.stringify(await settlementEngine.suggestions(h.userId))).not.toContain("explanation");

  // She picks the 320 installment herself: explained, approved; the installment row itself is untouched.
  const p = await settlementEngine.preview(h.userId, input(h, h.explained.bank.id, "2026-10-15", [h.x.id]));
  expect([p.kind, p.difference, p.explanations]).toEqual(["explained", 320, [{ id: h.x.id, businessName: "רהיט — תשלום 2 מתוך 3", amount: 320 }]]);
  const a = await settlementEngine.approve(h.userId, input(h, h.explained.bank.id, "2026-10-15", [h.x.id]), p.token, true);
  expect(a).toMatchObject({ status: "approved", kind: "explained", difference: 320 });
  expect((await prisma.cardSettlementExplanation.findMany({ where: { matchId: a.id } })).map((x) => [x.creditTransactionId, Number(x.amount), x.activeCreditKey])).toEqual([[h.x.id, 320, h.x.id]]);
  expect((await ids(h.userId)).credit.filter((c) => creditBefore.some((b) => b[0] === c[0]))).toEqual(creditBefore);
  expect((await figures(h)).total).toBe(before.total - 1320);

  // The same installment cannot explain a second debit.
  await h.credit("דלק", 1000, D("2026-12-15"), h.card.id, "2026-12-01");
  const second = await h.line("2026-12-16", 1320);
  expect(await status(settlementEngine.preview(h.userId, input(h, second.bank.id, "2026-12-15", [h.x.id])))).toBe(409);

  // Once the installment gains a charge date it belongs to a cycle: the match no longer holds and releases at once.
  await prisma.creditTransaction.update({ where: { id: h.x.id }, data: { chargeDate: D("2026-11-15") } });
  expect(await invalidateBrokenSettlements(prisma, h.userId, "check")).toEqual({ stale: [a.id], released: [] });
  expect(plain((await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: a.id } })).history).at(-1).problems).toContain("explanation_row_changed");
  expect(await figures(h)).toEqual(before);
  await prisma.user.deleteMany({ where: { id: { in: [h.userId, stranger.userId] } } });
}, 120_000);

it.skipIf(!isolated)("8: the resolver leaves an approved match alone; a changed row releases it atomically with the bank line restored; stale or foreign tokens, other users and the off switch are refused", async () => {
  const h = await household();
  // The second debit (1,320 on 17/10) gets its own cycle: 700 + 300 charged on 19/10, independent of the 15/10 cycle
  // the first debit holds (one-to-one would — rightly — refuse to share it). Billed in December, so October's
  // figures below stay exact; the 320 installment explains the difference.
  const own = "2026-10-19";
  await h.credit("ביגוד", 700, D(own), h.card.id, "2026-12-01");
  await h.credit("ספרים", 300, D(own), h.card.id, "2026-12-01");
  const before = await figures(h);
  const p = await settlementEngine.preview(h.userId, input(h, h.exact.bank.id));
  const a = await settlementEngine.approve(h.userId, input(h, h.exact.bank.id), p.token, true);
  const held = await prisma.bankTransaction.findUniqueOrThrow({ where: { id: h.exact.bank.id } });

  // A full resolver pass: the held line and its excluded expense are exactly as approved.
  await reconciliationService.resolveAll(h.userId);
  expect(await prisma.bankTransaction.findUniqueOrThrow({ where: { id: h.exact.bank.id } })).toEqual(held);
  const m0 = await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: a.id } });
  expect([m0.status, m0.version, m0.activeBankKey]).toEqual(["approved", 0, h.exact.bank.id]);
  expect(await prisma.expense.findUniqueOrThrow({ where: { id: h.exact.expense.id }, select: { settlementMatchId: true, amount: true } })).toEqual({ settlementMatchId: a.id, amount: expect.anything() });

  // Stale tokens: a row touched after the preview, a tampered token, another owner's token.
  const second = input(h, h.explained.bank.id, own, [h.x.id]);
  const pe = await settlementEngine.preview(h.userId, second);
  expect([pe.kind, pe.difference, pe.cycle]).toEqual(["explained", 320, { chargeDate: own, total: 1000, count: 2, dayGap: -2 }]);
  // A state the preview bound (the line's review status) changes after it was shown: its token no longer holds.
  await prisma.bankTransaction.update({ where: { id: h.explained.bank.id }, data: { reconcileStatus: "needs_review" } });
  expect(await status(settlementEngine.approve(h.userId, second, pe.token, true))).toBe(409);
  const fresh = await settlementEngine.preview(h.userId, second);
  const tampered = `${fresh.token.slice(0, -1)}${fresh.token.endsWith("0") ? "1" : "0"}`;
  expect(await status(settlementEngine.approve(h.userId, second, tampered, true))).toBe(409);
  const b = await household("__c3_other");
  const pb = await settlementEngine.preview(b.userId, input(b, b.explained.bank.id, "2026-10-15", [b.x.id]));
  expect(await status(settlementEngine.approve(h.userId, second, pb.token, true))).toBe(409);
  expect(await prisma.cardSettlementMatch.count({ where: { userId: h.userId } })).toBe(1);

  // Expiry under a controlled clock: only Date.now (what the token reads) is moved, for one call, then restored.
  const realNow = Date.now.bind(Date);
  const at = async (offsetMs: number, run: () => Promise<unknown>) => {
    const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offsetMs);
    try { return await run(); } finally { clock.mockRestore(); }
  };
  const fifteen = 15 * 60_000;
  expect(await at(fifteen + 1_000, () => status(settlementEngine.approve(h.userId, second, fresh.token, true)))).toBe(409); // expired
  expect(await at(-60_000, () => status(settlementEngine.approve(h.userId, second, fresh.token, true)))).toBe(409); // issued "in the future"
  expect(Date.now()).toBeGreaterThan(Number(fresh.token.split(".")[1])); // the real clock is back
  expect(await prisma.cardSettlementMatch.count({ where: { userId: h.userId } })).toBe(1);
  // Still inside the window, the same token is accepted: the refusals above were the clock, nothing else.
  const a2 = await at(fifteen - 60_000, () => settlementEngine.approve(h.userId, second, fresh.token, true));
  expect(a2).toMatchObject({ status: "approved", kind: "explained", difference: 320 });
  const a2id = (await prisma.cardSettlementMatch.findFirstOrThrow({ where: { userId: h.userId, bankTransactionId: h.explained.bank.id, status: "approved" } })).id;
  const held2 = await prisma.bankTransaction.findUniqueOrThrow({ where: { id: h.explained.bank.id } });
  expect(await prisma.cardSettlementMatch.count({ where: { userId: h.userId } })).toBe(2);
  expect((await figures(h)).total).toBe(before.total - 1000 - 1320);

  // Authorization: no session; another owner cannot see, preview or revoke her rows or matches.
  expect((await request(app).get("/api/credit/settlements/suggestions")).status).toBe(401);
  expect((await preview(b, input(h, h.explained.bank.id))).status).toBe(404);
  expect((await request(app).post(`/api/credit/settlements/${a.id}/revoke`).set(b.headers).send({ version: 0 })).status).toBe(404);
  expect((await request(app).get("/api/credit/settlements").set(b.headers)).body).toEqual([]);
  expect((await request(app).get("/api/credit/settlements/suggestions").set(b.headers)).body.lines.map((l: { bankTransactionId: number }) => l.bankTransactionId).sort())
    .toEqual([b.explained.bank.id, b.exact.bank.id].sort());

  // Switched off: no approval or rejection is accepted and nothing is written — a revoke stays possible.
  env.CARD_SETTLEMENT_ENABLED = false;
  const pOff = await settlementEngine.preview(b.userId, input(b, b.exact.bank.id));
  expect((await approve(b, input(b, b.exact.bank.id), pOff.token)).status).toBe(403);
  expect((await request(app).post("/api/credit/settlements/reject").set(b.headers).send({ ...input(b, b.exact.bank.id), token: pOff.token })).status).toBe(403);
  expect(await prisma.cardSettlementMatch.count({ where: { userId: b.userId } })).toBe(0);
  env.CARD_SETTLEMENT_ENABLED = true;

  // The excluded expense re-priced: in the same transaction the match goes stale, the expense counts again and the
  // bank line regains its earlier meaning; the history keeps both entries. A resolver pass then treats it as before.
  await expensesService.update(h.userId, h.exact.expense.id, { amount: 990 });
  const m1 = await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: a.id } });
  expect([m1.status, m1.activeBankKey, m1.activeCycleKey, plain(m1.history).map((e: { action: string }) => e.action)]).toEqual(["stale", null, null, ["approved", "stale"]]);
  expect(plain(m1.history)[1].problems).toContain("expense_amount_changed");
  // Audit history: the approval entry is kept as written, the stale entry says who, why and from what.
  expect(plain(m1.history)[0]).toMatchObject({ action: "approved", by: h.userId, consent: true, expenseId: h.exact.expense.id, explanationIds: [],
    before: { resolution: "credit_card_unitemized", reconcileStatus: "done", reconcileNote: null } });
  expect(plain(m1.history)[1]).toMatchObject({ action: "stale", by: "system", reason: "expense_edited", fromStatus: "approved", version: 1 });
  expect(m1.version).toBe(1);
  expect(await prisma.bankTransaction.findUniqueOrThrow({ where: { id: h.exact.bank.id }, select: { resolution: true, reconcileStatus: true, reconcileNote: true } })).toEqual({ resolution: "credit_card_unitemized", reconcileStatus: "done", reconcileNote: null });
  expect(await prisma.expense.findUniqueOrThrow({ where: { id: h.exact.expense.id }, select: { settlementMatchId: true } })).toEqual({ settlementMatchId: null });
  // Only the broken match was released: the second match, whose rows did not change, still holds.
  const m2 = await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: a2id } });
  expect([m2.status, m2.version, m2.activeBankKey, m2.activeCycleKey, plain(m2.history).map((e: { action: string }) => e.action)]).toEqual(["approved", 0, h.explained.bank.id, `${h.card.id}|${own}`, ["approved"]]);
  expect(await prisma.bankTransaction.findUniqueOrThrow({ where: { id: h.explained.bank.id } })).toEqual(held2);
  expect((await figures(h)).total).toBe(before.total - 10 - 1320);
  await reconciliationService.resolveAll(h.userId);
  expect(await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: a.id }, select: { status: true, version: true } })).toEqual({ status: "stale", version: 1 });
  expect(await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: a2id }, select: { status: true, version: true } })).toEqual({ status: "approved", version: 0 });
  expect(await prisma.bankTransaction.findUniqueOrThrow({ where: { id: h.explained.bank.id } })).toEqual(held2);
  expect(await invalidateBrokenSettlements(prisma, h.userId, "check")).toEqual({ stale: [], released: [] });

  // Every synthetic row gone: every table, id and amount as before tests 5–8.
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  expect(await snapshot()).toEqual(baseline);
}, 180_000);
