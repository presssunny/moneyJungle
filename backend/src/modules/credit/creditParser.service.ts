import * as XLSX from "xlsx";
import { ApiError } from "../../utils/ApiError";
import { round2 } from "../../utils/money.utils";
import { parseCellDate } from "../../utils/sheetDates";

export type CreditTransactionType = "regular" | "standing_order" | "credit" | "refund" | "financing" | "loan_proceeds" | "loan_repayment";

/** Not spending: revolving credit, and a card loan's proceeds and repayments once she confirmed the loan (AGENTS.md §2). */
export const NON_SPENDING_TYPES = ["financing", "loan_proceeds", "loan_repayment"] as const;
/**
 * Not a charge on the card bill: revolving credit sits outside the statement total, and no source says
 * where a loan's proceeds were paid. A dated loan repayment is charged like any purchase, so it stays.
 */
export const NOT_CHARGED_TYPES = ["financing", "loan_proceeds"] as const;
export const isSpendingType = (type: string) => !(NON_SPENDING_TYPES as readonly string[]).includes(type);
export const isChargedType = (type: string) => !(NOT_CHARGED_TYPES as readonly string[]).includes(type);

export interface ParsedCreditRow {
  transactionDate: Date;
  /** מועד חיוב — when the card company actually charges the account (may be null for in-process rows) */
  chargeDate: Date | null;
  businessName: string;
  amount: number;
  paymentCount: number;
  /** Which payment of paymentCount this row is, when the statement says ("תשלום 3 מתוך 12"). */
  installmentNumber: number | null;
  transactionType: CreditTransactionType;
  /** The statement's own "סוג עסקה" and "הערות" cells, as written (absent for rows not read from a file). */
  sourceType?: string;
  sourceNote?: string;
  /** The statement's own "כרטיס" cell ("ויזה 2349") when one file covers several cards; its last four digits. */
  cardLabel?: string;
  cardLastFour?: string | null;
  raw: Record<string, unknown>;
}

/** The card column: "כרטיס" or "4 ספרות אחרונות" — never "מזהה כרטיס בארנק דיגיטלי", a wallet token, not the card. */
const CARD_HEADER = /^(?:מספר\s*)?כרטיס$|^4\s*ספרות/;

export interface CardLoans { proceeds: number[]; repayments: number[]; amount: number }

/**
 * A card company's loan outside the credit line: one credit paid at once ("זיכוי" / "החזר מיידי") and
 * a series of credit instalments ("תשלומי קרדיט", more than one payment) under the same business.
 * Both statement columns must say so on both sides — never the name or the sign alone; anything less is left as it is.
 */
export function findCardLoans(rows: ParsedCreditRow[]): CardLoans {
  const isProceeds = (r: ParsedCreditRow) => r.amount < 0 && (r.sourceType ?? "").includes("זיכוי") && (r.sourceNote ?? "").includes("החזר מיידי");
  const isRepayment = (r: ParsedCreditRow) => r.amount > 0 && r.paymentCount > 1 && (r.sourceType ?? "").includes("קרדיט") && /תשלומי\s*קרדיט|תשלום\s*\d+\s*מתוך/.test(r.sourceNote ?? "");
  const out: CardLoans = { proceeds: [], repayments: [], amount: 0 };
  const names = new Set(rows.filter(isProceeds).map((r) => r.businessName));
  for (const name of names) {
    const repayments = rows.flatMap((r, i) => (r.businessName === name && isRepayment(r) ? [i] : []));
    if (!repayments.length) continue;
    const proceeds = rows.flatMap((r, i) => (r.businessName === name && isProceeds(r) ? [i] : []));
    out.proceeds.push(...proceeds);out.repayments.push(...repayments);
    out.amount = round2(out.amount - proceeds.reduce((sum, i) => sum + rows[i].amount, 0));
  }
  out.proceeds.sort((a, b) => a - b);out.repayments.sort((a, b) => a - b);
  return out;
}

/** Her answer decides: "financing" moves the loan's rows out of spending; anything else keeps every type. */
export function applyCardLoanAnswer(rows: ParsedCreditRow[], answer: "financing" | "spending" | undefined): ParsedCreditRow[] {
  if (answer !== "financing") return rows;
  const loans = findCardLoans(rows);
  return rows.map((r, i) => loans.proceeds.includes(i) ? { ...r, transactionType: "loan_proceeds" }
    : loans.repayments.includes(i) ? { ...r, transactionType: "loan_repayment" } : r);
}

