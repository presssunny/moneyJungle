import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { afterAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { bankService } from "../bank/bank.service";
import { reconciliationService } from "../bank/reconciliation.service";
import { creditService } from "../credit/credit.service";
import { parseCreditFile } from "../credit/creditParser.service";
import { walletService } from "../credit/wallet.service";
import { documentStorage } from "../documents/documentStorage.service";
import { expensesService } from "../expenses/expenses.service";
import { cardIdentity, extractCardIdentifiers } from "./cardIdentity.service";
import { cycleFingerprint, invalidateBrokenSettlements, withSettlementGuard } from "./settlementGuard.service";

// C2 — card identity and data integrity. Planned tests 3 and 4 of the C milestone. Both write synthetic users (and
// test 3 rolls the C2 schema back and forward), so they run only with C2_ISOLATED=1 on a database that is not the
// live one (port 3307 refused). CARD_SETTLEMENT_ENABLED stays off throughout: nothing here depends on it.

const url = new URL(process.env.DATABASE_URL ?? "mysql://none@127.0.0.1:1/none");
const isolated = process.env.C2_ISOLATED === "1" && url.port !== "3307";
const MIGRATION = "20261210090000_card_identity_integrity";
/** creditParser.service.ts before C2: the parser is not touched, byte for byte. */
const PARSER_SHA256 = "daf3501c268da62bf5559a759cd20e2200f3d2d1164ffe76c9ef10c8e5a47c0b";
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const serial = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000 + 25_569;
const users: number[] = [];
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
});

const plain = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
const rows = async (sql: string): Promise<Array<Record<string, unknown>>> => plain(await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(sql));
/** Count + checksum of every column of every table (ids included): what "unchanged" means here. */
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
async function newUser(name: string) {
  const id = (await prisma.user.create({ data: { name, email: `${crypto.randomUUID()}@example.test` } })).id;
  users.push(id);
  return id;
}
function book(sheet: unknown[][]): Buffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet), "עסקאות");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}
/** The real single-card layout (B8): a title naming a card, a wallet-token column, no card column. */
const singleCard = (tag: string, titleDigits = "3704", extra = false) => book([
  [`פירוט עסקאות לבדיקה לחשבון בנק בדיקה #5700 לכרטיס ויזה ${titleDigits}`],
  [],
  ["תאריך עסקה", "שם בית עסק", "סכום חיוב", "מועד חיוב", "מזהה כרטיס בארנק דיגילטי", "סוג עסקה", "הערות"],
  [serial("2026-10-01"), `סופר ${tag}`, 600, serial("2026-10-15"), "7788", "רגילה", ""],
  [serial("2026-10-03"), `מסעדה ${tag}`, 400, serial("2026-10-15"), "", "רגילה", ""],
  [serial("2026-10-05"), `רהיט ${tag}`, 320, null, "7788", "תשלומים", "תשלום 2 מתוך 3"],
  ...(extra ? [[serial("2026-10-07"), `קפה ${tag}`, 25, serial("2026-10-15"), "7788", "רגילה", ""]] : []),
]);
/** A multi-card layout: a "כרטיס" column per row beside the wallet token. */
const multiCard = () => book([
  ["תאריך עסקה", "שם בית עסק", "סכום חיוב", "מועד חיוב", "כרטיס", "מזהה כרטיס בארנק דיגיטלי"],
  [serial("2026-10-02"), "דלק רב", 150, serial("2026-10-10"), "ויזה 1111", "5566"],
  [serial("2026-10-04"), "ספרים רב", 90, serial("2026-10-10"), "ויזה 2222", ""],
  [serial("2026-10-06"), "פארם רב", 60, serial("2026-10-10"), "ויזה 1111", ""],
]);
interface RowFields { transactionDate: Date; chargeDate: Date | null; businessName: string; amount: number; paymentCount: number; installmentNumber: number | null; transactionType: string }
const fields = (r: RowFields) => ({
  transactionDate: r.transactionDate.toISOString(), chargeDate: r.chargeDate?.toISOString() ?? null, businessName: r.businessName,
  amount: Number(r.amount), paymentCount: r.paymentCount, installmentNumber: r.installmentNumber, transactionType: r.transactionType,
});
const byKey = (a: { kind: string; value: string }, b: { kind: string; value: string }) => `${a.kind}|${a.value}`.localeCompare(`${b.kind}|${b.value}`);
const importOf = async (userId: number, fileName: string) => (await prisma.creditImport.findFirstOrThrow({ where: { userId, fileName } })).id;
const storedRows = async (creditImportId: number) => (await prisma.creditTransaction.findMany({ where: { creditImportId }, orderBy: { id: "asc" } })).map((t) => fields({ ...t, amount: Number(t.amount) }));
const rollback = (extraEnv: Record<string, string> = {}) => {
  const script = path.resolve("prisma/rollbacks", `${MIGRATION}.rollback.sh`);
  try {
    return { status: 0, out: execFileSync("bash", [script, `-h${url.hostname}`, `-P${url.port}`, `-u${decodeURIComponent(url.username)}`], {
      env: { ...process.env, DB_NAME: url.pathname.slice(1), MYSQL_PWD: decodeURIComponent(url.password), ...extraEnv }, encoding: "utf8", stdio: "pipe" }) };
  } catch (error: unknown) {
    const e = plain(error);
    return { status: Number(e.status), out: `${String(e.stdout ?? "")}${String(e.stderr ?? "")}` };
  }
};
const nullable = async (table: string, column: string) => (await rows(`SELECT is_nullable v FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = '${table}' AND column_name = '${column}'`))[0]?.v;

