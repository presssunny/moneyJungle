import crypto from "node:crypto";
import * as XLSX from "xlsx";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../config/database";
import { creditService } from "../credit/credit.service";
import { dataAvailability } from "./dataAvailability.service";

const statement = (rows: Array<Array<string | number>>) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["תאריך עסקה", "שם בית עסק", "סכום חיוב", "מועד חיוב", "סוג עסקה", "הערות"], ...rows]), "Data");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
const users: number[] = [];
const newUser = async () => { const id = (await prisma.user.create({ data: { name: "__data_months_test", email: `${crypto.randomUUID()}@example.test` } })).id;users.push(id);return id; };
afterAll(async () => { await prisma.user.deleteMany({ where: { id: { in: users } } });await prisma.$disconnect(); });

describe("data availability per month", () => {
  let userId: number;
  beforeAll(async () => {
    userId = await newUser();
    const other = await newUser();
    await prisma.income.create({ data: { userId, amount: 1000, type: "salary", incomeDate: new Date("2026-03-10") } });
    await prisma.income.create({ data: { userId: other, amount: 1, type: "salary", incomeDate: new Date("2026-11-01") } });
    const confirmed = await creditService.createImport(userId, "a.xlsx", statement([
      ["05/07/2026", "סופר", 100, "10/08/2026", "רגילה", ""],
      ["06/07/2026", "סופר", -100, "10/08/2026", "זיכוי", ""],
      ["08/08/2026", "אשראי מתגלגל", 300, "10/09/2026", "רכישה בקרדיט", "עסקה ב-1 תשלומי קרדיט"],
    ]));
    if (!("id" in confirmed)) throw new Error("the statement was not imported");
    await creditService.confirmImport(userId, confirmed.id);
    await creditService.createImport(userId, "b.xlsx", statement([["03/09/2026", "חנות", 50, "10/10/2026", "רגילה", ""]]));
  });

  it("tells missing months from a genuine zero, financing-only and pending, for this user only", async () => {
    const data = await dataAvailability(userId);
    const empty = { spendingCount: 0, spendingTotal: 0, financingCount: 0, pendingCount: 0 };
    expect(data.months).toEqual([
      { monthKey: "2026-03", incomeCount: 1, expenseCount: 0, bankCount: 0, credit: empty },
      { monthKey: "2026-07", incomeCount: 0, expenseCount: 0, bankCount: 0, credit: { ...empty, spendingCount: 2 } },
      { monthKey: "2026-08", incomeCount: 0, expenseCount: 0, bankCount: 0, credit: { ...empty, financingCount: 1 } },
      { monthKey: "2026-09", incomeCount: 0, expenseCount: 0, bankCount: 0, credit: { ...empty, pendingCount: 1 } },
    ]);
    expect(data.combined).toEqual({ firstDate: "2026-03-10", lastDate: "2026-08-08", latestMonth: "2026-08", monthCount: 3 });
    expect(data.credit).toEqual({ firstDate: "2026-07-05", lastDate: "2026-08-08", latestMonth: "2026-08", monthCount: 2, latestPendingMonth: "2026-09" });
  });
});
