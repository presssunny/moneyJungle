/** Formatting helpers — all display formatting lives here. */
import type { AmountBasis, KnownSum } from "../types/models";

/**
 * Privacy mode ("הסתרת סכומים"). formatCurrency returns plain strings to ~70
 * call sites, so it cannot read React context; PrivacyProvider sets this
 * module-level flag instead (before its children render) and remounts the
 * routed content so every string is formatted again. Off by default, so code
 * outside the provider (tests, the CRM, the login gate) is never masked.
 */
let amountsMasked = false;

/** The text shown in place of every amount while privacy mode is on. */
export const MASKED_AMOUNT = "•••• ₪";

/** Called only by PrivacyProvider. */
export function setAmountsMasked(masked: boolean): void {
  amountsMasked = masked;
}

export function areAmountsMasked(): boolean {
  return amountsMasked;
}

export interface CurrencyFormatOptions {
  sign?: boolean;
  exact?: boolean;
}

/** What an amount the data does not have reads as — never ₪0 (Banker: null → "לא ידוע"). */
export const UNKNOWN_AMOUNT = "לא ידוע";

/**
 * UX2 entry condition: `null` (the server's "not known") and NaN/±Infinity are not amounts —
 * they read UNKNOWN_AMOUNT. `undefined` deliberately still reads ₪0: the codebase is not
 * strictNullChecks-clean and some callers pass a missing optional sum / record key meaning
 * "nothing yet". Numeric strings (Prisma decimals) still format as before.
 * For a new amount on screen prefer <MoneyValue amount={number | null}>, which also gives a
 * spoken "סכום מוסתר" in privacy mode.
 */
function isUnknownAmount(amount: number | null | undefined): boolean {
  return amount === null || (typeof amount === "number" && !Number.isFinite(amount));
}

/**
 * Screen formatter: identical to formatCurrencyExact, except that it returns
 * MASKED_AMOUNT while privacy mode is on. Use it for anything drawn on screen
 * (text, aria-label, title) — a hidden amount must not leak through either.
 * An unknown amount (null) reads "לא ידוע" in both modes: there is no figure to hide.
 */
export function formatCurrency(amount: number | null | undefined, options?: CurrencyFormatOptions): string {
  if (isUnknownAmount(amount)) return UNKNOWN_AMOUNT;
  if (amountsMasked) return MASKED_AMOUNT;
  return formatCurrencyExact(amount, options);
}

/**
 * Never masked — for what leaves the screen on purpose: file exports, print/PDF,
 * clipboard text, and an input's prefilled value. ("Exact" here means "unmasked";
 * agorot are still the `exact` option.)
 * `exact` keeps the agorot (₪1,234.50) — for a figure compared against a bank's own.
 */
export function formatCurrencyExact(amount: number | null | undefined, options?: CurrencyFormatOptions): string {
  if (isUnknownAmount(amount)) return UNKNOWN_AMOUNT;
  const value = amount ?? 0;
  const formatted = new Intl.NumberFormat("he-IL", {
    style: "currency",
    currency: "ILS",
    minimumFractionDigits: options?.exact ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(Math.abs(value));
  if (options?.sign && value !== 0) {
    return `${value > 0 ? "+" : "-"}${formatted}`;
  }
  return value < 0 ? `-${formatted}` : formatted;
}

export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return "";
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString("he-IL", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
}

export function calculatePercent(used: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((used / total) * 1000) / 10;
}

export const HEBREW_MONTHS = [
  "ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני",
  "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר",
];

/** "2026-07" → "יולי 2026" */
export function formatMonthKey(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return `${HEBREW_MONTHS[month - 1]} ${year}`;
}

export function currentMonthKey(): string {
  return new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Jerusalem",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()).slice(0,7);
}

export function shiftMonthKey(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split("-").map(Number);
  const d = new Date(year, month - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** The words that say an amount is not a stated figure — shown next to it. */
export function amountBasisNote(basis: AmountBasis): string | null {
  return basis === "last_debit" ? "לפי החיוב האחרון" : basis === "estimate" ? "אומדן" : null;
}

export function formatKnownSum({ knownTotal, unknownCount }: KnownSum): string {
  if (!unknownCount) return formatCurrency(knownTotal);
  const missing = `${unknownCount} בלי סכום`;
  return knownTotal > 0 ? `לפחות ${formatCurrency(knownTotal)} · עוד ${missing}` : `סכום לא ידוע · ${missing}`;
}

/** A card's last four digits, or a plain statement that they are not known (C2: a card may have none). */
export function cardDigits(lastFour: string | null | undefined): string {
  return lastFour ?? "ספרות לא ידועות";
}

/** Chart axis tick ("₪12K"); masked like formatCurrency in privacy mode. */
export function formatCompactCurrency(value: number): string {
  return amountsMasked ? MASKED_AMOUNT : `₪${(value / 1000).toFixed(0)}K`;
}

/** "1,234.5 ₪" as some labels have always written it; masked like formatCurrency in privacy mode. */
export function formatAmountText(value: number): string {
  return amountsMasked ? MASKED_AMOUNT : `${value.toLocaleString("he-IL")} ₪`;
}
