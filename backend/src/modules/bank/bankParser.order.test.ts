import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { parseBankStatement } from "./bankParser.service";

// Synthetic "תנועות בחשבון" exports, laid out as the bank prints them: two title lines, then the header.
// Each row: [day of November 2026, description, reference, debit, credit, printed balance].
type Line = [number, string, string, number | null, number | null, number | null];
const workbook = (lines: Line[]) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["תנועות בחשבון"], ["מספר חשבון 12-345"],
    ["תאריך", "הפעולה", "פרטים", "אסמכתא", "חובה", "זכות", "יתרה בש''ח", "תאריך ערך"],
    ...lines.map(([day, name, ref, debit, credit, balance]) => [new Date(2026, 10, day), name, null, ref, debit, credit, balance, new Date(2026, 10, day)]),
  ]), "גיליון1");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
};
// Sheet rows are 1-based and the first transaction sits on row 4.
const lineage = (p: ReturnType<typeof parseBankStatement>) => p.rows.map((r) => [r.raw.sourceRow, r.raw["3"], r.description, r.type, r.amount, r.balance]);
const inTimeOrder = (p: ReturnType<typeof parseBankStatement>) => p.rows.every((r, i) => i === 0 || p.rows[i - 1]!.date.getTime() <= r.date.getTime());

describe("bank statement row order, proven by the printed balances", () => {
  it("puts a newest-first export of one day in time order and keeps each row's source identity", () => {
    const p = parseBankStatement(workbook([[15, "כרטיס חיוב", "111", 500, null, 1000], [15, "הפקדת מזומן", "222", null, 2000, 1500]]));
    expect(p.report.balanceMismatches).toEqual([]);
    expect(p.report.balanceOrder).toBe("reversed");
    expect(lineage(p)).toEqual([[5, "222", "הפקדת מזומן", "deposit", 2000, 1500], [4, "111", "כרטיס חיוב", "withdrawal", 500, 1000]]);
    expect(p.rows.every((r) => r.balanceCheck === "printed")).toBe(true);
  });

  it("puts a newest-first export over several days in time order", () => {
    const p = parseBankStatement(workbook([[20, "שכר", "3", null, 5000, 6100], [12, "חשמל", "2", 400, null, 1100], [3, "מים", "1", 100, null, 1500]]));
    expect(p.report.balanceMismatches).toEqual([]);
    expect(p.report.balanceOrder).toBe("reversed");
    expect(inTimeOrder(p)).toBe(true);
    expect(p.rows.map((r) => r.raw.sourceRow)).toEqual([6, 5, 4]);
    expect(p.report.openingBalance).toBe(1600);
    expect(p.report.closingBalance).toBe(6100);
  });

  it("leaves a valid chronological export exactly as printed", () => {
    const p = parseBankStatement(workbook([[3, "מים", "1", 100, null, 1500], [12, "חשמל", "2", 400, null, 1100], [20, "שכר", "3", null, 5000, 6100]]));
    expect(p.report.balanceMismatches).toEqual([]);
    expect(p.report.balanceOrder).toBe("as_printed");
    expect(p.rows.map((r) => r.raw.sourceRow)).toEqual([4, 5, 6]);
  });

  it("never reverses an unproven order: ambiguous dates or balances that fit in neither direction keep their mismatch", () => {
    // Balances fit only bottom-up, yet the dates already rise top-down: the order is not proven, so nothing moves.
    const ambiguous = parseBankStatement(workbook([[3, "א", "1", 500, null, 1000], [12, "ב", "2", null, 2000, 1500]]));
    expect(ambiguous.report.balanceOrder).toBe("as_printed");
    expect(ambiguous.report.balanceMismatches).toHaveLength(1);
    expect(ambiguous.rows.map((r) => r.raw.sourceRow)).toEqual([4, 5]);
    const invalid = parseBankStatement(workbook([[15, "א", "1", 500, null, 1000], [15, "ב", "2", null, 2000, 9999], [15, "ג", "3", 100, null, 42]]));
    expect(invalid.report.balanceOrder).toBe("as_printed");
    expect(invalid.report.balanceMismatches.length).toBeGreaterThan(0);
    expect(invalid.rows.map((r) => r.raw.sourceRow)).toEqual([4, 5, 6]);
  });
});
