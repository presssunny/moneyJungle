import crypto from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { importSessions } from "./importSession.service";
import { creditService } from "../credit/credit.service";
import { commitments } from "../journey/commitments.service";
import { businessDate } from "../../utils/date.utils";

// Synthetic bank exports only. Line: [day of October 2026, description, debit, credit, printed balance or null].
type Line = [number, string, number | null, number | null, number | null];
const bankFile = (lines: Line[]) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["תנועות בחשבון"], ["מספר חשבון 12-345"],
    ["תאריך", "הפעולה", "פרטים", "אסמכתא", "חובה", "זכות", "יתרה בש''ח"],
    ...lines.map(([day, name, debit, credit, balance], i) => [new Date(2026, 9, day), name, null, String(100 + i), debit, credit, balance]),
  ]), "גיליון1");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
let storage: string;let userId: number;let accountId: number;
const original = env.DOCUMENT_STORAGE_DIR;
beforeAll(async () => { storage = await mkdtemp(path.join(os.tmpdir(), "mj-bank-incr-"));env.DOCUMENT_STORAGE_DIR = storage; });
afterAll(async () => {
  if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
  env.DOCUMENT_STORAGE_DIR = original;await rm(storage, { recursive: true, force: true });await prisma.$disconnect();
});
beforeEach(async () => {
  if (userId) await prisma.user.delete({ where: { id: userId } });
  userId = (await prisma.user.create({ data: { name: "__bank_incremental_test", email: `${crypto.randomUUID()}@example.test` } })).id;
  accountId = (await prisma.bankAccount.create({ data: { userId, bankName: "בנק", accountName: "עו״ש" } })).id;
});

const upload = (name: string, lines: Line[]) => importSessions.create(userId, name, bankFile(lines), { kind: "bank", accountId });
const resolutions = async (sessionId: string) => (await prisma.importRow.findMany({ where: { sessionId }, orderBy: { rowNumber: "asc" } })).map((r) => r.resolution);
const ledger = () => prisma.bankTransaction.findMany({ where: { userId }, orderBy: { id: "asc" }, select: { id: true, transactionDate: true, amount: true, type: true, description: true, statementImportId: true } });
const money = async () => JSON.stringify(await Promise.all([prisma.bankTransaction.count({ where: { userId } }), prisma.bankStatementImport.count({ where: { userId } }),
  prisma.expense.count({ where: { userId } }), prisma.income.count({ where: { userId } }), prisma.creditTransaction.count({ where: { userId } })]));

