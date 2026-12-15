import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { budgetSuggestion } from "../budgets/budgetSuggestion.service";
import { crmRepository } from "../crm/crm.repository";
import { dashboardRepository } from "../dashboard/dashboard.repository";
import { monthTotals, spentByCategory } from "../dashboard/dashboard.service";
import { expensesService } from "../expenses/expenses.service";
import { expenseLedgerQuerySchema } from "../expenses/expenses.validation";
import { reportsService } from "../reports/reports.service";

// C1 — credit card reconciliation foundation. Planned tests 1 and 2 of the C milestone.
// Test 1 drops and re-creates schema objects, so it runs only when C1_MIGRATION_TEST=1 on a database that is not the
// live one (port 3307 refused). Test 2 reads the existing data as-is and adds only synthetic users it deletes.

const MIGRATION = "20261209150000_card_settlement_foundation";
const C1_TABLES = new Set(["card_identifiers", "card_settlement_matches", "card_settlement_explanations"]);
const C1_COLUMNS = new Set(["expenses.settlement_match_id", "credit_cards.last_four_status", "credit_imports.statement_meta"]);
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);
const url = new URL(process.env.DATABASE_URL ?? "mysql://none@127.0.0.1:1/none");
const destructiveAllowed = process.env.C1_MIGRATION_TEST === "1" && url.port !== "3307";
const users: number[] = [];
afterAll(async () => {
  env.CARD_SETTLEMENT_ENABLED = false;
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
});

const plain = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
const rows = async (sql: string): Promise<Array<Record<string, unknown>>> => plain(await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(sql));
const count = async (sql: string) => Number((await rows(sql))[0]?.n);

/** Count + checksum of every ORIGINAL (pre-C1) column of every table: the C1 objects themselves are left out. */
async function originalSnapshot() {
  const cols = await rows(`SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema = DATABASE() ORDER BY table_name, ordinal_position`);
  const byTable = new Map<string, string[]>();
  for (const { t, c } of cols as Array<{ t: string; c: string }>) {
    if (t === "_prisma_migrations" || C1_TABLES.has(t) || C1_COLUMNS.has(`${t}.${c}`)) continue;
    byTable.set(t, [...(byTable.get(t) ?? []), c]);
  }
  const out: Record<string, unknown> = {};
  for (const [t, cs] of byTable) {
    const concat = cs.map((c) => `IFNULL(CAST(\`${c}\` AS CHAR), '\\\\N')`).join(", ");
    out[t] = (await rows(`SELECT COUNT(*) n, COALESCE(SUM(CRC32(CONCAT_WS('|', ${concat}))), 0) h FROM \`${t}\``))[0];
  }
  return out;
}
const c1Objects = async () => ({
  tables: (await rows(`SELECT table_name t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('card_identifiers','card_settlement_matches','card_settlement_explanations') ORDER BY 1`)).map((r) => r.t),
  columns: (await rows(`SELECT CONCAT(table_name,'.',column_name) c FROM information_schema.columns WHERE table_schema = DATABASE() AND CONCAT(table_name,'.',column_name) IN ('expenses.settlement_match_id','credit_cards.last_four_status','credit_imports.statement_meta') ORDER BY 1`)).map((r) => r.c),
  migration: await count(`SELECT COUNT(*) n FROM _prisma_migrations WHERE migration_name = '${MIGRATION}' AND finished_at IS NOT NULL`),
});

/** One synthetic household with a bank card debit, its derived expense and one approved settlement match. */
async function settledHousehold() {
  const userId = (await prisma.user.create({ data: { name: "__c1_settlement", email: `${crypto.randomUUID()}@example.test` } })).id;
  users.push(userId);
  const food = (await prisma.category.create({ data: { userId, name: "מזון", type: "expense" } })).id;
  const lump = (await prisma.category.create({ data: { userId, name: "חיוב אשראי ללא פירוט", type: "expense" } })).id;
  const acct = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו\"ש" } })).id;
  await prisma.bankStatementImport.create({ data: { userId, bankAccountId: acct, fileName: "s.xlsx", fileHash: crypto.randomUUID().replace(/-/g, ""), coverageFrom: D("2026-09-01"), coverageTo: D("2026-11-30") } });
  const card = await prisma.creditCard.create({ data: { userId, name: "כרטיס בדיקה", issuer: "כאל", lastFour: "0000" } });
  const settledExpense = await prisma.expense.create({ data: { userId, categoryId: lump, amount: 1000, expenseDate: D("2026-10-15"), source: "bank_import" } });
  const kept = await prisma.expense.create({ data: { userId, categoryId: food, amount: 200, expenseDate: D("2026-10-20") } });
  const bankRow = await prisma.bankTransaction.create({ data: { userId, bankAccountId: acct, transactionDate: D("2026-10-15"), description: "כרטיסי אשראי לי - 9999", amount: 1000, type: "withdrawal", lineKind: "credit_card_payment", reconcileStatus: "excluded", resolution: "credit_card_settled", linkedExpenseId: settledExpense.id } });
  const match = await prisma.cardSettlementMatch.create({ data: {
    userId, bankTransactionId: bankRow.id, cardId: card.id, chargeDate: D("2026-10-15"), cycleTotal: 1000, bankAmount: 1000, difference: 0,
    kind: "exact", cycleHash: "a".repeat(64), status: "approved", activeBankKey: bankRow.id, activeCycleKey: `${card.id}|2026-10-15`,
    history: [{ at: "2026-12-09T00:00:00.000Z", action: "approved", by: userId }], decidedAt: new Date(),
  } });
  await prisma.expense.update({ where: { id: settledExpense.id }, data: { settlementMatchId: match.id } });
  const identifier = await prisma.cardIdentifier.create({ data: { userId, cardId: card.id, kind: "bank_payment_ref", value: "9999", source: "bank_line", history: [{ action: "suggested" }] } });
  return { userId, food, lump, card, settledExpense, kept, bankRow, match, identifier };
}