type Role = "date" | "business" | "amount" | "payments" | "charge" | "type" | "notes";

/**
 * Header keywords → column role. Matched case-insensitively, substring.
 * Order within each list matters only for readability; first column that
 * matches a role wins. "charge" must be distinct from "date" (both contain
 * a date), so its keywords avoid the bare word "תאריך".
 */
const HEADER_MATCHERS: Array<{ role: Role; keywords: string[] }> = [
  { role: "charge", keywords: ["מועד חיוב", "מועד החיוב", "תאריך חיוב", "מועד"] },
  { role: "date", keywords: ["תאריך עסקה", "תאריך רכישה", "תאריך ביצוע", "תאריך"] },
  { role: "business", keywords: ["שם בית עסק", "בית עסק", "שם בית העסק", "שם עסק", "תיאור"] },
  { role: "amount", keywords: ["סכום חיוב", "סכום בש", "סכום בשח", "סכום עסקה", "סכום"] },
  { role: "payments", keywords: ["מספר תשלום", "תשלומים", "מספר תשלומים"] },
  { role: "type", keywords: ["סוג עסקה", "סוג העסקה", "סוג"] },
  { role: "notes", keywords: ["הערות"] },
];

type Cell = string | number | Date | boolean | null | undefined;

/**
 * Revolving-credit ("אשראי מתגלגל") lines: the card company credits back last
 * month's rolled balance and re-charges the new one. These are internal
 * financing movements, not real spending, and the statement's own total
 * excludes them — so we tag them "financing" and keep them out of spend totals.
 */
function isRevolvingCredit(businessName: string): boolean {
  return /אשראי מתגלגל|יתרת אשראי/.test(businessName);
}

/** Normalize the Hebrew "סוג עסקה" value (+ business name) into a stable type. */
function normalizeType(raw: string, amount: number, businessName: string): CreditTransactionType {
  if (isRevolvingCredit(businessName)) return "financing";
  const value = raw.trim();
  if (amount < 0 || value.includes("זיכוי") || value.includes("החזר")) return "refund";
  if (value.includes("הוראת קבע") || value.includes('הו"ק')) return "standing_order";
  if (value.includes("קרדיט") || value.includes("תשלומים") || value.includes("קרדיטק")) return "credit";
  return "regular";
}

function findHeaderRow(rows: Cell[][]): { rowIndex: number; columns: Partial<Record<string, number>> } | null {
  for (let rowIndex = 0; rowIndex < Math.min(rows.length, 30); rowIndex += 1) {
    const row = rows[rowIndex];
    const columns: Partial<Record<string, number>> = {};
    for (let colIndex = 0; colIndex < row.length; colIndex += 1) {
      const cell = String(row[colIndex] ?? "").trim();
      if (!cell) continue;
      for (const matcher of HEADER_MATCHERS) {
        if (columns[matcher.role] !== undefined) continue;
        if (matcher.keywords.some((keyword) => cell.includes(keyword))) {
          columns[matcher.role] = colIndex;
        }
      }
    }
    if (columns.date !== undefined && columns.business !== undefined && columns.amount !== undefined) {
      return { rowIndex, columns };
    }
  }
  return null;
}

function parseCellAmount(value: Cell): number | null {
  if (typeof value === "number") return round2(value);
  if (typeof value === "string") {
    // Normalize the unicode minus (−) credit companies love, strip currency chrome
    const cleaned = value.replace(/[₪,\s]/g, "").replace(/−/g, "-");
    const amount = Number(cleaned);
    return Number.isFinite(amount) ? round2(amount) : null;
  }
  return null;
}

