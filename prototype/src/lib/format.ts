import type { Month } from "../types";

const MINUS = "−";
export const MASKED = "••••";
export const TODAY = { y: 2026, m: 12, d: 15 };
export const FIRST_DATA: Month = { y: 2026, m: 6 };
export const LAST_DATA: Month = { y: 2026, m: 12 };

const MONTH_NAMES = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

export function formatMoney(n: number, opts: { exact?: boolean; sign?: "auto" | "plus" | "minus" | "none" } = {}): string {
  const digits = opts.exact ? 2 : 0;
  const body = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const mode = opts.sign ?? "none";
  const sign = mode === "plus" ? "+" : mode === "minus" ? MINUS : mode === "auto" && n < 0 ? MINUS : "";
  return `${sign}₪${body}`;
}

export function monthName(m: Month): string { return MONTH_NAMES[m.m - 1]; }
export function monthLabel(m: Month): string { return `${monthName(m)} ${m.y}`; }
export function monthKey(m: Month): string { return `${m.y}-${String(m.m).padStart(2, "0")}`; }
export function parseMonthKey(raw: string | null): Month | null {
  const hit = raw ? /^(\d{4})-(\d{2})$/.exec(raw) : null;
  if (!hit) return null;
  const m = Number(hit[2]);
  return m >= 1 && m <= 12 ? { y: Number(hit[1]), m } : null;
}
export function shiftMonth(m: Month, by: number): Month {
  const idx = m.y * 12 + (m.m - 1) + by;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}
export function monthIndex(m: Month): number { return m.y * 12 + m.m; }
export function hasMonthData(m: Month): boolean { return monthIndex(m) >= monthIndex(FIRST_DATA) && monthIndex(m) <= monthIndex(LAST_DATA); }
export function daysInMonth(m: Month): number { return new Date(m.y, m.m, 0).getDate(); }
export function firstWeekday(m: Month): number { return new Date(m.y, m.m - 1, 1).getDay(); }
export function pad2(n: number): string { return String(n).padStart(2, "0"); }

/** Accepts "1,234.50", "₪300", "300"; anything else (empty, text, negative, zero) is null so a form can block saving. */
export function parseAmount(raw: string, opts: { allowZero?: boolean; signed?: boolean } = {}): number | null {
  const clean = raw.replace(/[₪,\s]/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(clean)) return null;
  const n = Number(clean);
  if (n < 0) return opts.signed === true ? n : null;
  return n > 0 || (opts.allowZero === true && n === 0) ? n : null;
}

export type StrictAmount = { ok: true; value: number } | { ok: false; reason: string };
const GROUPED_AMOUNT = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/;
const PLAIN_AMOUNT = /^\d+(\.\d{1,2})?$/;

/** Savings goals only: commas must group exactly three digits ("12,000"), so "12,00" is rejected instead of guessed. */
export function parseAmountStrict(raw: string, opts: { allowZero?: boolean; signed?: boolean } = {}): StrictAmount {
  const clean = raw.replace(/[₪\s]/g, "");
  const negative = clean.startsWith("-");
  const body = negative ? clean.slice(1) : clean;
  if (!GROUPED_AMOUNT.test(body) && !PLAIN_AMOUNT.test(body)) {
    return { ok: false, reason: body.includes(",") ? "פסיק מפריד אלפים חייב לבוא אחרי שלוש ספרות בדיוק, למשל 12,000" : "סכום לא תקין: ספרות בלבד, עד שתי ספרות אחרי הנקודה" };
  }
  const n = Number(body.replace(/,/g, ""));
  if (negative && opts.signed !== true) return { ok: false, reason: "הסכום לא יכול להיות שלילי" };
  if (n === 0) return opts.allowZero === true ? { ok: true, value: 0 } : { ok: false, reason: "הסכום חייב להיות גדול מאפס" };
  return { ok: true, value: negative ? -n : n };
}

/** "12,000" for an amount shown back to the user inside an input. */
export function groupAmount(n: number): string { return n.toLocaleString("en-US", { maximumFractionDigits: 2 }); }

/** "DD.MM.YYYY" or "DD.MM" (current year); returns null for a date that does not exist. */
export function parseDateInput(raw: string): { d: number; m: number; y: number; mk: string; short: string } | null {
  const hit = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/.exec(raw.trim());
  if (!hit) return null;
  const d = Number(hit[1]);
  const m = Number(hit[2]);
  const y = hit[3] ? Number(hit[3]) : TODAY.y;
  if (m < 1 || m > 12 || d < 1 || d > new Date(y, m, 0).getDate()) return null;
  return { d, m, y, mk: `${y}-${pad2(m)}`, short: `${pad2(d)}.${pad2(m)}` };
}

export const round2 = (n: number): number => Math.round(n * 100) / 100;
export function sum(values: number[]): number { return round2(values.reduce((s, v) => s + v, 0)); }