it.skipIf(!isolated)("3: identifiers are read beside an untouched parser, kept apart by kind, stored as suggestions only; unknown digits and duplicates warn and never merge or correct a card", async () => {
  // (a) The parser itself is byte-for-byte the pre-C2 one.
  expect(crypto.createHash("sha256").update(readFileSync(path.resolve("src/modules/credit/creditParser.service.ts"))).digest("hex")).toBe(PARSER_SHA256);
  const before = await snapshot();

  // (b) Her real statement files: the identifier reader accepts every one, and reading identifiers changes nothing
  // the parser then reads from the same bytes (every row, every field, raw cells included).
  const docs = await prisma.document.findMany({ where: { linkedCreditImportId: { not: null }, storagePath: { not: null } }, select: { storagePath: true } });
  let files = 0;
  for (const doc of docs) {
    const stream = await documentStorage.openRead(doc.storagePath!);
    if (!stream) continue;
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const bytes = Buffer.concat(chunks);
    const parsedFirst = plain(parseCreditFile(bytes));
    const found = extractCardIdentifiers(bytes);
    expect(found.every((x) => ["physical_last4", "statement_title", "wallet_token"].includes(x.kind) && x.value.length > 0)).toBe(true);
    expect(plain(parseCreditFile(bytes))).toEqual(parsedFirst);
    files++;
  }
  expect(files).toBeGreaterThan(0);

  // (c) Kinds stay apart: the title's card is a statement_title (never physical), the account number is no card,
  // the wallet token is never read as the card column — by the extractor or by the parser.
  expect(extractCardIdentifiers(singleCard("x")).sort(byKey)).toEqual([
    { kind: "statement_title", value: "3704", source: "file_title", physical: null, rows: 0, sheets: ["עסקאות"] },
    { kind: "wallet_token", value: "7788", source: "file_column", physical: null, rows: 2, sheets: ["עסקאות"] },
  ]);
  expect(extractCardIdentifiers(multiCard()).sort(byKey)).toEqual([
    { kind: "physical_last4", value: "1111", source: "file_column", physical: "1111", rows: 2, sheets: ["עסקאות"] },
    { kind: "physical_last4", value: "2222", source: "file_column", physical: "2222", rows: 1, sheets: ["עסקאות"] },
    { kind: "wallet_token", value: "5566", source: "file_column", physical: "1111", rows: 1, sheets: ["עסקאות"] },
  ]);
  const single = parseCreditFile(singleCard("x"));
  expect(single.map((r) => "cardLabel" in r)).toEqual([false, false, false]);
  expect(parseCreditFile(multiCard()).map((r) => r.cardLastFour)).toEqual(["1111", "2222", "1111"]);

  // (d) An import stores exactly the parser's rows, and the file's identifiers as suggestions on the card it went to.
  const userId = await newUser("__c2_identity");
  const cardA = await prisma.creditCard.create({ data: { userId, name: "כרטיס א", issuer: "כאל", lastFour: "2349" } });
  await creditService.createImport(userId, "a1.xlsx", singleCard("א"), { cardId: cardA.id });
  const a1 = await importOf(userId, "a1.xlsx");
  expect(await storedRows(a1)).toEqual(parseCreditFile(singleCard("א")).map(fields));
  const ids = () => prisma.cardIdentifier.findMany({ where: { userId }, orderBy: { id: "asc" } });
  expect((await ids()).map((i) => ({ cardId: i.cardId, kind: i.kind, value: i.value, source: i.source, status: i.status }))).toEqual([
    { cardId: cardA.id, kind: "statement_title", value: "3704", source: "file_title", status: "suggested" },
    { cardId: cardA.id, kind: "wallet_token", value: "7788", source: "file_column", status: "suggested" },
  ]);
  expect(await prisma.creditCard.findUniqueOrThrow({ where: { id: cardA.id }, select: { lastFour: true, lastFourStatus: true } })).toEqual({ lastFour: "2349", lastFourStatus: "unverified" });
  expect(plain((await prisma.creditImport.findUniqueOrThrow({ where: { id: a1 } })).statementMeta)).toMatchObject({ version: 1, extraction: "ok" });

  // (e) Seen again: evidence and history grow, her decision (a rejection) stays, no second row.
  const wallet = (await ids())[1]!;
  await prisma.cardIdentifier.update({ where: { id: wallet.id }, data: { status: "rejected" } });
  await creditService.createImport(userId, "a2.xlsx", singleCard("א", "3704", true), { cardId: cardA.id });
  const a2 = await importOf(userId, "a2.xlsx");
  expect(await prisma.creditTransaction.count({ where: { creditImportId: a2 } })).toBe(1);
  const again = await ids();
  expect(again).toHaveLength(2);
  expect(again[1]!.status).toBe("rejected");
  expect(plain(again[0]!.evidence).imports).toEqual([a1, a2]);
  expect(plain(again[0]!.history).map((h: { action: string }) => h.action)).toEqual(["extracted", "seen"]);

  // (f) Unknown digits: a card without them is kept as unknown, and a file naming digits never fills them in.
  const unknown = await walletService.create(userId, { name: "כרטיס ללא ספרות", issuer: "כאל", lastFour: null });
  expect([unknown.lastFour, unknown.lastFourStatus]).toEqual([null, "unknown"]);
  await creditService.createImport(userId, "m.xlsx", multiCard(), { cardMap: { "1111": cardA.id, "2222": unknown.id } });
  expect(await prisma.creditCard.findUniqueOrThrow({ where: { id: unknown.id }, select: { lastFour: true, lastFourStatus: true } })).toEqual({ lastFour: null, lastFourStatus: "unknown" });
  const m = await importOf(userId, "m.xlsx");
  expect((await prisma.creditTransaction.findMany({ where: { creditImportId: m }, orderBy: { id: "asc" } })).map((t) => t.cardId)).toEqual([cardA.id, unknown.id, cardA.id]);
  await creditService.createImport(userId, "n.xlsx", singleCard("ללא", "4444"));

  // (g) Duplicates warn and never merge: a second card with the same typed digits and the same title.
  const cardB = await prisma.creditCard.create({ data: { userId, name: "כרטיס ב", issuer: "כאל", lastFour: "2349" } });
  await creditService.createImport(userId, "b.xlsx", singleCard("ב"), { cardId: cardB.id });
  const view = await cardIdentity.overview(userId);
  expect(view.available).toBe(true);
  expect(view.warnings).toEqual(expect.arrayContaining([
    { type: "duplicate_identifier", kind: "statement_title", value: "3704", cardIds: [cardA.id, cardB.id] },
    { type: "duplicate_last_four", value: "2349", cardIds: [cardA.id, cardB.id] },
    { type: "last_four_differs", kind: "statement_title", value: "3704", cardId: cardA.id, cardLastFour: "2349" },
    { type: "last_four_differs", kind: "physical_last4", value: "2222", cardId: unknown.id, cardLastFour: null },
    { type: "card_digits_unknown", cardId: unknown.id },
    expect.objectContaining({ type: "identifier_without_card", kind: "statement_title", value: "4444" }),
  ]));
  // The rejected wallet token on card A and the suggested one on card B are not a duplicate: hers was a rejection.
  expect(view.warnings.filter((w) => w.type === "duplicate_identifier" && w.kind === "wallet_token")).toEqual([]);
  expect(await prisma.creditCard.count({ where: { userId } })).toBe(3);
  expect((await prisma.creditTransaction.groupBy({ by: ["cardId"], where: { userId }, _count: { _all: true }, orderBy: { cardId: "asc" } })).map((g) => [g.cardId, g._count._all]))
    .toEqual([[null, 3], [cardA.id, 6], [cardB.id, 3], [unknown.id, 1]].sort((x, y) => (x[0] ?? -1) - (y[0] ?? -1)));

  // (h) Rollback never invents digits: it refuses while a card has none, then round-trips cleanly.
  const refused = rollback();
  expect(refused.status, refused.out).toBe(4);
  expect(refused.out).toContain("Nothing changed");
  expect(await nullable("credit_cards", "last_four")).toBe("YES");
  await prisma.user.deleteMany({ where: { id: userId } });
  expect(await snapshot()).toEqual(before);
  const done = rollback();
  expect(done.status, done.out).toBe(0);
  expect([await nullable("credit_cards", "last_four"), await nullable("card_identifiers", "card_id")]).toEqual(["NO", "NO"]);
  const run = (args: string[]) => execFileSync("npx", ["prisma", ...args], { env: { ...process.env, CHECKPOINT_DISABLE: "1" }, encoding: "utf8", stdio: "pipe" });
  run(["migrate", "deploy"]);
  run(["migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"]);
  expect([await nullable("credit_cards", "last_four"), await nullable("card_identifiers", "card_id")]).toEqual(["YES", "YES"]);
  expect(await snapshot()).toEqual(before);
}, 240_000);