/** Footer/summary rows that must not become transactions. */
const SUMMARY_ROW_PATTERNS = [/סה["״']?כ/, /^סך/, /^total/i, /עסקאות\s*ש?חויבו/, /יתרה לחיוב/];

function isSummaryRow(businessName: string): boolean {
  return SUMMARY_ROW_PATTERNS.some((pattern) => pattern.test(businessName.trim()));
}

interface Payments { count: number; installment: number | null }

/** Payments column: "3", "2 מתוך 6", "1/6". */
function parseCellPayments(value: Cell): Payments {
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) return { count: Math.floor(value), installment: null };
  if (typeof value === "string") {
    const match = /(\d+)\s*(?:מתוך|\/)\s*(\d+)/.exec(value);
    if (match) return { count: Number(match[2]), installment: Number(match[1]) };
    const single = Number(value.trim());
    if (Number.isFinite(single) && single >= 1) return { count: Math.floor(single), installment: null };
  }
  return { count: 1, installment: null };
}

/**
 * Cal has no payments column; the count is in its note ("עסקה ב-2 תשלומים",
 * "עסקה ב-1 תשלומי קרדיט", "תשלום 3 מתוך 12"). Any other note means one payment.
 */
function paymentsFromNote(value: Cell): Payments {
  const text = typeof value === "string" ? value : "";
  const ofTotal = /תשלום\s*(\d+)\s*מתוך\s*(\d+)/.exec(text);
  if (ofTotal) return { count: Number(ofTotal[2]), installment: Number(ofTotal[1]) };
  const inPayments = /ב-?\s*(\d+)\s*תשלומ/.exec(text);
  return { count: inPayments && Number(inPayments[1]) >= 1 ? Number(inPayments[1]) : 1, installment: null };
}

function parseSheet(rows: Cell[][]): ParsedCreditRow[] {
  const header = findHeaderRow(rows);
  if (!header) return [];

  const parsed: ParsedCreditRow[] = [];
  const cardColumn = (rows[header.rowIndex] ?? []).findIndex((cell) => CARD_HEADER.test(String(cell ?? "").replace(/\s+/g, " ").trim()));
  for (let rowIndex = header.rowIndex + 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (!row || row.every((cell) => cell === null || String(cell).trim() === "")) continue;

    const transactionDate = parseCellDate(row[header.columns.date!]);
    const businessName = String(row[header.columns.business!] ?? "").trim();
    const amount = parseCellAmount(row[header.columns.amount!]);
    if (!transactionDate || !businessName || amount === null || amount === 0) continue;
    if (isSummaryRow(businessName)) continue;

    const chargeDate =
      header.columns.charge !== undefined ? parseCellDate(row[header.columns.charge]) : null;
    const payments = header.columns.payments !== undefined ? parseCellPayments(row[header.columns.payments])
      : header.columns.notes !== undefined ? paymentsFromNote(row[header.columns.notes]) : { count: 1, installment: null };
    const typeText = header.columns.type !== undefined ? String(row[header.columns.type] ?? "") : "";
    const noteText = header.columns.notes !== undefined ? String(row[header.columns.notes] ?? "") : "";

    parsed.push({
      transactionDate,
      chargeDate,
      businessName,
      // Sign is kept: negative = זיכוי/refund, so totals come out right
      amount,
      paymentCount: payments.count,
      installmentNumber: payments.installment,
      transactionType: normalizeType(typeText, amount, businessName),
      sourceType: typeText.trim(),
      sourceNote: noteText.trim(),
      ...(cardColumn === -1 ? {} : (() => {
        const label = String(row[cardColumn] ?? "").replace(/\s+/g, " ").trim();
        return { cardLabel: label, cardLastFour: label.match(/(\d{4})(?!.*\d)/)?.[1] ?? null };
      })()),
      raw: Object.fromEntries(row.map((cell, i) => [String(i), cell instanceof Date ? cell.toISOString() : cell])),
    });
  }
  return parsed;
}

/**
 * Parse an Israeli credit-card export (Isracard / Max / Cal / ...) into
 * transaction rows. All sheets are scanned — Max and Cal split domestic and
 * foreign transactions into separate sheets.
 */
export function parseCreditFile(buffer: Buffer): ParsedCreditRow[] {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  } catch {
    throw ApiError.badRequest("הקובץ אינו קובץ אקסל תקין");
  }

  if (workbook.SheetNames.length === 0) throw ApiError.badRequest("הקובץ ריק — לא נמצא גיליון");

  const parsed: ParsedCreditRow[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<Cell[]>(sheet, { header: 1, defval: null });
    parsed.push(...parseSheet(rows));
  }

  if (parsed.length === 0) {
    throw ApiError.badRequest(
      "לא נמצאו עסקאות בקובץ (נדרשות עמודות: תאריך, שם בית עסק, סכום)"
    );
  }
  return parsed;
}
