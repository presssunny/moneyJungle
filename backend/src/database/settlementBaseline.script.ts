import { readFileSync, writeFileSync } from "node:fs";
import { prisma } from "../config/database";
import { baselineDifferences, captureBaseline, type Baseline } from "../modules/cardSettlement/settlementBaseline";

/**
 * C5, read-only: capture the financial baseline to a file (mode 600 — it holds her figures) and, given a second file,
 * report what differs from it. Prints counts and names only, never amounts.
 *
 *   npx ts-node -T src/database/settlementBaseline.script.ts OUT.json [COMPARE_WITH.json]
 */
async function main() {
  const [out, compare] = process.argv.slice(2);
  if (!out) throw new Error("usage: settlementBaseline.script.ts OUT.json [COMPARE_WITH.json]");
  const now = await captureBaseline();
  writeFileSync(out, JSON.stringify(now), { mode: 0o600 });
  const rows = Object.entries(now.tables).map(([t, v]) => `${t}=${v.count}`).join(" ");
  console.log(`baseline: ${rows} · month figures=${Object.keys(now.figures).length} · C1 tables=${now.settlement.tablesExist ? "yes" : "no"} matches=${now.settlement.matches} excluded=${now.settlement.excludedExpenses}`);
  if (now.figuresWithFlagOn) {
    const same = JSON.stringify(now.figuresWithFlagOn) === JSON.stringify(now.figures);
    console.log(`figures with the flag switched on (in this process only): ${same ? "IDENTICAL to flag off" : "DIFFER from flag off"}`);
  }
  if (compare) {
    const before = JSON.parse(readFileSync(compare, "utf8")) as Baseline;
    const diff = baselineDifferences(before, now);
    console.log(diff.length ? `DIFFERS from ${compare}: ${diff.length} item(s): ${diff.slice(0, 20).join(", ")}` : `IDENTICAL to ${compare} (every table digest and month figure)`);
    if (diff.length) process.exitCode = 2;
  }
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; }).finally(() => prisma.$disconnect());
