import { Link } from "react-router-dom";
import type { Commitment, ExpectedIncome } from "../../types/journey.types";
import { Countdown } from "../common/Countdown";
import { Drawer } from "../common/Drawer";
import { DecisionState, EventAmount, EventChip, KindIcon } from "./EventBits";
import { ExpectedIncomeList } from "./ExpectedIncomeList";
import { kindMeta, shortDayLabel } from "./calendarModel";

interface DayDrawerProps {
  /** "YYYY-MM-DD" of the open day; null = closed. */
  day: string | null;
  today: string | null;
  events: readonly Commitment[];
  incomes: readonly ExpectedIncome[];
  onClose: () => void;
  onDecide: (event: Commitment) => void;
}

/** One day in detail: every commitment with its certainty, her check, and a way to update it. */
export function DayDrawer({ day, today, events, incomes, onClose, onDecide }: DayDrawerProps) {
  return (
    <Drawer title={day ? shortDayLabel(day) : "פרטי היום"} open={day !== null} onClose={onClose}>
      {day && (
        <div className="cal-day">
          {today && (
            <p className="cal-day-countdown">
              <Countdown date={day} today={today} />
            </p>
          )}
          <h3 className="cal-section-title">התחייבויות</h3>
          {events.length ? (
            <ul className="cal-day-list">
              {events.map((event) => (
                <li key={event.key} className={`cal-day-item cal-kind-row-${event.kind}`}>
                  <div className="cal-day-item-head">
                    <KindIcon kind={event.kind} />
                    <Link to={event.to} className="cal-day-item-name">
                      {event.name}
                    </Link>
                    <span className="cal-kind-label">{kindMeta(event.kind).label}</span>
                  </div>
                  <div className="cal-day-item-figures">
                    <EventAmount amount={event.amount} basis={event.basis} />
                    <EventChip event={event} />
                  </div>
                  <div className="cal-day-item-foot">
                    <DecisionState event={event} />
                    <button type="button" className="cal-check-btn" onClick={() => onDecide(event)}>
                      עדכון הבדיקה
                    </button>
                  </div>
                  {event.note && <p className="cal-day-note">הסבר שנשמר: {event.note}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="cal-empty">אין התחייבויות רשומות ביום הזה. אין בכך אישור שלא יהיו הוצאות.</p>
          )}
          {incomes.length > 0 && (
            <section className="cal-day-income" aria-labelledby="cal-day-income-title">
              <h3 id="cal-day-income-title" className="cal-section-title cal-income-title">
                הכנסה צפויה
              </h3>
              <p className="cal-hint">מוצגת בנפרד ולא נספרת בסכום ההתחייבויות.</p>
              <ExpectedIncomeList items={incomes} compact />
            </section>
          )}
        </div>
      )}
    </Drawer>
  );
}