it.skipIf(!destructiveAllowed)("1: the C1 migration adds only empty objects, rolls back with its audit archived first and no data lost, and re-applies without drift", async () => {
  // Applied state: every new object present, every value at its neutral default — nothing changed by the migration.
  expect(await c1Objects()).toEqual({ tables: [...C1_TABLES].sort(), columns: [...C1_COLUMNS].sort(), migration: 1 });
  expect(await count(`SELECT COUNT(*) n FROM expenses WHERE settlement_match_id IS NOT NULL`)).toBe(0);
  expect(await count(`SELECT COUNT(*) n FROM credit_cards WHERE last_four_status <> 'unverified'`)).toBe(0);
  expect(await count(`SELECT COUNT(*) n FROM credit_imports WHERE statement_meta IS NOT NULL`)).toBe(0);
  for (const t of C1_TABLES) expect(await count(`SELECT COUNT(*) n FROM ${t}`)).toBe(0);
  const pristine = await originalSnapshot();

  // A decision with history, an identifier and an exclusion exist when the rollback runs.
  const h = await settledHousehold();
  const seeded = await originalSnapshot();
  const cardsBefore = await rows(`SELECT id, last_four FROM credit_cards ORDER BY id`);

  const archiveRoot = mkdtempSync(path.join(os.tmpdir(), "c1-archive-"));
  try {
    const script = path.resolve("prisma/rollbacks", `${MIGRATION}.rollback.sh`);
    const out = execFileSync("bash", [script, `-h${url.hostname}`, `-P${url.port}`, `-u${decodeURIComponent(url.username)}`], {
      env: { ...process.env, ARCHIVE_DIR: archiveRoot, DB_NAME: url.pathname.slice(1), MYSQL_PWD: decodeURIComponent(url.password) },
      encoding: "utf8",
    });
    expect(out).toMatch(/rolled back/);
    const [dir] = readdirSync(archiveRoot);
    const archive = path.join(archiveRoot, dir!);
    expect(statSync(archive).mode & 0o077).toBe(0);
    const tables = readFileSync(path.join(archive, "tables.sql"), "utf8");
    // The audit left the database only after it was written elsewhere: the decision with its history, the identifier, the exclusion.
    expect(tables).toMatch(new RegExp(`INSERT INTO \`card_settlement_matches\` VALUES \\(${h.match.id},.*approved`));
    expect(tables).toMatch(/action\\?"\s*:\s*\\?"approved/);
    expect(tables).toMatch(new RegExp(`INSERT INTO \`card_identifiers\` VALUES \\(${h.identifier.id},`));
    expect(readFileSync(path.join(archive, "expense-exclusions.tsv"), "utf8").trim()).toBe(`${h.settledExpense.id}\t${h.match.id}`);
    expect(readFileSync(path.join(archive, "SHA256SUMS"), "utf8")).toMatch(/tables\.sql/);
  } finally {
    rmSync(archiveRoot, { recursive: true, force: true });
  }

  // Rolled back: only the C1 objects are gone; every original row, id and value — card digits included — is untouched.
  expect(await c1Objects()).toEqual({ tables: [], columns: [], migration: 0 });
  expect(await originalSnapshot()).toEqual(seeded);
  expect(await rows(`SELECT id, last_four FROM credit_cards ORDER BY id`)).toEqual(cardsBefore);
  expect(await count(`SELECT COUNT(*) n FROM expenses WHERE id = ${h.settledExpense.id} AND amount = 1000`)).toBe(1);

  // Re-applied: the same migration, no drift between database and schema, data still identical.
  const run = (args: string[]) => execFileSync("npx", ["prisma", ...args], { env: { ...process.env, CHECKPOINT_DISABLE: "1" }, encoding: "utf8", stdio: "pipe" });
  run(["migrate", "deploy"]);
  run(["migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"]);
  expect(await c1Objects()).toEqual({ tables: [...C1_TABLES].sort(), columns: [...C1_COLUMNS].sort(), migration: 1 });
  expect(await originalSnapshot()).toEqual(seeded);

  await prisma.user.delete({ where: { id: h.userId } });
  users.splice(users.indexOf(h.userId), 1);
  expect(await originalSnapshot()).toEqual(pristine);
}, 240_000);