describe("bank statements accumulate without overwriting or duplicating", () => {
  it("adds only the new rows of an overlapping statement, keeps two genuine identical rows and the history untouched", async () => {
    const first = await upload("a.xlsx", [[1, "סופר", 100, null, null], [2, "קפה", 20, null, null], [2, "קפה", 20, null, null], [3, "משכורת", null, 5000, null]]);
    await importSessions.commit(userId, first.id, first.version);
    const history = await ledger();
    expect(history).toHaveLength(4);
    const second = await upload("b.xlsx", [[2, "קפה", 20, null, null], [2, "קפה", 20, null, null], [3, "משכורת", null, 5000, null], [4, "חשמל", 300, null, null]]);
    expect(await resolutions(second.id)).toEqual(["duplicate", "duplicate", "duplicate", "include"]);
    await importSessions.commit(userId, second.id, second.version);
    const after = await ledger();
    expect(after).toHaveLength(5);
    expect(after.slice(0, 4)).toEqual(history);
    expect(after[4]).toMatchObject({ description: "חשמל", type: "withdrawal" });
  });

  it("keeps each reversed row's sheet position, and a later chronological export of the same rows adds nothing twice", async () => {
    const reversed = await upload("newest-first.xlsx", [[10, "חשמל", 300, null, 700], [5, "משכורת", null, 1000, 1000]]);
    expect(reversed.status).toBe("ready_for_review");
    await importSessions.commit(userId, reversed.id, reversed.version);
    const rows = await prisma.importRow.findMany({ where: { sessionId: reversed.id }, orderBy: { rowNumber: "asc" } });
    expect(rows.map((r) => [(r.original as { name: string }).name, (r.original as { sourceRow?: number }).sourceRow])).toEqual([["משכורת", 5], ["חשמל", 4]]);
    expect((await ledger()).map((t) => t.description)).toEqual(["משכורת", "חשמל"]);
    const chronological = await upload("in-order.xlsx", [[5, "משכורת", null, 1000, 1000], [10, "חשמל", 300, null, 700], [12, "מים", 50, null, 650]]);
    expect(await resolutions(chronological.id)).toEqual(["duplicate", "duplicate", "include"]);
  });

  it("lists a statement's account, row count and full date range, beyond the 50 rows its stored preview keeps", async () => {
    const lines = Array.from({ length: 60 }, (_, i): Line => [1 + Math.floor(i / 2), `תנועה ${i}`, 10 + i, null, null]);
    const s = await upload("long.xlsx", lines);
    const listed = (await importSessions.list(userId)).find((x) => x.id === s.id)!;
    const staged = await prisma.importRow.findMany({ where: { sessionId: s.id }, orderBy: { rowNumber: "asc" } });
    const previewRows = (s.preview as { rows: Array<{ date: string }> }).rows;
    const dateOf = (r: (typeof staged)[number]) => (r.original as { date: string }).date;
    expect(previewRows).toHaveLength(50);
    expect(listed).toMatchObject({ accountId, rowCount: 60, dateFrom: dateOf(staged[0]!), dateTo: dateOf(staged[59]!) });
    expect(listed.dateTo! > previewRows[49]!.date).toBe(true);
    expect(await prisma.bankTransaction.count({ where: { userId } })).toBe(0);
  });

  it("leaves every financial record as it was when an import fails its balance check", async () => {
    const ok = await upload("ok.xlsx", [[1, "סופר", 100, null, null]]);
    await importSessions.commit(userId, ok.id, ok.version);
    const before = await money();
    const bad = await upload("bad.xlsx", [[15, "א", 500, null, 1000], [15, "ב", null, 2000, 9999], [15, "ג", 100, null, 42]]);
    expect(bad.status).toBe("failed");
    await expect(importSessions.commit(userId, bad.id, bad.version)).rejects.toThrow();
    expect(await money()).toBe(before);
  });

  it("marks a Mastercard debit for reconciliation and keeps it in spending, even beside a card company's statement", async () => {
    // A confirmed Cal statement charged the same day: the network name alone must not tie the debit to it.
    const cal = await prisma.creditCard.create({ data: { userId, name: "כאל", issuer: "כאל", lastFour: "7777" } });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["תאריך עסקה", "שם בית עסק", "סכום חיוב", "מועד חיוב"], ["01/10/2026", "חנות", 800, "07/10/2026"]]), "Data");
    const statement = await creditService.createImport(userId, "cal.xlsx", XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer, { cardId: cal.id });
    if (!("id" in statement)) throw new Error("the card statement was not imported");
    await creditService.confirmImport(userId, statement.id);
    const bank = await upload("hapoalim.xlsx", [[7, "מסטרקרד", 800, null, null]]);
    await importSessions.commit(userId, bank.id, bank.version);
    const [row] = await prisma.bankTransaction.findMany({ where: { userId } });
    expect(row).toMatchObject({ lineKind: "credit_card_payment", resolution: "credit_card_unitemized" });
    expect(row!.reconcileNote).toBeTruthy();
    expect(row!.linkedExpenseId).not.toBeNull();
    expect(Number((await prisma.expense.findUniqueOrThrow({ where: { id: row!.linkedExpenseId! } })).amount)).toBe(800);
  });

  it("treats a due loan instalment as paid only against a bank debit the user linked to that loan", async () => {
    const day = (offset: number) => new Date(new Date(businessDate()).getTime() - offset * 86400000);
    const loan = async (name: string, total: number, offset: number) => prisma.loan.create({ data: { userId, loanName: name, loanType: "bank", monthlyPayment: total, startDate: day(400), scheduleSource: "bank_file",
      schedule: { create: [{ paymentNumber: 1, paymentDate: day(offset), principal: total, interest: 0, total, balanceAfter: 1000 }] } } });
    const linkedLoan = await loan("הלוואה מקושרת", 500, 2);
    const otherLoan = await loan("הלוואה בלי קישור", 300, 1);
    await prisma.bankTransaction.createMany({ data: [
      { userId, bankAccountId: accountId, transactionDate: day(2), description: "הלוואה", amount: 500, type: "withdrawal", lineKind: "loan_mixed", linkedLoanId: linkedLoan.id },
      { userId, bankAccountId: accountId, transactionDate: day(1), description: "הלוואה", amount: 300, type: "withdrawal", lineKind: "loan_mixed" },
    ] });
    const keyOf = (id: number, offset: number) => `loan:${id}:${day(offset).toISOString().slice(0, 10)}`;
    const agenda = await commitments(userId);
    expect(agenda.find((c) => c.key === keyOf(linkedLoan.id, 2))?.decision).toBe("paid");
    expect(agenda.find((c) => c.key === keyOf(otherLoan.id, 1))?.decision ?? null).toBeNull();
    await commitments(userId);
    expect(await prisma.commitmentDecision.count({ where: { userId } })).toBe(1);
  });
});