/** One synthetic household with an approved, explained settlement match that holds: 600 + 400 cycle, 320 explained. */
async function household() {
  const userId = await newUser("__c2_guard");
  const lump = (await prisma.category.create({ data: { userId, name: "חיוב אשראי ללא פירוט", type: "expense" } })).id;
  const food = (await prisma.category.create({ data: { userId, name: "מזון", type: "expense" } })).id;
  const acct = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש" } })).id;
  const card = await prisma.creditCard.create({ data: { userId, name: "כרטיס בדיקה", issuer: "כאל", lastFour: "0000" } });
  const other = await prisma.creditCard.create({ data: { userId, name: "כרטיס אחר", issuer: "כאל", lastFour: "0001" } });
  const imp = await prisma.creditImport.create({ data: { userId, fileName: "c.xlsx", importMonth: 10, importYear: 2026, totalTransactions: 3, totalAmount: 1320, status: "confirmed", fileHash: crypto.randomUUID().replace(/-/g, "") } });
  const credit = (businessName: string, amount: number, chargeDate: Date | null) => prisma.creditTransaction.create({ data: {
    creditImportId: imp.id, userId, cardId: card.id, transactionDate: D("2026-10-01"), billingDate: D("2026-10-01"), chargeDate, businessName, amount, paymentCount: 1, transactionType: "regular" } });
  const c1 = await credit("סופר", 600, D("2026-10-15"));
  await credit("מסעדה", 400, D("2026-10-15"));
  const x = await credit("רהיט", 320, null);
  const fp = await cycleFingerprint(prisma, userId, card.id, D("2026-10-15"));
  expect(fp.total).toBe(1000);
  const settled = await prisma.expense.create({ data: { userId, categoryId: lump, amount: 1320, expenseDate: D("2026-10-15"), source: "bank_import" } });
  const kept = await prisma.expense.create({ data: { userId, categoryId: food, amount: 200, expenseDate: D("2026-10-20") } });
  const bankRow = await prisma.bankTransaction.create({ data: { userId, bankAccountId: acct, transactionDate: D("2026-10-15"), description: "כרטיסי אשראי לי - 0000", amount: 1320, type: "withdrawal", lineKind: "credit_card_payment", reconcileStatus: "excluded", resolution: "credit_card_settled", linkedExpenseId: settled.id } });
  const unrelated = await prisma.bankTransaction.create({ data: { userId, bankAccountId: acct, transactionDate: D("2026-10-16"), description: "משיכה", amount: 50, type: "withdrawal", lineKind: "standard", reconcileStatus: "done", resolution: "manual_excluded" } });
  const approved = { at: "2026-12-10T00:00:00.000Z", action: "approved", by: userId };
  const match = await prisma.cardSettlementMatch.create({ data: {
    userId, bankTransactionId: bankRow.id, cardId: card.id, chargeDate: D("2026-10-15"), cycleTotal: 1000, bankAmount: 1320, difference: 320,
    kind: "explained", cycleHash: fp.hash, status: "approved", activeBankKey: bankRow.id, activeCycleKey: `${card.id}|2026-10-15`, history: [approved], decidedAt: new Date(),
    explanations: { create: [{ userId, creditTransactionId: x.id, amount: 320, activeCreditKey: x.id }] },
  } });
  await prisma.expense.update({ where: { id: settled.id }, data: { settlementMatchId: match.id } });
  const identifier = await prisma.cardIdentifier.create({ data: { userId, cardId: card.id, kind: "physical_last4", value: "0000", source: "file_column", history: [{ action: "extracted" }] } });
  // It holds: the integrity pass leaves a sound match alone.
  expect(await invalidateBrokenSettlements(prisma, userId, "check")).toEqual({ stale: [], released: [] });
  return { userId, card, other, imp, c1, x, settled, kept, bankRow, unrelated, match, identifier, approved };
}
type Household = Awaited<ReturnType<typeof household>>;

