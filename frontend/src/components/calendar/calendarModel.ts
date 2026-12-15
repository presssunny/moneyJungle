import type { Commitment, CommitmentsMonth, ExpectedIncome } from "../../types/journey.types";
import { certaintyLevel } from "../common/certainty";

/**
 * Display-only helpers for the financial calendar. Nothing here adds money up:
 * every sum on the calendar is the server's (CommitmentsMonth.total / .totals).
 * Dates are handled as "YYYY-MM-DD" strings; "today" always comes from the server.
 */

export type ChipLevel = ReturnType<typeof certaintyLevel>;

export const WEEKDAYS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
export const WEEKDAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

export const KIND_META: Record<string, { icon: string; label: string }> = {
  recurring: { icon: "transactions", label: "תשלום קבוע" },
  subscription: { icon: "document", label: "מנוי" },
  loan: { icon: "bank", label: "הלוואה" },
  reminder: { icon: "alert", label: "תזכורת" },
  credit: { icon: "card", label: "חיוב כרטיס" },
};

export function kindMeta(kind: string): { icon: string; label: string } {
  return KIND_META[kind] ?? { icon: "calendar", label: "התחייבות" };
}

/** "2026-12-15T00:00:00.000Z" | "2026-12-15" → "2026-12-15". */
export function dayKey(date: string): string {
  return date.slice(0, 10);
}

export function isDayKey(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}/.test(value);
}

/** Calendar arithmetic on a server date string (UTC, no browser clock involved). */
export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

export function weekdayOf(day: string): number {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** "2026-12-15" → "יום שלישי · 15/12". */
export function shortDayLabel(day: string): string {
  const [, m, d] = day.split("-");
  return `יום ${WEEKDAY_NAMES[weekdayOf(day)]} · ${d}/${m}`;
}

/** The chip level for an event; null when the server did not say (then no chip is shown). */
export function levelOf(event: Pick<Commitment, "certainty">): ChipLevel | null {
  return event.certainty ? certaintyLevel(event.certainty) : null;
}

/** The chip's words: card bills built from card rows are named for what they are. */
export function chipLabel(event: Pick<Commitment, "source" | "certainty">): string | undefined {
  if (event.source === "card_rows") return "הערכה לפי חיובי הכרטיס";
  if (event.source === "history" && event.certainty === "estimated") return "הערכה לפי חיובים קודמים";
  return undefined;
}

export interface DecisionView {
  text: string;
  tone: "open" | "done" | "auto" | "other";
}

/** Her check of the event, and who made it. "Paid" is never claimed without her decision. */
export function decisionView(event: Pick<Commitment, "decision" | "decisionOrigin" | "kind">): DecisionView {
  switch (event.decision) {
    case "paid":
      if (event.decisionOrigin === "auto") {
        return {
          text: event.kind === "credit" ? "קובץ הכרטיס תואם לפי תאריך · סימון אוטומטי" : "נמצאה שורת בנק תואמת לפי תאריך · סימון אוטומטי",
          tone: "auto",
        };
      }
      return { text: event.decisionOrigin === "user" ? "סימנת: כבר שולם ונכלל ביתרה" : "סומן: כבר שולם", tone: "done" };
    case "unpaid":
      return { text: event.decisionOrigin === "auto" ? "טרם שולם · סימון אוטומטי" : "טרם שולם — לשריין את הסכום", tone: "open" };
    case "duplicate":
      return { text: "כלול בחיוב אחר", tone: "other" };
    default:
      return { text: "נדרשת בדיקה", tone: "open" };
  }
}

/** One event list per day of the shown month (day number → events, server order kept). */
export function groupByDay<T extends { date: string }>(items: readonly T[], monthKey: string): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const item of items) {
    if (item.date.slice(0, 7) !== monthKey) continue;
    const day = Number(item.date.slice(8, 10));
    map.set(day, [...(map.get(day) ?? []), item]);
  }
  return map;
}

/** Per-level marker counts for a day cell (counts of events, never money). */
export function levelCounts(events: readonly Commitment[]): Array<{ level: ChipLevel | "none"; count: number }> {
  const counts = new Map<ChipLevel | "none", number>();
  for (const event of events) {
    const level = levelOf(event) ?? "none";
    counts.set(level, (counts.get(level) ?? 0) + 1);
  }
  return [...counts.entries()].map(([level, count]) => ({ level, count }));
}

/** Events of several loaded months, de-duplicated, inside [from, to] (inclusive), by date. */
export function eventsBetween(months: readonly CommitmentsMonth[], from: string, to: string): Commitment[] {
  const seen = new Set<string>();
  const out: Commitment[] = [];
  for (const month of months) {
    for (const event of month.events) {
      const day = dayKey(event.date);
      const id = `${event.key}|${day}`;
      if (seen.has(id) || day < from || day > to) continue;
      seen.add(id);
      out.push(event);
    }
  }
  return out.sort((a, b) => (dayKey(a.date) < dayKey(b.date) ? -1 : dayKey(a.date) > dayKey(b.date) ? 1 : 0));
}

export function incomesOf(month: CommitmentsMonth | null | undefined): ExpectedIncome[] {
  const list = month?.expectedIncome;
  return Array.isArray(list) ? list : [];
}
