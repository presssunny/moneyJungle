import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { parseBankStatement } from "./bankParser.service";

// Synthetic FIBI "תנועות בחשבון" Excel exports: the balance is printed on a posting day's last row, 0 before it.
// Each line: [value day of November 2026, description, reference, debit, credit, printed balance].
type Line = [number, string, string, number | null, number | null, number | null];
const day = (d: number) => new Date(2026, 10, d);
const fibi = (lines: Line[]) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["תנועות בחשבון"], ["מספר חשבון 12-345"], [], [],
    [null, "יתרה", "תאריך ערך", "זכות", "חובה", "תיאור", "אסמכתא", "סוג פעולה", "תאריך"],
    ...lines.map(([d, name, ref, debit, credit, balance]) => [null, balance, day(d), credit, debit, name, ref, "פעולה", day(d)]),
  ]), "גיליון1");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
const hapoalim = (lines: Line[]) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["תנועות בחשבון"], ["מספר חשבון 12-345"],
    ["תאריך", "הפעולה", "פרטים", "אסמכתא", "חובה", "זכות", "יתרה בש''ח"],
    ...lines.map(([d, name, ref, debit, credit, balance]) => [day(d), name, null, ref, debit, credit, balance]),
  ]), "גיליון1");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
const identity = (p: ReturnType<typeof parseBankStatement>) => p.rows.map((r) => [r.raw.sourceRow, r.raw["6"], r.date.getDate(), r.description, r.type, r.amount]);

// Opening 1,000. Day 2 is value-dated back after day 3 closed; its 0 and day 5's first 0 close at 4,800.
const year: Line[] = [
  [1, "משכורת", "1", null, 5000, 0], [1, "קפה", "2", 20, null, 5980],
  [3, "חשמל", "3", 300, null, 0], [3, "מים", "4", 80, null, 5600], [3, "סופר", "5", 100, null, 5500],
  [2, "העברה", "6", 50, null, 0], [5, "ארנונה", "7", 450, null, 0], [5, "ביטוח", "8", 200, null, 4800],
];

describe("FIBI daily-balance Excel exports", () => {
  it("reads placeholder zeros as missing, proves every retained balance, and keeps posting order with a date stepping back", () => {
    const p = parseBankStatement(fibi(year));
    expect(p.report.balanceMismatches).toEqual([]);
    expect(p.report.rejected).toEqual([]);
    expect(p.report.balanceMode).toBe("daily");
    expect(p.report.balanceOrder).toBe("as_printed");
    expect(identity(p)).toEqual(year.map(([d, name, ref, debit, credit], i) => [6 + i, ref, d, name, debit ? "withdrawal" : "deposit", debit ?? credit]));
    expect(p.rows.map((r) => r.balance)).toEqual([null, 5980, null, 5600, 5500, null, null, 4800]);
    expect(p.rows.map((r) => r.raw["1"])).toEqual(year.map((l) => l[5]));
    expect(p.rows.every((r) => r.balanceCheck === "printed" || r.balanceCheck === "chain")).toBe(true);
    expect([p.report.openingBalance, p.report.closingBalance]).toEqual([1000, 4800]);
  });

  it("keeps a genuine zero balance, within a day and at its close, as a checked balance", () => {
    const p = parseBankStatement(fibi([
      [1, "קפה", "1", 100, null, 0], [1, "הפקדה", "2", null, 500, 0], [1, "סופר", "3", 200, null, 300],
      [2, "חשמל", "4", 300, null, 0], [4, "שכר", "5", null, 1000, 0], [4, "מים", "6", 100, null, 900],
    ]));
    expect(p.report.balanceMismatches).toEqual([]);
    expect(p.report.balanceMode).toBe("daily");
    expect(p.rows.map((r) => r.balance)).toEqual([0, null, 300, 0, null, 900]);
    expect([p.rows[0]!.balanceCheck, p.rows[3]!.balanceCheck]).toEqual(["printed", "printed"]);
  });

  it("still blocks a daily export whose printed balances do not reconcile, zeros kept as printed", () => {
    const wrong = year.map((l, i): Line => (i === year.length - 1 ? [l[0], l[1], l[2], l[3], l[4], 4799] : l));
    const p = parseBankStatement(fibi(wrong));
    expect(p.report.balanceMismatches.length).toBeGreaterThan(0);
    expect(p.report.balanceMode).toBeUndefined();
    expect(p.rows.filter((r) => r.balance === 0)).toHaveLength(4);
  });

  it("does not read zeros as placeholders in a layout without the daily-balance signature", () => {
    const p = parseBankStatement(hapoalim(year));
    expect(p.report.balanceMismatches.length).toBeGreaterThan(0);
    expect(p.report.balanceMode).toBeUndefined();
  });
});
