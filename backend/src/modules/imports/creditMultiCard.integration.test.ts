import crypto from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { importSessions } from "./importSession.service";
import { importRows } from "./importRows.service";
import { multiCardFile } from "../../testing/multiCardFixture";

let storage: string;let userId: number;
const original = env.DOCUMENT_STORAGE_DIR;
beforeAll(async () => {
  storage = await mkdtemp(path.join(os.tmpdir(), "mj-multi-card-"));env.DOCUMENT_STORAGE_DIR = storage;
  userId = (await prisma.user.create({ data: { name: "__multi_card_test", email: `${crypto.randomUUID()}@example.test` } })).id;
});
afterAll(async () => {
  await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
  env.DOCUMENT_STORAGE_DIR = original;await rm(storage, { recursive: true, force: true });await prisma.$disconnect();
});

type Card = { lastFour: string; label: string; count: number; total: number; cardId: number | null };

it("assigns every row to its own card: a known last four is matched, an unknown card waits for her, nothing is created for her", async () => {
  const business = await prisma.creditCard.create({ data: { userId, name: "Business", issuer: "כאל", lastFour: "7894" } });
  const s = await importSessions.create(userId, "two-cards.xlsx", multiCardFile(), { kind: "credit" });
  const preview = s.preview as { questions: string[]; cards?: Card[] };
  expect(s.status).toBe("needs_input");
  expect(preview.cards).toEqual([
    { lastFour: "7894", label: "מאסטרקארד 7894", count: 2, total: 300, cardId: business.id },
    { lastFour: "2349", label: "ויזה 2349", count: 1, total: 300, cardId: null },
  ]);
  expect(preview.questions.join(" ")).toMatch(/ויזה 2349/);
  expect(await prisma.creditCard.count({ where: { userId } })).toBe(1);

  // She adds the second card herself (the card screen's own action), then assigns it.
  const visa = await prisma.creditCard.create({ data: { userId, name: "ויזה", issuer: "כאל", lastFour: "2349" } });
  const ready = await importSessions.answer(userId, s.id, s.version, { cardMap: { "2349": visa.id } });
  expect(ready.status).toBe("ready_for_review");
  await importSessions.commit(userId, ready.id, ready.version);

  const perCard = await prisma.creditTransaction.groupBy({ by: ["cardId"], where: { userId }, _count: { _all: true }, _sum: { amount: true }, orderBy: { cardId: "asc" } });
  expect(perCard.map((g) => [g.cardId, g._count._all, Number(g._sum.amount)])).toEqual([[business.id, 2, 300], [visa.id, 1, 300]]);
  expect(await prisma.creditCard.count({ where: { userId } })).toBe(2);
});

it("matches duplicates on the row's own card only, keeps the same purchase on another card, and offers a missing charge date", async () => {
  const other = (await prisma.user.create({ data: { name: "__multi_card_dedup", email: `${crypto.randomUUID()}@example.test` } })).id;
  try {
    const mc = await prisma.creditCard.create({ data: { userId: other, name: "MC", issuer: "כאל", lastFour: "7894" } });
    const visa = await prisma.creditCard.create({ data: { userId: other, name: "Visa", issuer: "כאל", lastFour: "2349" } });
    const day = new Date(2026, 10, 5);
    // First statement: the grocery purchase is still in process (no charge date yet); the coffee is on the Mastercard.
    const first = await importSessions.create(other, "first.xlsx", multiCardFile([
      [day, "סופר", 100, "מאסטרקארד 7894", null, "רגילה"], [day, "קפה", 50, "מאסטרקארד 7894", new Date(2026, 11, 10), "רגילה"],
      [day, "ביטוח", 300, "ויזה 2349", new Date(2026, 11, 15), "הוראת קבע"],
    ]), { kind: "credit" });
    expect(first.status).toBe("ready_for_review");
    await importSessions.commit(other, first.id, first.version);
    const grocery = await prisma.creditTransaction.findFirstOrThrow({ where: { userId: other, businessName: "סופר" } });
    expect(grocery.chargeDate).toBeNull();

    // Next statement: the same grocery now charged, the same Mastercard coffee, and an identical coffee on the Visa.
    let s = await importSessions.create(other, "second.xlsx", multiCardFile([
      [day, "סופר", 100, "מאסטרקארד 7894", new Date(2026, 11, 10), "רגילה"], [day, "קפה", 50, "מאסטרקארד 7894", new Date(2026, 11, 10), "רגילה"],
      [day, "קפה", 50, "ויזה 2349", new Date(2026, 11, 15), "רגילה"],
    ]), { kind: "credit" });
    const rows = await prisma.importRow.findMany({ where: { sessionId: s.id }, orderBy: { rowNumber: "asc" } });
    const cand = rows.map((r) => (r.candidates as Array<{ id: number }>).map((c) => c.id));
    const mcCoffee = await prisma.creditTransaction.findFirstOrThrow({ where: { userId: other, businessName: "קפה", cardId: mc.id } });
    expect(cand).toEqual([[grocery.id], [mcCoffee.id], []]);
    expect(rows.map((r) => r.resolution)).toEqual(["review", "review", "include"]);
    expect((s.preview as { chargeDateEnrichments?: number }).chargeDateEnrichments).toBe(1);

    s = await importSessions.answer(other, s.id, s.version, { enrichChargeDates: true });
    for (const [n, id] of [[1, grocery.id], [2, mcCoffee.id]] as const) {
      const cur = await importSessions.get(other, s.id);
      await importRows.edit(other, s.id, n, { version: cur.version, resolution: "duplicate", candidateId: id, candidateKind: "credit" });
    }
    const ready = await importSessions.get(other, s.id);
    await importSessions.commit(other, s.id, ready.version);

    const perCard = await prisma.creditTransaction.groupBy({ by: ["cardId"], where: { userId: other }, _count: { _all: true }, orderBy: { cardId: "asc" } });
    expect(perCard.map((g) => [g.cardId, g._count._all])).toEqual([[mc.id, 2], [visa.id, 2]]);
    const after = await prisma.creditTransaction.findUniqueOrThrow({ where: { id: grocery.id } });
    expect(after.chargeDate?.toISOString().slice(0, 10)).toBe("2026-12-10");
    expect([after.amount.toString(), after.transactionDate.getTime(), after.cardId]).toEqual([grocery.amount.toString(), grocery.transactionDate.getTime(), mc.id]);
  } finally { await prisma.user.delete({ where: { id: other } }).catch(() => undefined); }
});