/** Every `prisma.expense` read in src/modules, with the argument text of the call. */
function expenseReads() {
  const root = path.resolve("src/modules");
  const files: string[] = [];
  const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) files.push(p); } };
  walk(root);
  const out: Array<{ file: string; args: string; counted: boolean }> = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const re = /prisma\.expense\.(aggregate|groupBy|findMany|findFirst|findUnique|count)\(/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      let depth = 1; let i = m.index + m[0].length;
      for (; i < text.length && depth > 0; i++) { if (text[i] === "(") depth++; else if (text[i] === ")") depth--; }
      const args = text.slice(m.index + m[0].length, i - 1);
      // A shared `expenseWhere` counts when its own declaration is built from the predicate.
      const viaWhere = /\bexpenseWhere\b/.test(args) && /expenseWhere[^;]*countedExpense/s.test(text);
      out.push({ file: path.relative(root, file).replace(/\\/g, "/"), args, counted: args.includes("countedExpense") || viaWhere });
    }
  }
  return out;
}
/**
 * Reads that deliberately see every row, settled ones included. None of them produces a money figure; hiding a
 * settled row from any of them would break a lookup, a dedupe or a presence check instead of fixing a total.
 */
const NOT_MONEY_FIGURES: Record<string, number> = {
  // (1) manual cash rows to pair with ATM withdrawals: source "manual" is never bank-derived, so never settled;
  // (2) the rows the user picked by id for a classification, which must load even when settled.
  "bank/outgoingClassification.service.ts": 2,
  // amounts of the rows a rule already links by id, to validate the rule against its own links.
  "bank/outgoingRules.ts": 1,
  // the resolver's existing linked record for a bank row, by id; a settled expense is still that row's link.
  "bank/reconciliation.service.ts": 1,
  // categorization by id (two pickers, two bank-link lookups): a settled row keeps its category.
  "categories/assignment.service.ts": 4,
  // (1) last activity time per user; (2) the admin's record list. Neither is a total.
  "crm/crm.repository.ts": 2,
  // date of the user's first record: data presence, not an amount.
  "dashboard/achievements.service.ts": 1,
  // which days have any data at all.
  "dashboard/dataAvailability.service.ts": 1,
  // findById: opening, editing or deleting one record must work for a settled row too.
  "expenses/expenses.repository.ts": 1,
  // the page's rows, loaded by ids that were already taken from the counted keys.
  "expenses/expenses.service.ts": 1,
  // (1) the records under duplicate review, by id; (2) before restoring a removed record, whether its id is
  // occupied. A settled expense still occupies its id, so filtering it would allow a restore onto a taken id.
  "householdAssistant/duplicateReview.service.ts": 2,
  // manual rows only (source "manual", no import row): never bank-derived, so never settled.
  "householdAssistant/duplicateScan.service.ts": 1,
  // whether an import's expenses still exist (lifecycle), not an amount.
  "imports/importLifecycle.service.ts": 1,
  // dedupe against every stored row: hiding a settled row would re-import it as a new, counted expense.
  "imports/importRows.service.ts": 1,
  // the same dedupe on the import path.
  "imports/imports.service.ts": 1,
  // (1) whether any record exists; (2) the data-version fingerprint, which must change when any row changes.
  "journey/coverage.service.ts": 2,
  // whether the user has any record (presence).
  "journey/journey.routes.ts": 1,
  // free-text search: the user must still be able to find a settled row.
  "search/search.service.ts": 1,
};

