import crypto from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { businessDate } from "../../utils/date.utils";
import { importSessions } from "./importSession.service";
import { carLoanFile, PAYMENTS } from "../../testing/loanScheduleFixture";

let storage: string;let userId: number;
const original = env.DOCUMENT_STORAGE_DIR;
beforeAll(async () => {
  storage = await mkdtemp(path.join(os.tmpdir(), "mj-loan-import-"));env.DOCUMENT_STORAGE_DIR = storage;
  userId = (await prisma.user.create({ data: { name: "__loan_schedule_import_test", email: `${crypto.randomUUID()}@example.test` } })).id;
});
afterAll(async () => {
  await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
  env.DOCUMENT_STORAGE_DIR = original;await rm(storage, { recursive: true, force: true });await prisma.$disconnect();
});

const loans = () => prisma.loan.findMany({ where: { userId }, orderBy: { id: "asc" }, include: { schedule: { orderBy: { paymentNumber: "asc" } } } });
const ledger = async () => [await prisma.bankTransaction.count({ where: { userId } }), await prisma.creditTransaction.count({ where: { userId } })];

it("creates a loan from a schedule without a loan number only on her explicit choice, once, and never touches another loan", async () => {
  const existing = await prisma.loan.create({ data: { userId, loanName: "הלוואה קיימת", loanType: "bank", monthlyPayment: 1226.29, startDate: new Date("2025-01-01"), scheduleSource: "bank_file",
    schedule: { create: [{ paymentNumber: 1, paymentDate: new Date("2026-12-10"), principal: 1000, interest: 226.29, total: 1226.29, balanceAfter: 5000 }] } } });
  const before = JSON.stringify(await loans());
  const money = await ledger();

  const s = await importSessions.create(userId, "car.xlsx", carLoanFile(), { kind: "loan_schedule" });
  expect(s.status).toBe("needs_input");
  expect((s.preview as { questions: string[] }).questions.join(" ")).toMatch(/הלוואה חדשה/);
  expect((s.preview as { rows: Array<{ sourceRow?: number }> }).rows.map((r) => r.sourceRow)).toEqual([6, 7, 8, 9]);

  // Pointing it at an existing loan that has a schedule asks before replacing it.
  const pointed = await importSessions.answer(userId, s.id, s.version, { loanId: existing.id });
  expect(pointed.status).toBe("needs_input");
  expect((pointed.preview as { questions: string[] }).questions.join(" ")).toMatch(/להחליף/);
  await expect(importSessions.commit(userId, pointed.id, pointed.version)).rejects.toThrow();

  const chosen = await importSessions.answer(userId, s.id, pointed.version, { newLoan: true });
  expect(chosen.status).toBe("ready_for_review");
  expect(await prisma.loan.count({ where: { userId } })).toBe(1); // nothing is created before approval

  await importSessions.commit(userId, chosen.id, chosen.version);
  await importSessions.commit(userId, chosen.id, chosen.version);
  const after = await loans();
  expect(after).toHaveLength(2);
  expect(JSON.stringify(after[0])).toBe(JSON.stringify(JSON.parse(before)[0]));
  const created = after[1]!;
  expect(created).toMatchObject({ scheduleSource: "bank_file", loanNumber: null });
  expect(Number(created.currentBalance)).toBe(1000);
  expect(Number(created.annualInterestRate)).toBe(12);
  expect(created.schedule.map((e) => Number(e.total))).toEqual(PAYMENTS.map((p) => p[2]));
  const today = businessDate();
  const next = PAYMENTS.find((p) => p[1].split("/").reverse().join("-") >= today) ?? PAYMENTS.at(-1)!;
  expect(Number(created.monthlyPayment)).toBe(next[2]);

  // The same file again is the same session; a re-export of the same schedule cannot become a second loan.
  expect((await importSessions.create(userId, "car.xlsx", carLoanFile(), {})).id).toBe(s.id);
  const again = await importSessions.create(userId, "car-2.xlsx", carLoanFile(PAYMENTS, undefined, "04.12.2026"), { kind: "loan_schedule", newLoan: true });
  expect(again.status).toBe("needs_input");
  expect((again.preview as { questions: string[] }).questions.join(" ")).toMatch(/כבר משויך/);
  await expect(importSessions.commit(userId, again.id, again.version)).rejects.toThrow();
  expect(await prisma.loan.count({ where: { userId } })).toBe(2);
  expect(await ledger()).toEqual(money);
});
