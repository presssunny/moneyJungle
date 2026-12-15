import { Link } from "react-router-dom";
import type { Commitment } from "../../types/journey.types";
import { DecisionState, EventAmount, EventChip, KindIcon } from "./EventBits";
import { CardIdentityMark } from "../credit/CardIdentityMark";
import type { WalletCard } from "../credit/walletModel";
import { shortDayLabel } from "./calendarModel";

interface MonthAgendaProps {
  monthKey: string;
  eventsByDay: Map<number, Commitment[]>;
  today: string | null;
  selectedDay: number | null;
  onOpenDay: (day: number) => void;
  onDecide: (event: Commitment) => void;
  /** UX2: the wallet's cards, so a card bill carries its unverified-identity marker. Absent = today's markup. */
  cards?: WalletCard[];
}

/**
 * The month as a list, grouped by day — the primary view on a phone and the
 * place every event of the month is spelled out (`.calendar-event`, one per event).
 */
export function MonthAgenda({ monthKey, eventsByDay, today, selectedDay, onOpenDay, onDecide, cards }: MonthAgendaProps) {
  const days = [...eventsByDay.keys()].sort((a, b) => a - b);
  return (
    <ol className="cal-agenda" aria-label="התחייבויות החודש לפי יום">
      {days.map((day) => {
        const key = `${monthKey}-${String(day).padStart(2, "0")}`;
        const events = eventsByDay.get(day) ?? [];
        return (
          <li
            key={day}
            className={`cal-agenda-day ${key === today ? "is-today" : ""} ${selectedDay === day ? "is-selected" : ""} ${today && key < today ? "is-past" : ""}`}
          >
            <button type="button" className="cal-agenda-date" onClick={() => onOpenDay(day)} aria-label={`פרטי ${shortDayLabel(key)}`}>
              <span className="cal-agenda-daynum">{day}</span>
              <span className="cal-agenda-dayname">{shortDayLabel(key)}</span>
              {key === today && <span className="cal-today-tag">היום</span>}
            </button>
            <ul className="cal-agenda-events">
              {events.map((event) => (
                <li key={event.key} className={`calendar-event calendar-event-${event.kind}`} title={event.name}>
                  <KindIcon kind={event.kind} />
                  <div className="cal-event-main">
                    <Link to={event.to} className="calendar-event-title">
                      {event.name}
                    </Link>
                    <div className="cal-event-meta">
                      {cards && event.cardId != null && <CardIdentityMark card={cards.find((c) => c.id === event.cardId)} cards={cards} />}
                      <EventChip event={event} />
                      <DecisionState event={event} />
                    </div>
                  </div>
                  <div className="cal-event-side">
                    <span className="mono calendar-event-amount">
                      <EventAmount amount={event.amount} basis={event.basis} />
                    </span>
                    <button type="button" className="cal-check-btn" onClick={() => onDecide(event)} aria-label={`בדיקת ${event.name}`}>
                      בדיקה
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}
