import * as XLSX from "xlsx";

// Synthetic schedule in the bank's newer export: two blank rows, a title, an account line with the report date,
// the 12-column header on sheet row 5, payments from row 6, and a closing summary row numbered 0.
// Payment: [number, date, total, principal, interest, balance after ("" = blank cell), fees].
export type Payment = [number, string, number, number, number, number | "", number?];
export const HEADER = ["מספר תשלום", "תאריך תשלום", "תשלום שוטף", "תשלום קרן", "תשלום ריבית", "אחוז ריבית", "הצמדה לקרן", "הצמדה לריבית", "דמי גביה", "יתרת ריבית נצברת", "תשלום על חשבון ריבית נצברת", "יתרת קרן חדשה"];
export const PAYMENTS: Payment[] = [
  [1, "20/11/2026", 250, 240, 10, 760],
  [2, "20/12/2026", 240, 232.4, 7.6, 527.6],
  [3, "20/01/2027", 265.28, 260, 5.28, 267.6],
  [4, "20/02/2027", 270.28, 267.6, 2.68, ""],
];
const sum = (list: Payment[], k: number) => Math.round(list.reduce((a, p) => a + (p[k] as number), 0) * 100) / 100;
export function carLoanFile(payments: Payment[] = PAYMENTS, summary?: [number, number, number], reportDate = "03.12.2026") {
  const [total, principal, interest] = summary ?? [sum(payments, 2), sum(payments, 3), sum(payments, 4)];
  // sheet_add_aoa is the typed API that takes an origin; on an empty sheet it is what aoa_to_sheet does internally.
  const ws = XLSX.utils.sheet_add_aoa({}, [
    ["לוח סילוקין"], [`מספר חשבון  12-345-678901  תאריך הפקה  ${reportDate}`], HEADER,
    ...payments.map(([n, d, t, p, i, b, fee]) => [n, d, t, p, i, "12.00", 0, 0, fee ?? 0, 0, 0, b]),
    [0, "", total, principal, interest, "", "", "", "", "", "", ""],
  ], { origin: "A3" });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "לוח");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "ריק1");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "ריק2");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
