import crypto from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { importSessions } from "../imports/importSession.service";
import { creditService } from "./credit.service";
import { walletService } from "./wallet.service";
import { cashFlowCredit, spendingCreditInMonth } from "../dashboard/dashboard.repository";

// A Cal-shaped statement holding a card loan beside a purchase, a shop refund and revolving credit.
// Charge dates sit in 2030 so "coming charges" holds whatever the day the test runs.
const LOAN = "הלוואה מחוץ למסגרת";
const file = () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["תאריך עסקה", "שם בית עסק", "סכום חיוב", "מועד חיוב", "סוג עסקה", "הערות"],
    ["05/07/2026", "סופר השכונה", 100, "10/01/2030", "רגילה", ""],
    ["01/07/2026", LOAN, -5000, "05/01/2030", "זיכוי", "החזר מיידי"],
    ["01/07/2026", LOAN, 250, "10/01/2030", "רכישה בקרדיט", "תשלום 1 מתוך 24"],
    ["06/07/2026", "חנות בגדים", -40, "10/01/2030", "זיכוי", ""],
    ["08/07/2026", "אשראי מתגלגל", 300, "10/01/2030", "רכישה בקרדיט", "עסקה ב-1 תשלומי קרדיט"],
  ]), "Data");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
let userId: number;let storage: string;
const originalStorage = env.DOCUMENT_STORAGE_DIR;
beforeAll(async () => {
  storage = await mkdtemp(path.join(os.tmpdir(), "mj-card-loan-"));env.DOCUMENT_STORAGE_DIR = storage;
  userId = (await prisma.user.create({ data: { name: "__card_loan_test", email: `${crypto.randomUUID()}@example.test` } })).id;
});
afterAll(async () => {
  await prisma.user.delete({ where: { id: userId } });
  env.DOCUMENT_STORAGE_DIR = originalStorage;await rm(storage, { recursive: true, force: true });await prisma.$disconnect();
});

describe("card loan through the import approval", () => {
  it("asks, applies the user's answer at commit, and keeps spending, the statement total and cash flow apart", async () => {
    const card = await prisma.creditCard.create({ data: { userId, name: "כאל", issuer: "כאל", lastFour: "1234" } });
    const created = await importSessions.create(userId, "loan.xlsx", file(), { kind: "credit", cardId: card.id });
    expect(created.status).toBe("needs_input");
    const preview = created.preview as { cardLoan?: unknown; questions: string[] };
    expect(preview.cardLoan).toEqual({ amount: 5000, repayments: 1 });
    expect(preview.questions.join(" ")).toContain("הלוואה מחברת האשראי");
    await expect(importSessions.commit(userId, created.id, created.version)).rejects.toThrow();

    const answered = await importSessions.answer(userId, created.id, created.version, { cardLoans: "financing" });
    expect(answered.status).toBe("ready_for_review");
    const committed = await importSessions.commit(userId, answered.id, answered.version);
    const creditImportId = (committed.result as { creditImportId: number }).creditImportId;

    const types = Object.fromEntries((await prisma.creditTransaction.findMany({ where: { userId, creditImportId } }))
      .map((r) => [`${r.businessName}:${Number(r.amount)}`, r.transactionType]));
    expect(types).toEqual({ "סופר השכונה:100": "regular", [`${LOAN}:-5000`]: "loan_proceeds", [`${LOAN}:250`]: "loan_repayment", "חנות בגדים:-40": "refund", "אשראי מתגלגל:300": "financing" });
    expect(Number((await prisma.creditImport.findUniqueOrThrow({ where: { id: creditImportId } })).totalAmount)).toBe(60);

    await creditService.confirmImport(userId, creditImportId);
    const july = await prisma.creditTransaction.aggregate({ where: spendingCreditInMonth(userId, new Date("2026-07-01"), new Date("2026-08-01")), _sum: { amount: true } });
    expect(Number(july._sum.amount)).toBe(60);
    const charged = await prisma.creditTransaction.findMany({ where: { userId, ...cashFlowCredit }, orderBy: { id: "asc" } });
    expect(charged.map((r) => r.transactionType).sort()).toEqual(["loan_repayment", "refund", "regular"]);
    const wallet = await walletService.list(userId, 2026, 7);
    expect(wallet.all.total).toBe(60);
    expect(wallet.all.financingTotal).toBe(-4450);
    expect(wallet.all.nextCharge).toEqual({ date: "2030-01-10", amount: 310 });
    expect((await importSessions.finish(userId, committed.id)).status).toBe("completed");
  });
});
