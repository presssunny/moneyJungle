import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { candidateSummary } from "./settlementCandidates";
import { baselineDifferences, captureBaseline, type Baseline } from "./settlementBaseline";
import { settlementStoreReady } from "./settlementGuard.service";
import { settlementEngine } from "./settlementEngine.service";

// C5.2 — planned test 12: the deployed database, read-only, right after migrate → generate → restart with the flag
// off. Runs only when asked (C5_VALIDATION=1) with the baseline captured just before the migration. It approves,
// rejects and writes nothing; the one approval it attempts must be refused by the switched-off feature.
const run = process.env.C5_VALIDATION === "1" && !!process.env.C5_BASELINE_PRE && !!process.env.C5_USER_ID;
const userId = Number(process.env.C5_USER_ID);
const expectedExact = Number(process.env.C5_EXPECTED_EXACT ?? "5");
const unresolvedMonths = (process.env.C5_UNRESOLVED_MONTHS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
afterAll(async () => { await prisma.$disconnect(); });

it.skipIf(!run)("12: deployed with the flag off — migrations in place, every record and figure unchanged, exact candidates offered for her review only, settled cycles not reused, verifyMoney clean", async () => {
  const applied = await prisma.$queryRawUnsafe<Array<{ migration_name: string }>>(
    "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL AND migration_name IN ('20261209150000_card_settlement_foundation','20261210090000_card_identity_integrity') ORDER BY 1");
  expect(applied.map((m) => m.migration_name)).toEqual(["20261209150000_card_settlement_foundation", "20261210090000_card_identity_integrity"]);
  expect(settlementStoreReady).toBe(true);
  expect(env.CARD_SETTLEMENT_ENABLED).toBe(false);

  // Every table digest (ids, amounts, classifications, budgets, plans, manual decisions) and month figure as before.
  const before = JSON.parse(readFileSync(process.env.C5_BASELINE_PRE!, "utf8")) as Baseline;
  const now = await captureBaseline();
  expect(baselineDifferences(before, now)).toEqual([]);
  expect(now.settlement).toEqual({ tablesExist: true, matches: 0, excludedExpenses: 0 });
  expect(JSON.stringify(now.figuresWithFlagOn)).toBe(JSON.stringify(now.figures));

  // What she will be offered: exactly the expected exact candidates; the named months stay differences only.
  const summary = await candidateSummary(userId);
  expect(summary.exact).toBe(expectedExact);
  expect(summary.exactTotal).toBe(Number(process.env.C5_EXPECTED_TOTAL ?? "13493.51"));
  for (const m of unresolvedMonths) {
    expect(summary.differingMonths, m).toContain(m);
    expect(summary.exactMonths, m).not.toContain(m);
  }
  expect(summary.exactMonths.filter((m) => /-0[78]$/.test(m))).toEqual([]);
  expect(summary.settledCycleReused).toBe(0);
  expect(summary.matches).toBe(0);

  // Switched off: an approval is refused before anything is written.
  const line = (await settlementEngine.suggestions(userId)).lines.find((l) => l.candidates.length > 0)!;
  const input = { bankTransactionId: line.bankTransactionId, cardId: line.candidates[0]!.cardId, chargeDate: line.candidates[0]!.chargeDate, explanationIds: [] };
  const preview = await settlementEngine.preview(userId, input);
  await expect(settlementEngine.approve(userId, input, preview.token, true)).rejects.toMatchObject({ statusCode: 403 });
  expect(await prisma.cardSettlementMatch.count()).toBe(0);

  // verifyMoney: every existing and new integrity check passes.
  const out = execFileSync(process.execPath, ["-r", "ts-node/register/transpile-only", "src/database/verifyMoney.script.ts"], { encoding: "utf8", env: process.env });
  expect(out.split("\n").filter((l) => l.startsWith("✗"))).toEqual([]);
  expect(out).toContain("התאמות חיובי אשראי תקינות");
}, 600_000);
