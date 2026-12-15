import { useState } from "react";
import { Link } from "react-router-dom";
import type { Commitment, CommitmentsMonth } from "../../types/journey.types";
import type { AsyncResource } from "../../hooks/useAsync";
import { AsyncSection } from "../common/AsyncSection";
import { Countdown } from "../common/Countdown";
import { DataGapNotice } from "../common/DataGapNotice";
import { SegmentedControl } from "../common/SegmentedControl";
import { SkeletonRows } from "../common/Skeleton";
import { DecisionState, EventAmount, EventChip, KindIcon } from "./EventBits";
import { CardIdentityMark } from "../credit/CardIdentityMark";
import type { WalletCard } from "../credit/walletModel";
import { addDays, dayKey, eventsBetween, kindMeta, levelOf, shortDayLabel } from "./calendarModel";

type Horizon = "7" | "14" | "30";
const HORIZONS: Array<{ value: Horizon; label: string }> = [
  { value: "7", label: "7 ימים" },
  { value: "14", label: "14 ימים" },
  { value: "30", label: "30 ימים" },
];

interface HorizonTimelineProps {
  /** The server's today; null = not known, so no horizon can be drawn honestly. */
  today: string | null;
  /** The months that cover today … today + 30 (fetched with getCommitmentsMonth). */
  months: AsyncResource<CommitmentsMonth[]>;
  /** True while the sources of the server's today are still loading. */
  pending: boolean;
  onDecide: (event: Commitment, candidates: Commitment[]) => void;
  /** UX2: the wallet's cards, so a card bill carries its unverified-identity marker. Absent = today's markup. */
  cards?: WalletCard[];
}

/** "הקרוב": the next 7/14/30 days as a vertical timeline that crosses month boundaries. */
export function HorizonTimeline({ today, months, pending, onDecide, cards }: HorizonTimelineProps) {
  const [horizon, setHorizon] = useState<Horizon>("14");

  return (
    <section className="cal-horizon" aria-labelledby="cal-horizon-title">
      <header className="cal-section-head">
        <h3 id="cal-horizon-title" className="cal-section-title">
          הקרוב
        </h3>
        <SegmentedControl label="טווח הימים הקרובים" options={HORIZONS} value={horizon} onChange={(v) => setHorizon(v as Horizon)} />
      </header>

      {!today && pending ? (
        <SkeletonRows rows={4} label="טוען את הימים הקרובים" />
      ) : !today ? (
        <DataGapNotice title="תאריך היום לא התקבל מהשרת" tone="missing">
          <p>בלי תאריך מהשרת לא מוצגת רשימת הימים הקרובים, כדי לא לחשב לפי שעון המכשיר. לוח החודש למטה עדיין מלא.</p>
        </DataGapNotice>
      ) : (
        <AsyncSection resource={months} errorTitle="לא הצלחנו לטעון את הימים הקרובים" skeleton={<SkeletonRows rows={4} label="טוען את הימים הקרובים" />}>
          {(loaded) => {
            const end = addDays(today, Number(horizon));
            const events = eventsBetween(loaded, today, end);
            if (!events.length) {
              return (
                <p className="cal-empty">
                  אין התחייבויות רשומות ב־{horizon} הימים הקרובים. אין בכך אישור שלא יהיו הוצאות.
                </p>
              );
            }
            const candidates = loaded.flatMap((m) => m.events);
            return (
              <ol className="timeline cal-timeline" aria-label={`התחייבויות ב־${horizon} הימים הקרובים`}>
                {events.map((event) => {
                  const day = dayKey(event.date);
                  return (
                    <li key={`${event.key}|${day}`} className={`timeline-item cal-timeline-item cal-kind-row-${event.kind}`}>
                      <span className="timeline-dot" data-level={levelOf(event) ?? "none"} aria-hidden="true" />
                      <div className="cal-timeline-when">
                        <time dateTime={day}>{shortDayLabel(day)}</time>
                        <Countdown date={day} today={today} />
                      </div>
                      <div className="cal-timeline-body">
                        <div className="cal-timeline-title">
                          <KindIcon kind={event.kind} />
                          <Link to={event.to}>{event.name}</Link>
                          {cards && event.cardId != null && <CardIdentityMark card={cards.find((c) => c.id === event.cardId)} cards={cards} />}
                          <span className="cal-kind-label">{kindMeta(event.kind).label}</span>
                        </div>
                        <div className="cal-timeline-figures">
                          <EventAmount amount={event.amount} basis={event.basis} />
                          <EventChip event={event} />
                        </div>
                        <div className="cal-timeline-foot">
                          <DecisionState event={event} />
                          <button type="button" className="cal-check-btn" onClick={() => onDecide(event, candidates)} aria-label={`בדיקת ${event.name}`}>
                            בדיקה
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            );
          }}
        </AsyncSection>
      )}
    </section>
  );
}
