import crypto from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma, withFinancialTransaction } from "../../config/database";
import { env } from "../../config/env";
import { importSessions } from "./importSession.service";
import { importRows } from "./importRows.service";

// Synthetic user per test: an exact match still waits for her, and bulk decisions apply all-or-nothing from their own preview.
let userId: number; let storage: string;
const originalStorage = env.DOCUMENT_STORAGE_DIR;
const sheet = (rows: unknown[][]) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Data"); return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer; };
const tx = <T>(fn: () => Promise<T>) => withFinancialTransaction(userId, fn);
const rowsOf = async (sessionId: string) => Object.fromEntries((await prisma.importRow.findMany({ where: { sessionId } })).map(r => [r.rowNumber, r]));
type Decide = { previewToken: string; version: number; preview: { count: number; amount: number; byResolution: Record<string, { count: number; amount: number }>; match: { exact: number; near: number } } };

async function staged(file: unknown[][]) {
  const coffee = await prisma.expense.create({ data: { userId, businessName: "Staged coffee", amount: 18, expenseDate: new Date("2026-09-17") } });
  const bread = await prisma.expense.create({ data: { userId, businessName: "Staged bread", amount: 7, expenseDate: new Date("2026-09-18") } });
  const card = await prisma.creditImport.create({ data: { userId, fileName: "synthetic.xlsx", importMonth: 9, importYear: 2026, status: "confirmed" } });
  const fuel = await prisma.creditTransaction.create({ data: { userId, creditImportId: card.id, businessName: "Staged fuel", amount: 200, transactionDate: new Date("2026-09-19"), billingDate: new Date("2026-09-19") } });
  const session = await importSessions.create(userId, "decisions.xlsx", sheet([["שם", "סכום", "תאריך"], ...file]), { kind: "expense_sheet" });
  return { coffee, bread, fuel, card, session };
}
const FILE = [["Staged coffee", 18, "17/09/2026"], ["Staged bread", 7, "18/09/2026"], ["Staged fuel", 200, "19/09/2026"], ["Staged new", 50, "20/09/2026"]];

beforeAll(async () => { storage = await mkdtemp(path.join(os.tmpdir(), "mj-decisions-")); env.DOCUMENT_STORAGE_DIR = storage; });
beforeEach(async () => { userId = (await prisma.user.create({ data: { name: "__staged_decisions_test", email: `${crypto.randomUUID()}@example.test` } })).id; });
afterEach(async () => { await prisma.user.delete({ where: { id: userId } }); });
afterAll(async () => { env.DOCUMENT_STORAGE_DIR = originalStorage; await rm(storage, { recursive: true, force: true }); await prisma.$disconnect(); });