/** Stale, keys released, the expense counted again, explanations and every earlier history entry kept. */
async function expectStale(h: Household, reason: string, problem: string) {
  const m = await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: h.match.id }, include: { explanations: true } });
  expect([m.status, m.activeBankKey, m.activeCycleKey, m.version], reason).toEqual(["stale", null, null, 1]);
  const history = plain(m.history);
  expect(history[0]).toEqual(h.approved);
  expect(history).toHaveLength(2);
  expect(history[1]).toMatchObject({ action: "stale", by: "system", reason, fromStatus: "approved", version: 1 });
  expect(history[1].problems, reason).toContain(problem);
  expect(m.explanations.map((x) => [Number(x.amount), x.activeCreditKey])).toEqual([[320, null]]);
  expect(await prisma.expense.count({ where: { settlementMatchId: h.match.id } })).toBe(0);
  return m;
}

it.skipIf(!isolated)("4: deleting or changing any row a match stands on makes it stale in the same transaction — keys released, the expense counted again, audit kept; unrelated changes and failed changes leave it alone", async () => {
  const before = await snapshot();

  // Bank line deleted (its expense stays): SET NULL leaves the match, the guard releases it.
  let h = await household();
  await bankService.removeTransaction(h.userId, h.bankRow.id);
  let m = await expectStale(h, "bank_row_deleted", "bank_row_missing");
  expect(m.bankTransactionId).toBeNull();
  expect(await prisma.expense.findUniqueOrThrow({ where: { id: h.settled.id }, select: { settlementMatchId: true } })).toEqual({ settlementMatchId: null });

  // Credit statement deleted: its cycle and its explaining row are gone; the explanation row and its amount stay.
  h = await household();
  await creditService.removeImport(h.userId, h.imp.id);
  m = await expectStale(h, "credit_import_deleted", "cycle_changed");
  expect(plain(m.history)[1].problems).toContain("explanation_row_missing");
  expect(m.explanations[0]!.creditTransactionId).toBeNull();

  // The hidden expense deleted, or re-priced (it keeps its id and counts again).
  h = await household();
  await expensesService.remove(h.userId, h.settled.id);
  await expectStale(h, "expense_deleted", "expense_missing");
  h = await household();
  await expensesService.update(h.userId, h.settled.id, { amount: 1300 });
  await expectStale(h, "expense_edited", "expense_amount_changed");
  expect(await prisma.expense.findUniqueOrThrow({ where: { id: h.settled.id }, select: { amount: true, settlementMatchId: true } })).toEqual({ amount: expect.anything(), settlementMatchId: null });

  // The bank line set aside by hand (its expense removed with it).
  h = await household();
  await reconciliationService.exclude(h.userId, h.bankRow.id);
  m = await expectStale(h, "bank_row_excluded", "bank_row_resolution");

  // A cycle row moved to another card.
  h = await household();
  await walletService.assignTransaction(h.userId, h.c1.id, h.other.id);
  await expectStale(h, "credit_row_reassigned", "cycle_changed");

  // The card deleted: the match and the card's identifiers stay, with their history, pointing at no card.
  h = await household();
  await withSettlementGuard(h.userId, "card_deleted", (db) => db.creditCard.delete({ where: { id: h.card.id } }));
  m = await expectStale(h, "card_deleted", "card_missing");
  expect(m.cardId).toBeNull();
  expect(plain(await prisma.cardIdentifier.findUniqueOrThrow({ where: { id: h.identifier.id }, select: { cardId: true, value: true, history: true } }))).toEqual({ cardId: null, value: "0000", history: [{ action: "extracted" }] });

  // A change that fails rolls back with its release: nothing is half-done.
  h = await household();
  await expect(withSettlementGuard(h.userId, "aborted", async (db) => { await db.bankTransaction.delete({ where: { id: h.bankRow.id } }); throw new Error("abort"); })).rejects.toThrow("abort");
  expect(await prisma.bankTransaction.count({ where: { id: h.bankRow.id } })).toBe(1);
  // Unrelated changes leave the match exactly as it was.
  await expensesService.remove(h.userId, h.kept.id);
  await bankService.removeTransaction(h.userId, h.unrelated.id);
  m = await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: h.match.id }, include: { explanations: true } });
  expect([m.status, m.activeBankKey, m.version, plain(m.history)]).toEqual(["approved", h.bankRow.id, 0, [h.approved]]);
  expect(await prisma.expense.findUniqueOrThrow({ where: { id: h.settled.id }, select: { settlementMatchId: true } })).toEqual({ settlementMatchId: h.match.id });

  // A match that is not approved but still holds keys and an exclusion is released, its status left as she set it.
  await prisma.cardSettlementMatch.update({ where: { id: h.match.id }, data: { status: "rejected" } });
  expect(await invalidateBrokenSettlements(prisma, h.userId, "check")).toEqual({ stale: [], released: [h.match.id] });
  m = await prisma.cardSettlementMatch.findUniqueOrThrow({ where: { id: h.match.id }, include: { explanations: true } });
  expect([m.status, m.activeBankKey, m.activeCycleKey, m.explanations[0]!.activeCreditKey]).toEqual(["rejected", null, null, null]);
  expect(plain(m.history).at(-1)).toMatchObject({ action: "released", fromStatus: "rejected" });
  expect(await prisma.expense.count({ where: { settlementMatchId: h.match.id } })).toBe(0);

  // Released keys are free: a new approved match may take the same bank line and cycle (one-to-one still holds).
  await prisma.cardSettlementMatch.create({ data: { userId: h.userId, bankTransactionId: h.bankRow.id, cardId: h.card.id, chargeDate: D("2026-10-15"), cycleTotal: 1000, bankAmount: 1320, difference: 320, kind: "explained", cycleHash: m.cycleHash, status: "approved", activeBankKey: h.bankRow.id, activeCycleKey: `${h.card.id}|2026-10-15` } });
  await expect(prisma.cardSettlementMatch.create({ data: { userId: h.userId, bankTransactionId: h.bankRow.id, cardId: h.card.id, chargeDate: D("2026-10-15"), cycleTotal: 1000, bankAmount: 1320, difference: 320, kind: "explained", cycleHash: m.cycleHash, status: "approved", activeBankKey: h.bankRow.id } })).rejects.toThrow();

  // Every synthetic row gone: every table, every id and every amount as before.
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  expect(await snapshot()).toEqual(before);
}, 240_000);
