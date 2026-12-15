import { CertaintyChip } from "../common/CertaintyChip";
import { Countdown, dayDifference } from "../common/Countdown";
import { useDesign } from "../../design/designMode";
import { certaintyLevel } from "../common/certainty";
import { MoneyValue } from "../common/MoneyValue";
import { formatDate } from "../../utils/format";
import { SOURCE_TEXT, cycleBankStatus, identityWarnings, installmentText, type BankStatus, type CycleView, type NextDebitView, type WalletCard } from "./walletModel";
import type { CardChargeReport } from "../../types/models";
import type { ReactNode } from "react";

/** One card as a premium card visual. Identity notes sit under it as warnings — they never block a choice. */
export function WalletCardArt({ card, cards, next, selected, onSelect }: { card: WalletCard; cards: WalletCard[]; next: NextDebitView | null; selected: boolean; onSelect: () => void }) {
  const warnings = identityWarnings(card, cards);
  const design = useDesign();
  const list = warnings.length > 0 && (
    <ul className="wallet-warnings" aria-label={`הערות זיהוי · ${card.name}`}>
      {warnings.map((text) => <li key={text}><span aria-hidden="true">⚠ </span>{text}</li>)}
    </ul>
  );
  return (
    <div className="wallet-slot">
      <button type="button" className="card-art wallet-art" aria-pressed={selected} onClick={onSelect} data-issuer={card.issuer}>
        <span className="wallet-art-top"><span>{card.issuer}</span><span className="wallet-art-chip" aria-hidden="true" /></span>
        <strong className="wallet-art-name">{card.name}</strong>
        <span className="wallet-art-number">
          {card.lastFour ? <bdi dir="ltr"><span aria-hidden="true">•••• </span>{card.lastFour}</bdi> : "ספרות לא ידועות"}
        </span>
        <span className="wallet-art-next" data-certainty={design !== "0" && next ? certaintyLevel(next.certainty) : undefined}>
          <span>החיוב הבא:</span>{" "}
          {next ? <><MoneyValue amount={next.amount} /> · <time dateTime={next.date}>{formatDate(next.date)}</time></> : "לא ידוע"}
        </span>
        <span className="wallet-art-month"><MoneyValue amount={card.total} /> <small>בחודש הנבחר</small></span>
      </button>
      {list && (design === "b" /* p shows identity warnings unfolded: a financial-safety notice, not decoration */
        ? <details className="wallet-warn-fold"><summary><span aria-hidden="true">⚠ </span>{warnings.length === 1 ? "הערת זיהוי אחת" : `${warnings.length} הערות זיהוי`}</summary>{list}</details>
        : list)}
    </div>
  );
}

/** "החיוב הבא" — the card's charge date (not the bank debit), its countdown from the server's today, and how it is known. */
export function NextDebitHero({ title, next, today, compact = false, mark }: { title: string; next: NextDebitView | null; today: string; compact?: boolean; /** UX2: the card's unverified-identity marker, shown after its name. */ mark?: ReactNode }) {
  const design = useDesign();
  const days = design !== "0" && next ? dayDifference(next.date, today) : null;
  return (
    <section className={`wallet-hero${compact ? " wallet-hero-compact" : ""}`} aria-label={`החיוב הבא · ${title}`} data-days={days === null ? undefined : String(days)}>
      <div className="wallet-hero-head">
        <span className="wallet-hero-label">החיוב הבא</span>
        {compact && <strong className="wallet-hero-card">{title}</strong>}
        {compact && mark}
      </div>
      {next ? (
        <>
          <MoneyValue amount={next.amount} size={compact ? "lg" : "xl"} />
          <div className="wallet-hero-when">
            <span>מועד חיוב בכרטיס: <time dateTime={next.date}>{formatDate(next.date)}</time></span>
            <Countdown date={next.date} today={today} />
          </div>
          <div className="wallet-hero-meta">
            <CertaintyChip level={certaintyLevel(next.certainty)} />
            <span>{SOURCE_TEXT[next.source]}</span>
          </div>
        </>
      ) : (
        <div className="wallet-hero-meta">
          <CertaintyChip level="unknown" />
          <span>אין חיוב עתידי ידוע בנתונים</span>
        </div>
      )}
    </section>
  );
}