describe("import duplicate decisions", () => {
  it("shows evidence and filters, writes nothing on a dry run, then applies exactly the previewed rows and keeps existing ids", async () => {
    const { coffee, bread, fuel, card, session } = await staged(FILE);
    const all = await importRows.list(userId, session.id);
    expect(all.counts).toMatchObject({ included: 1, duplicate: 0, pending: 3, pendingExact: 3, pendingNear: 0 }); // exact matches are never settled for her
    const fuelRow = all.items.find(r => r.rowNumber === 3)!;
    expect(fuelRow).toMatchObject({ match: "exact", existing: { kind: "credit", id: fuel.id, importId: card.id, importStatus: "confirmed", amount: 200 } });
    expect((await importRows.list(userId, session.id, 1, { filter: "include" })).rowNumbers).toEqual([4]);
    expect((await importRows.list(userId, session.id, 1, { filter: "review", match: "exact" })).rowNumbers).toEqual([1, 2, 3]);

    const decisions = [1, 2, 3].map(rowNumber => ({ rowNumber, resolution: "duplicate" as const }));
    const dry = await tx(() => importRows.decide(userId, session.id, { version: session.version, dryRun: true, decisions })) as Decide;
    expect(dry.preview).toMatchObject({ count: 3, amount: 225, byResolution: { duplicate: { count: 3, amount: 225 } }, match: { exact: 3, near: 0 } });
    expect((await prisma.importSession.findUniqueOrThrow({ where: { id: session.id } })).version).toBe(session.version);
    expect(Object.values(await rowsOf(session.id)).filter(r => r.resolution === "review")).toHaveLength(3);

    const applied = await tx(() => importRows.decide(userId, session.id, { version: session.version, dryRun: false, previewToken: dry.previewToken, decisions })) as { version: number };
    expect(applied.version).toBe(session.version + 1);
    expect((await rowsOf(session.id))[3].matchRef).toMatchObject({ kind: "credit", id: fuel.id });
    await tx(() => importSessions.commit(userId, session.id, applied.version));
    const expenses = await prisma.expense.findMany({ where: { userId }, orderBy: { id: "asc" } });
    expect(expenses.map(e => e.businessName)).toEqual(["Staged coffee", "Staged bread", "Staged new"]);
    expect(expenses.slice(0, 2).map(e => e.id)).toEqual([coffee.id, bread.id]);
    expect(await prisma.creditTransaction.findMany({ where: { userId }, select: { id: true } })).toEqual([{ id: fuel.id }]);
  });

  it("refuses a stale preview, a changed selection, a repeated row, a candidate claimed twice and a foreign session, changing nothing", async () => {
    const { coffee, session } = await staged([...FILE, ["Staged coffee", 18, "17/09/2026"]]);
    const before = await rowsOf(session.id);
    const decisions = [{ rowNumber: 1, resolution: "duplicate" as const }, { rowNumber: 2, resolution: "duplicate" as const }];
    const dry = await tx(() => importRows.decide(userId, session.id, { version: session.version, dryRun: true, decisions })) as Decide;
    // Another selection under the same token.
    await expect(tx(() => importRows.decide(userId, session.id, { version: session.version, dryRun: false, previewToken: dry.previewToken, decisions: [decisions[0]] }))).rejects.toMatchObject({ statusCode: 409 });
    await expect(tx(() => importRows.decide(userId, session.id, { version: session.version, dryRun: true, decisions: [decisions[0], { rowNumber: 1, resolution: "include" }] }))).rejects.toMatchObject({ statusCode: 409 });
    // Row 5 repeats row 1 in the file: both may not claim the one stored coffee.
    await expect(tx(() => importRows.decide(userId, session.id, { version: session.version, dryRun: true, decisions: [decisions[0], { rowNumber: 5, resolution: "duplicate", candidateId: coffee.id, candidateKind: "expense" }] })))
      .rejects.toMatchObject({ statusCode: 409, details: { problems: [{ rowNumber: 5 }] } });
    await expect(tx(() => importRows.decide(-1, session.id, { version: session.version, dryRun: true, decisions }))).rejects.toMatchObject({ statusCode: 404 });
    // The session moves on (a single-row decision): the earlier preview no longer applies.
    const moved = await tx(() => importRows.edit(userId, session.id, 3, { version: session.version, resolution: "include" }));
    await expect(tx(() => importRows.decide(userId, session.id, { version: session.version, dryRun: false, previewToken: dry.previewToken, decisions }))).rejects.toMatchObject({ statusCode: 409 });
    await expect(tx(() => importRows.decide(userId, session.id, { version: moved.version, dryRun: false, previewToken: dry.previewToken, decisions }))).rejects.toMatchObject({ statusCode: 409 });
    const after = await rowsOf(session.id);
    for (const n of [1, 2, 4, 5]) expect([after[n].resolution, after[n].matchRef]).toEqual([before[n].resolution, before[n].matchRef]);
  });

  it("returns a decided row to review before the import, and refuses any decision after it", async () => {
    const { bread, session } = await staged(FILE);
    let version = (await tx(() => importRows.edit(userId, session.id, 2, { version: session.version, resolution: "duplicate", candidateId: bread.id, candidateKind: "expense" }))).version;
    expect((await rowsOf(session.id))[2].matchRef).toMatchObject({ id: bread.id });
    const dry = await tx(() => importRows.decide(userId, session.id, { version, dryRun: true, decisions: [{ rowNumber: 2, resolution: "review" }] })) as Decide;
    version = ((await tx(() => importRows.decide(userId, session.id, { version, dryRun: false, previewToken: dry.previewToken, decisions: [{ rowNumber: 2, resolution: "review" }] }))) as { version: number }).version;
    const reverted = (await rowsOf(session.id))[2];
    expect([reverted.resolution, reverted.matchRef]).toEqual(["review", null]);
    expect((await importRows.list(userId, session.id)).pendingCount).toBe(3);
    // A row with nothing stored to compare with has no decision to return to.
    await expect(tx(() => importRows.edit(userId, session.id, 4, { version, resolution: "review" }))).rejects.toMatchObject({ statusCode: 409 });

    const decisions = [1, 2, 3].map(rowNumber => ({ rowNumber, resolution: "include" as const }));
    const all = await tx(() => importRows.decide(userId, session.id, { version, dryRun: true, decisions })) as Decide;
    version = ((await tx(() => importRows.decide(userId, session.id, { version, dryRun: false, previewToken: all.previewToken, decisions }))) as { version: number }).version;
    const committed = await tx(() => importSessions.commit(userId, session.id, version));
    await expect(tx(() => importRows.decide(userId, session.id, { version: committed.version, dryRun: true, decisions: [{ rowNumber: 1, resolution: "review" }] }))).rejects.toMatchObject({ statusCode: 409 });
  });
});
