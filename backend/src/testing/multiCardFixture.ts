import * as XLSX from "xlsx";

// Synthetic Cal-style statement with two cards in one file, laid out as the bank prints it: a title row, then the
// header with a "כרטיס" column (network + last four) and a digital-wallet id column that must not be read as the card.
export const MULTI_CARD_ROWS: Array<[Date, string, number, string, Date | null, string]> = [
  [new Date(2026, 10, 1), "סופר", 100, "מאסטרקארד 7894", new Date(2026, 11, 10), "רגילה"],
  [new Date(2026, 10, 2), "דלק", 200, "מאסטרקארד 7894", new Date(2026, 11, 10), "רגילה"],
  [new Date(2026, 10, 3), "ביטוח", 300, "ויזה 2349", new Date(2026, 11, 15), "הוראת קבע"],
];
export function multiCardFile(rows = MULTI_CARD_ROWS) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ["פירוט עסקאות וזיכויים"],
    ["תאריך\nעסקה", "שם בית עסק", "סכום\nבש\"ח", "כרטיס", "מועד\nחיוב", "סוג\nעסקה", "מזהה כרטיס\nבארנק דיגילטי", "הערות"],
    ...rows.map(([date, name, amount, card, charge, type]) => [date, name, amount, card, charge ?? "", type, "1111", ""]),
  ]), "פירוט עסקאות וזיכויים");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
