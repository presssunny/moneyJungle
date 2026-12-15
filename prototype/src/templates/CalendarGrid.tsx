import { Money } from "../components/ui";
import type { DayInfo } from "../data/types";
import { daysInMonth, firstWeekday, TODAY } from "../lib/format";
import type { Month } from "../types";

const WEEKDAYS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];

export function CalendarGrid({ month, days, onPick }: { month: Month; days: DayInfo[]; onPick: (day: number) => void }) {
  const lead = firstWeekday(month);
  const total = daysInMonth(month);
  const isNow = month.y === TODAY.y && month.m === TODAY.m;
  const cells: (number | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: total }, (_, i) => i + 1)];
  return (
    <div className="pj-cal" role="grid" aria-label="לוח שנה חודשי">
      <div className="pj-cal-head" role="row">{WEEKDAYS.map((w) => <span key={w} role="columnheader">{w}</span>)}</div>
      <div className="pj-cal-body">
        {cells.map((d, i) => {
          if (d === null) return <span key={`e${i}`} className="pj-cal-empty" role="gridcell" />;
          const info = days.find((x) => x.day === d);
          return (
            <button key={d} type="button" role="gridcell" className={`pj-cal-day ${info ? "pj-cal-has" : ""} ${isNow && d === TODAY.d ? "pj-cal-today" : ""}`} onClick={() => onPick(d)}
              aria-label={`${d} בחודש${info ? ", יש תשלומים" : ""}${isNow && d === TODAY.d ? ", היום" : ""}`}>
              <span className="pj-cal-num"><bdi className="pj-num">{d}</bdi></span>
              {info && <><span className="pj-cal-dot" aria-hidden="true" /><span className="pj-cal-total"><Money v={info.total} size="dense" /></span></>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
