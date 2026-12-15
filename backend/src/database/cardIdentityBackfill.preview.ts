/**
 * C2 — READ-ONLY preview of a historical card-identifier backfill. Nothing is written: no identifier, no
 * statement_meta, no card. It reads each stored credit-statement file that is linked to an import, runs the same
 * extractor new imports use, and prints what a backfill would propose, so she can decide before anything runs.
 *
 *   npx ts-node -T src/database/cardIdentityBackfill.preview.ts
 *
 * Output names only identifier kinds, digits and counts — never a business, an amount or a statement title.
 * A file whose rows went to more than one card proposes no card for its title: only she can say which it names.
 */
import { prisma } from "../config/database";
import { documentStorage } from "../modules/documents/documentStorage.service";
import { extractOrNull, identityWarnings } from "../modules/cardSettlement/cardIdentity.service";
import { parseCreditFile } from "../modules/credit/creditParser.service";
import { settlementStoreReady } from "../modules/cardSettlement/settlementGuard.service";

async function readAll(path: string): Promise<Buffer | null> {
  const stream = await documentStorage.openRead(path);
  if (!stream) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function main() {
  const totals = { imports: 0, filesRead: 0, filesMissing: 0, extractionFailed: 0, proposals: 0, wouldCreate: 0, wouldSee: 0, withoutCard: 0, storedRows: 0, storedRowsReadAgain: 0 };
  const users = await prisma.user.findMany({ select: { id: true }, orderBy: { id: "asc" } });
  for (const { id: userId } of users) {
    const imports = await prisma.creditImport.findMany({ where: { userId }, select: { id: true, fileHash: true }, orderBy: { id: "asc" } });
    if (!imports.length) continue;
    const [cards, existing] = await Promise.all([
      prisma.creditCard.findMany({ where: { userId }, select: { id: true, lastFour: true }, orderBy: { id: "asc" } }),
      settlementStoreReady ? prisma.cardIdentifier.findMany({ where: { userId }, select: { id: true, cardId: true, kind: true, value: true, status: true } }) : Promise.resolve([]),
    ]);
    const proposed: Array<{ id: number; cardId: number | null; kind: string; value: string; status: string }> = [...existing];
    console.log(`user ${userId}: ${imports.length} credit imports, ${cards.length} cards, ${existing.length} identifiers stored`);
    for (const imp of imports) {
      totals.imports++;
      const doc = await prisma.document.findFirst({ where: { userId, OR: [{ linkedCreditImportId: imp.id }, ...(imp.fileHash ? [{ fileHash: imp.fileHash }] : [])], storagePath: { not: null } }, select: { storagePath: true } });
      const buffer = doc?.storagePath ? await readAll(doc.storagePath) : null;
      if (!buffer) { totals.filesMissing++; console.log(`  import ${imp.id}: original file not stored — nothing to propose`); continue; }
      totals.filesRead++;
      const found = extractOrNull(buffer);
      if (found === null) { totals.extractionFailed++; console.log(`  import ${imp.id}: file could not be read for identifiers`); continue; }
      // For information only: how many stored rows the current parser still reads from the same file (a parser
      // fix after the import, e.g. a date drift, shows here; C2 does not change the parser).
      const key = (r: { transactionDate: Date; businessName: string; amount: unknown; paymentCount: number; installmentNumber: number | null }) =>
        `${r.transactionDate.toISOString().slice(0, 10)}|${r.businessName.trim()}|${Number(r.amount).toFixed(2)}|${r.paymentCount}|${r.installmentNumber ?? ""}`;
      const pool = (() => { try { return parseCreditFile(buffer).map(key); } catch { return []; } })();
      const storedKeys = (await prisma.creditTransaction.findMany({ where: { userId, creditImportId: imp.id }, select: { transactionDate: true, businessName: true, amount: true, paymentCount: true, installmentNumber: true } })).map(key);
      const matched = storedKeys.filter((k) => { const at = pool.indexOf(k); if (at < 0) return false; pool.splice(at, 1); return true; }).length;
      totals.storedRows += storedKeys.length; totals.storedRowsReadAgain += matched;
      const cardIds = (await prisma.creditTransaction.groupBy({ by: ["cardId"], where: { userId, creditImportId: imp.id } })).map((g) => g.cardId);
      const single = cardIds.length === 1 ? cardIds[0] ?? null : null;
      const parts: string[] = [];
      for (const x of found) {
        totals.proposals++;
        const cardId = single;
        if (cardId === null) totals.withoutCard++;
        const known = proposed.some((p) => p.cardId === cardId && p.kind === x.kind && p.value === x.value);
        if (known) totals.wouldSee++; else { totals.wouldCreate++; proposed.push({ id: -proposed.length - 1, cardId, kind: x.kind, value: x.value, status: "suggested" }); }
        parts.push(`${x.kind}=${x.value}${x.rows ? ` (${x.rows} rows)` : ""} → ${cardId === null ? "no card (her decision)" : `card #${cardId}`}${known ? " [already stored]" : ""}`);
      }
      console.log(`  import ${imp.id}: stored rows read again ${matched}/${storedKeys.length}; rows on ${cardIds.length} card(s); ${parts.length ? parts.join("; ") : "no identifiers in the file"}`);
    }
    const warnings = identityWarnings(cards, proposed);
    for (const w of warnings) console.log(`  warning: ${JSON.stringify(w)}`);
  }
  console.log(`PREVIEW (no writes): ${JSON.stringify(totals)}`);
}

main()
  .catch((error: unknown) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
