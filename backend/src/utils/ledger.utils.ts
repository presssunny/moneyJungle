import { round2 } from "./money.utils";

export type LedgerPeriodQuery = { year?: number; month?: number; period?: "month" | "year" | "all"; from?: string; to?: string };
export type EffectiveRange = { kind: "month" | "year" | "all" | "range"; from: string | null; to: string | null };
const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The one period both ledgers read (P0). A custom from/to IS the period — it overrides the selected month, both days
 * inclusive; a missing `from` means "from the first record", a missing `to` "through the last". Without a custom range:
 * `period=year` is the selected month's calendar year, `period=all` every record, otherwise the selected month.
 * Returns the Prisma date filter and the effective range to show her (to inclusive; null = open end).
 */
export function ledgerPeriod(year: number, month: number, query: LedgerPeriodQuery): { where: { gte?: Date; lt?: Date }; range: EffectiveRange } {
  if (query.from || query.to) {
    const where = { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lt: new Date(new Date(query.to).getTime() + DAY) } : {}) };
    return { where, range: { kind: "range", from: query.from ?? null, to: query.to ?? null } };
  }
  if (query.period === "all") return { where: {}, range: { kind: "all", from: null, to: null } };
  const start = new Date(Date.UTC(year, query.period === "year" ? 0 : month - 1, 1));
  const end = new Date(Date.UTC(query.period === "year" ? year + 1 : year, query.period === "year" ? 0 : month, 1));
  return { where: { gte: start, lt: end }, range: { kind: query.period === "year" ? "year" : "month", from: iso(start), to: iso(new Date(end.getTime() - DAY)) } };
}

/** A reversed custom range is an error she must see, never an empty result. */
export const rangeInOrder = (q: { from?: string; to?: string }) => !(q.from && q.to && q.from > q.to);
export const REVERSED_RANGE_MESSAGE = "תאריך ההתחלה מאוחר מתאריך הסיום";

export interface LedgerKey { source: string; id: number; date: Date; amount: number }

/** Newest first, then by id, so a page boundary never reshuffles between requests. */
export function orderLedgerKeys(keys: LedgerKey[]) {
  return [...keys].sort((a, b) => b.date.getTime() - a.date.getTime() || b.id - a.id || a.source.localeCompare(b.source));
}

/** The filtered rows' own count and sum — a filter result, never a monthly total. */
export function filteredSummary(keys: LedgerKey[]) {
  return { filteredCount: keys.length, filteredTotal: round2(keys.reduce((sum, key) => sum + Math.round(key.amount * 100), 0) / 100) };
}

/** A page past the end — the last row deleted, or a stale link — is the last page, never an empty one. */
export function clampPage(page: number, pageSize: number, count: number) {
  return Math.min(page, Math.max(1, Math.ceil(count / pageSize)));
}
