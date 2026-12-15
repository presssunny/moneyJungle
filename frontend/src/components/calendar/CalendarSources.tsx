import type { CommitmentsMonth, FinancialStatus } from "../../types/journey.types";
import type { AsyncResource } from "../../hooks/useAsync";
import { DataGapNotice } from "../common/DataGapNotice";
import { FreshnessStamp } from "../common/FreshnessStamp";

interface CalendarSourcesProps {
  month: CommitmentsMonth;
  status: AsyncResource<FinancialStatus>;
  /** Whether the server sent its own today (else the countdowns are not shown). */
  hasServerToday: boolean;
}

/** What the calendar is built from, how fresh each source is, and the gaps that change its figures. */
export function CalendarSources({ month, status, hasServerToday }: CalendarSourcesProps) {
  // A mocked or partial status may not carry `sources`; the panel then says so instead of failing.
  const listed: unknown = status.data?.sources;
  const sources: FinancialStatus["sources"] = Array.isArray(listed) ? (listed as FinancialStatus["sources"]) : [];
  const unknownCount = month.total.unknownCount;
  const estimatedCount = month.events.filter((e) => e.basis === "estimate" || e.basis === "last_debit" || e.certainty === "estimated").length;
  const missingCertainty = month.events.filter((e) => !e.certainty).length;

  return (
    <section className="cal-sources" aria-labelledby="cal-sources-title">
      <h3 id="cal-sources-title" className="cal-section-title">
        על מה הלוח מבוסס
      </h3>
      <p className="cal-hint">
        תשלומים קבועים, מנויים, לוחות הלוואות, חיובי כרטיס ותזכורות שרשומים במערכת. הלוח לא מוסיף, לא מקזז ולא מחבר
        אותם לתזרים הבנק או לסיכומי ההוצאות.
      </p>
      {sources.length > 0 ? (
        <ul className="cal-source-list">
          {sources.map((source) => (
            <li key={source.key} className="cal-source">
              <FreshnessStamp label={source.name} date={source.observedTo ?? source.asOf} />
              {source.limitation && <span className="cal-source-limit">{source.limitation}</span>}
            </li>
          ))}
        </ul>
      ) : status.error ? (
        <p className="text-muted">לא הצלחנו לטעון את רשימת המקורות ועדכניותם.</p>
      ) : status.loading ? (
        <p className="text-muted" role="status">
          טוען מקורות…
        </p>
      ) : (
        <p className="text-muted">אין מקורות נתונים מחוברים — הלוח מבוסס רק על מה שהוזן ידנית.</p>
      )}

      <div className="cal-gaps">
        {unknownCount > 0 && (
          <DataGapNotice title={`${unknownCount} התחייבויות בלי סכום החודש`} tone="warning">
            <p>הן מופיעות בלוח אבל לא נספרות בסכום, ולכן הסכום הצפוי הוא "לפחות".</p>
          </DataGapNotice>
        )}
        {month.possibleCardOverlap && (
          <DataGapNotice title="ייתכן שתשלום קבוע בכרטיס כלול גם בחיוב הכרטיס" tone="warning">
            <p>אין עדיין קישור ביניהם, ולכן אפשר לסמן אחד מהם כ"כלול בחיוב אחר" בבדיקה.</p>
          </DataGapNotice>
        )}
        {estimatedCount > 0 && (
          <DataGapNotice title={`${estimatedCount} סכומים החודש הם הערכה`}>
            <p>לפי החיוב האחרון, חיובי הכרטיס הידועים או אומדן — לא סכום שדווח מהמקור.</p>
          </DataGapNotice>
        )}
        {missingCertainty > 0 && month.events.length > 0 && missingCertainty === month.events.length && (
          <DataGapNotice title="מידת הוודאות של האירועים לא התקבלה">
            <p>האירועים מוצגים בלי תווית ודאות. זה לא אומר שהם מאומתים.</p>
          </DataGapNotice>
        )}
        {!hasServerToday && (
          <DataGapNotice title="תאריך היום לא התקבל מהשרת" tone="missing">
            <p>לכן לא מסומן "היום" בלוח ולא מוצגים הימים הקרובים.</p>
          </DataGapNotice>
        )}
      </div>
    </section>
  );
}