/** One cycle's bank evidence, in her words. Never "שולם": a match is a card file agreeing with a bank line. */
export function BankStatusLine({ status }: { status: BankStatus }) {
  switch (status.kind) {
    case "unknown":
      return <span className="wallet-bank wallet-bank-unknown">ירידה מהבנק: לא ידוע</span>;
    case "exact":
      return <span className="wallet-bank wallet-bank-match">קובץ הכרטיס תואם לפי תאריך וסכום · ירידה מהבנק: <time dateTime={status.row.date}>{formatDate(status.row.date)}</time>{status.row.cardIdentityDiffers && <IdentityDiffers lastFour={status.row.bankCard?.lastFour ?? null} />}</span>;
    case "partial":
      return <span className="wallet-bank wallet-bank-gap">פער {status.row.difference === null ? "בסכום (גובה לא ידוע)" : <><MoneyValue amount={Math.abs(status.row.difference)} />{status.row.difference > 0 ? " (בבנק ירד יותר מקובץ הכרטיס)" : " (בבנק ירד פחות מקובץ הכרטיס)"}</>} · ירידה מהבנק: <time dateTime={status.row.date}>{formatDate(status.row.date)}</time>{status.row.cardIdentityDiffers && <IdentityDiffers lastFour={status.row.bankCard?.lastFour ?? null} />}</span>;
    case "review":
      return <span className="wallet-bank wallet-bank-review">דורש בדיקה שלך{status.identityDiffers && <IdentityDiffers lastFour={null} />}</span>;
    case "not_yet":
      return <span className="wallet-bank wallet-bank-unknown">לא נראה בבנק (נתוני בנק עד <time dateTime={status.bankEnd}>{formatDate(status.bankEnd)}</time>)</span>;
    case "not_found":
      return <span className="wallet-bank wallet-bank-unknown">לא נמצא{status.bankEnd ? "" : " (תאריך נתוני הבנק לא ידוע)"}</span>;
  }
}
function IdentityDiffers({ lastFour }: { lastFour: string | null }) {
  return <span className="wallet-identity-warn"> · ⚠ הספרות בשורת הבנק{lastFour ? ` (${lastFour})` : ""} שונות מהכרטיס — לא מזהים כרטיס לפי הספרות</span>;
}

/** The card's charge cycles: what the server says each one is, the rows behind it, and what the bank shows. */
export function CardCycles({ card, cycles, report, bankEnd, today }: { card: WalletCard; cycles: CycleView[]; report: CardChargeReport | null; bankEnd: string | null; today: string }) {
  if (!cycles.length) return <p className="text-muted">אין מועדי חיוב ידועים לכרטיס הזה בנתונים.</p>;
  return (
    <ol className="wallet-timeline" aria-label={`מועדי חיוב · ${card.name}`}>
      {cycles.map((cycle) => {
        const future = cycle.chargeDate >= today;
        return (
          <li key={cycle.chargeDate} className={`wallet-cycle${future ? " wallet-cycle-future" : ""}`}>
            <span className="wallet-cycle-dot" aria-hidden="true" />
            <div className="wallet-cycle-body">
              <div className="wallet-cycle-head">
                <span>מועד חיוב בכרטיס: <strong><time dateTime={cycle.chargeDate}>{formatDate(cycle.chargeDate)}</time></strong></span>
                {future && <Countdown date={cycle.chargeDate} today={today} />}
              </div>
              {cycle.serverAmount && (
                <div className="wallet-cycle-amount">
                  <MoneyValue amount={cycle.serverAmount.amount} size="md" />
                  <CertaintyChip level={certaintyLevel(cycle.serverAmount.certainty)} />
                  <span className="text-muted">{cycle.serverAmount.text}</span>
                </div>
              )}
              {cycle.fileTotal !== null && (
                <div className="wallet-cycle-amount"><span className="text-muted">סכום בקובץ הכרטיס:</span> <MoneyValue amount={cycle.fileTotal} /></div>
              )}
              {!cycle.serverAmount && cycle.fileTotal === null && (
                <p className="text-muted">אין סכום מהשרת למועד הזה — מוצגות העסקאות בלבד.</p>
              )}
              <BankStatusLine status={cycleBankStatus(report, card.id, cycle.chargeDate, bankEnd)} />
              {cycle.rows.length > 0 && (
                <details className="wallet-cycle-rows">
                  <summary>{cycle.rows.length} עסקאות בחודש הנבחר</summary>
                  <ul>
                    {cycle.rows.map((row) => (
                      <li key={row.id}>
                        <span className="wallet-row-name">{row.businessName}</span>
                        <span className="text-muted">תאריך רכישה: {formatDate(row.transactionDate)}</span>
                        {installmentText(row) && <span className="text-muted">{installmentText(row)}</span>}
                        <MoneyValue amount={row.amount} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
