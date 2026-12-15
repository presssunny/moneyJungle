import type { Commitment, ExpectedIncome } from "../../types/journey.types";
import { HEBREW_MONTHS } from "../../utils/format";
import { daysInMonth, levelCounts, WEEKDAY_NAMES, WEEKDAYS } from "./calendarModel";

interface MonthGridProps {
  year: number;
  month: number;
  eventsByDay: Map<number, Commitment[]>;
  incomeByDay: Map<number, ExpectedIncome[]>;
  /** The server's today ("YYYY-MM-DD"), or null when the server did not send it. */
  today: string | null;
  selectedDay: number | null;
  onSelectDay: (day: number) => void;
}

const LEVEL_WORDS: Record<string, string> = {
  verified: "מאומת",
  reported: "דיווח שלך",
  rule: "לפי כלל",
  estimated: "הערכה",
  unknown: "לא ידוע",
  none: "בלי סימון ודאות",
};

/**
 * Sunday-first month grid (Israel). Each day is a ≥44px button with one dot per
 * certainty level (and its count) and a separate marker for expected income.
 * The grid shows counts only — names and amounts live in the agenda and the day panel.
 */
export function MonthGrid({ year, month, eventsByDay, incomeByDay, today, selectedDay, onSelectDay }: MonthGridProps) {
  const total = daysInMonth(year, month);
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: total }, (_, i) => i + 1),
  ];

  return (
    <div className="cal-grid" role="group" aria-label={`לוח ${HEBREW_MONTHS[month - 1]} ${year}`}>
      {WEEKDAYS.map((weekday, i) => (
        <div key={weekday} className="cal-weekday" aria-hidden="true" title={WEEKDAY_NAMES[i]}>
          {weekday}
        </div>
      ))}
      {cells.map((day, index) => {
        if (day === null) return <div key={`empty-${index}`} className="cal-cell cal-cell-empty" aria-hidden="true" />;
        const events = eventsByDay.get(day) ?? [];
        const incomes = incomeByDay.get(day) ?? [];
        const levels = levelCounts(events);
        const key = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const isToday = key === today;
        const isPast = today !== null && key < today;
        const parts = [
          `${day} ב${HEBREW_MONTHS[month - 1]}`,
          isToday ? "היום" : "",
          events.length ? `${events.length} התחייבויות` : "אין התחייבויות",
          ...levels.map((l) => `${l.count} ${LEVEL_WORDS[l.level] ?? l.level}`),
          incomes.length ? `${incomes.length} הכנסה צפויה` : "",
        ].filter(Boolean);
        const classes = [
          "cal-cell",
          events.length || incomes.length ? "cal-cell-busy" : "",
          isToday ? "cal-cell-today" : "",
          isPast ? "cal-cell-past" : "",
          selectedDay === day ? "cal-cell-selected" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={day}
            type="button"
            className={classes}
            aria-label={parts.join(", ")}
            aria-current={isToday ? "date" : undefined}
            aria-pressed={selectedDay === day}
            onClick={() => onSelectDay(day)}
          >
            <span className="cal-cell-day" aria-hidden="true">
              {day}
            </span>
            {events.length > 0 && (
              <span className="cal-cell-count" aria-hidden="true">
                {events.length}
              </span>
            )}
            <span className="cal-cell-markers" aria-hidden="true">
              {levels.map((l) => (
                <span key={l.level} className="cal-marker">
                  <span className="cal-dot" data-level={l.level} />
                  {l.count > 1 && <span className="cal-marker-count">{l.count}</span>}
                </span>
              ))}
              {incomes.length > 0 && <span className="cal-income-marker" title="הכנסה צפויה" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
