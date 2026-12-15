/**
 * DRY RUN ONLY — writes nothing. For one user, re-reads each confirmed card statement's own file, finds a card
 * loan the way a new import does (findCardLoans), and prints the type changes and their effect on spending and
 * on coming charges. Applying them is a separate, approved step.
 *
 *   npx ts-node -T src/database/cardLoanDryRun.script.ts <userId>
 */
import { readFile } from "node:fs/promises";
import { prisma } from "../config/database";
import { documentStorage } from "../modules/documents/documentStorage.service";
import { findCardLoans, isChargedType, isSpendingType, parseCreditFile } from "../modules/credit/creditParser.service";
import { planCardLoanChanges } from "../modules/credit/cardLoan";
import { businessDate } from "../utils/date.utils";

async function main() {
  const userId = Number(process.argv[2]);
  if (!Number.isInteger(userId) || userId <= 0) throw new Error("usage: cardLoanDryRun.script.ts <userId>");
  const today = businessDate();
  const sessions = await prisma.importSession.findMany({ where: { userId, kind: "credit", status: { in: ["review", "completed"] } }, orderBy: { createdAt: "asc" } });
  console.log(`DRY RUN — nothing is written. user=${userId} today=${today} credit sessions=${sessions.length}`);
  for (const session of sessions) {
    const creditImportId = (session.result as { creditImportId?: number } | null)?.creditImportId;
    const credit = creditImportId ? await prisma.creditImport.findFirst({ where: { id: creditImportId, userId } }) : null;
    if (!credit) { console.log(`session ${session.id.slice(0, 8)}: no credit import of this user — skipped`);continue; }
    const path = documentStorage.resolve(session.storagePath);
    const buffer = path ? await readFile(path).catch(() => null) : null;
    if (!buffer) { console.log(`import ${credit.id}: source file not available — skipped, nothing inferred`);continue; }
    const loans = findCardLoans(parseCreditFile(buffer));
    const rows = await prisma.creditTransaction.findMany({ where: { userId, creditImportId: credit.id }, include: { importRow: { select: { rowNumber: true } } }, orderBy: { id: "asc" } });
    const plan = planCardLoanChanges(userId, rows.map((r) => ({ id: r.id, userId: r.userId, rowNumber: r.importRow?.rowNumber ?? null, transactionType: r.transactionType })), loans);
    console.log(`import ${credit.id} (${credit.status}): rows=${rows.length} loan proceeds=${loans.proceeds.length} repayments=${loans.repayments.length} planned changes=${plan.length}`);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const spending = new Map<string, { before: number; after: number }>();
    let comingBefore = 0;let comingAfter = 0;
    for (const r of rows) {
      const to = plan.find((p) => p.id === r.id)?.to ?? r.transactionType;
      const month = r.billingDate.toISOString().slice(0, 7);
      const entry = spending.get(month) ?? { before: 0, after: 0 };
      if (credit.status === "confirmed" && isSpendingType(r.transactionType)) entry.before += Number(r.amount);
      if (credit.status === "confirmed" && isSpendingType(to)) entry.after += Number(r.amount);
      spending.set(month, entry);
      const coming = credit.status === "confirmed" && r.chargeDate !== null && r.chargeDate.toISOString().slice(0, 10) >= today;
      if (coming && isChargedType(r.transactionType)) comingBefore += Number(r.amount);
      if (coming && isChargedType(to)) comingAfter += Number(r.amount);
    }
    for (const p of plan) {
      const r = byId.get(p.id)!;
      console.log(`  #${p.id} row ${r.importRow?.rowNumber} ${p.from} -> ${p.to} amount=${Number(r.amount)} purchase=${r.billingDate.toISOString().slice(0, 10)} charge=${r.chargeDate?.toISOString().slice(0, 10) ?? "none"}`);
    }
    for (const [month, { before, after }] of [...spending].sort()) if (Math.abs(before - after) > 0.004) console.log(`  spending ${month}: ${before.toFixed(2)} -> ${after.toFixed(2)}`);
    console.log(`  coming charges from ${today}: ${comingBefore.toFixed(2)} -> ${comingAfter.toFixed(2)}`);
  }
}

main()
  .catch((error) => { console.error(error instanceof Error ? error.message : error);process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
