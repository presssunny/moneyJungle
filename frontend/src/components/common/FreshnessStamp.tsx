import { Icon } from "./Icon";

/** "YYYY-MM-DD…" → "DD/MM" (UTC, like formatDate); null when the string is not a date. */
function dayMonth(date: string): string | null {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** How fresh a source is: "נתוני בנק עד 02/12", or a plain "unknown" when there is no date. */
export function FreshnessStamp({ label, date }: { label: string; date: string | null }) {
  const shown = date ? dayMonth(date) : null;
  if (!date || !shown) {
    return (
      <span className="freshness-stamp freshness-stamp-unknown">
        <Icon name="calendar" size={14} />
        {label}: תאריך עדכון לא ידוע
      </span>
    );
  }
  return (
    <span className="freshness-stamp">
      <Icon name="calendar" size={14} />
      {label} עד{" "}
      <time dateTime={date}>
        <bdi>{shown}</bdi>
      </time>
    </span>
  );
}
