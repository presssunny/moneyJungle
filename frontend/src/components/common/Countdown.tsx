import { formatDate } from "../../utils/format";

const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" (or a longer ISO string; only the calendar date is read) → UTC day number. null if not a date. */
function dayNumber(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  // Reject impossible dates such as 2026-02-31 instead of rolling them over.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(t / DAY_MS);
}

/** Calendar-day difference `date − today`, from date strings only (no browser clock, no time zone). */
export function dayDifference(date: string, today: string): number | null {
  const a = dayNumber(date);
  const b = dayNumber(today);
  return a === null || b === null ? null : a - b;
}

/** "היום" · "מחר" · "בעוד N ימים" · "אתמול" · "לפני N ימים"; null when either date is unreadable. */
export function countdownText(date: string, today: string): string | null {
  const diff = dayDifference(date, today);
  if (diff === null) return null;
  if (diff === 0) return "היום";
  if (diff === 1) return "מחר";
  if (diff === -1) return "אתמול";
  return diff > 0 ? `בעוד ${diff} ימים` : `לפני ${-diff} ימים`;
}

/**
 * Days until (or since) a date, relative to the server's `today` — never the browser's clock.
 * Rendered in <time dateTime> with the full date as a tooltip. An unreadable date reads "לא ידוע".
 */
export function Countdown({ date, today, className = "" }: { date: string; today: string; className?: string }) {
  const text = countdownText(date, today);
  if (text === null) return <span className={`countdown countdown-unknown ${className}`.trim()}>לא ידוע</span>;
  const diff = dayDifference(date, today) ?? 0;
  const tense = diff === 0 ? "countdown-today" : diff > 0 ? "countdown-future" : "countdown-past";
  return (
    <time className={`countdown ${tense} ${className}`.trim()} dateTime={date.slice(0, 10)} title={formatDate(date.slice(0, 10))}>
      {text}
    </time>
  );
}
