import { prisma } from "../config/database";
import { candidateSummary } from "../modules/cardSettlement/settlementCandidates";

/**
 * C5, read-only: per owner, what the settlement screen would offer after the deployment — counts and months only.
 * Nothing is approved, rejected or written.
 *
 *   npx ts-node -T src/database/settlementCandidates.preview.ts
 */
async function main() {
  const owners = await prisma.bankTransaction.groupBy({ by: ["userId"], where: { lineKind: "credit_card_payment" }, orderBy: { userId: "asc" } });
  for (const { userId } of owners) console.log(`user ${userId}: ${JSON.stringify(await candidateSummary(userId))}`);
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; }).finally(() => prisma.$disconnect());