it("2: one predicate decides which expenses count — identical with no approved match, the excluded row skipped in every money figure, every other read pinned", async () => {
  // (a) Every expense read in the modules is either counted or a named non-figure read; nothing new slips in unreviewed.
  const reads = expenseReads();
  const uncounted: Record<string, number> = {};
  for (const r of reads.filter((x) => !x.counted)) uncounted[r.file] = (uncounted[r.file] ?? 0) + 1;
  expect(uncounted).toEqual(NOT_MONEY_FIGURES);
  expect(reads.filter((x) => x.counted).map((x) => x.file).sort()).toEqual([
    "alerts/alertsScanner.service.ts", "budgets/budgetSuggestion.service.ts", "crm/crm.repository.ts",
    "dashboard/achievements.service.ts", "dashboard/achievements.service.ts", "dashboard/dashboard.repository.ts",
    "dashboard/dashboard.repository.ts", "dashboard/dashboard.repository.ts", "dashboard/insights.service.ts",
    "expenses/expenses.repository.ts", "expenses/expenses.service.ts", "expenses/expenses.service.ts",
    "journey/checkin.service.ts", "journey/metrics.service.ts", "journey/metrics.service.ts", "journey/review.service.ts",
    "reports/reports.service.ts",
  ]);

  // (b) The existing data, untouched: with no approved match, turning the feature on changes no figure at all.
  const owner = await prisma.user.findFirst({ where: { name: { not: { startsWith: "__" } } }, orderBy: { id: "desc" }, select: { id: true } });
  if (owner) {
    const months = Array.from({ length: 13 }, (_, i) => { const d = new Date(Date.UTC(2025, 11 + i, 1)); return [d.getUTCFullYear(), d.getUTCMonth() + 1] as const; });
    const figures = async () => {
      const out: unknown[] = [];
      for (const [y, m] of months) {
        out.push(await monthTotals(owner.id, y, m), [...(await spentByCategory(owner.id, y, m)).entries()].sort(), await reportsService.monthly(owner.id, y, m));
        const ledger = await expensesService.ledger(owner.id, y, m, expenseLedgerQuerySchema.parse({ pageSize: 100 }));
        out.push(ledger.monthTotal, ledger.monthCount, ledger.filteredCount, ledger.filteredTotal);
      }
      out.push(await budgetSuggestion(owner.id, { basis: 6, today: "2026-12-09" }), await dashboardRepository.recentExpenses(owner.id, 20));
      return JSON.stringify(plain(out));
    };
    env.CARD_SETTLEMENT_ENABLED = false;
    const off = await figures();
    env.CARD_SETTLEMENT_ENABLED = true;
    const on = await figures();
    env.CARD_SETTLEMENT_ENABLED = false;
    expect(on).toBe(off);
  }

  // (c) One approved match: its expense keeps its row and id, and every money figure skips it — only when enabled.
  const h = await settledHousehold();
  const view = async () => {
    const ledger = await expensesService.ledger(h.userId, 2026, 10, expenseLedgerQuerySchema.parse({}));
    const advice = await budgetSuggestion(h.userId, { basis: 3, today: "2026-12-09" });
    const october = advice.lines.flatMap((l) => l.series).filter((s) => s.month === "2026-10").reduce((s, x) => s + (x.amount ?? 0), 0);
    return {
      total: (await monthTotals(h.userId, 2026, 10)).expenseTotal,
      lump: (await spentByCategory(h.userId, 2026, 10)).get(h.lump) ?? 0,
      report: (await reportsService.monthly(h.userId, 2026, 10)).current.expenseTotal,
      ledger: [ledger.monthTotal, ledger.monthCount, ledger.filteredCount, ledger.filteredTotal, ledger.items.length],
      recent: (await dashboardRepository.recentExpenses(h.userId, 10)).map((e) => e.id).sort((a, b) => a - b),
      crm: Number((await crmRepository.sumExpenseByUser()).find((g) => g.userId === h.userId)?._sum.amount ?? 0),
      october,
    };
  };
  env.CARD_SETTLEMENT_ENABLED = false;
  const before = await view();
  expect(before).toMatchObject({ total: 1200, lump: 1000, report: 1200, ledger: [1200, 2, 2, 1200, 2], crm: 1200, october: 1200 });
  expect(before.recent).toEqual([h.settledExpense.id, h.kept.id].sort((a, b) => a - b));
  env.CARD_SETTLEMENT_ENABLED = true;
  const after = await view();
  env.CARD_SETTLEMENT_ENABLED = false;
  expect(after).toMatchObject({ total: 200, lump: 0, report: 200, ledger: [200, 1, 1, 200, 1], crm: 200, october: 200 });
  expect(after.recent).toEqual([h.kept.id]);
  // Nothing was deleted or rewritten: the excluded expense, its bank row and its link are all still there.
  expect(await prisma.expense.findUnique({ where: { id: h.settledExpense.id }, select: { amount: true, settlementMatchId: true } })).toMatchObject({ settlementMatchId: h.match.id });
  expect(await prisma.bankTransaction.findUnique({ where: { id: h.bankRow.id }, select: { linkedExpenseId: true } })).toEqual({ linkedExpenseId: h.settledExpense.id });
  expect(await view()).toEqual(before);
}, 240_000);
