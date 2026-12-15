import { CertaintyChip } from "../common/CertaintyChip";
import { Countdown, dayDifference } from "../common/Countdown";
import { MoneyValue } from "../common/MoneyValue";
import { certaintyLevel } from "../common/certainty";
import type { WalletNextDebit, WalletResponse } from "../../types/models";
import { formatDate } from "../../utils/format";
import { CardIdentityMark } from "./CardIdentityMark";
import { cardLabel } from "./cardIdentity";

type WalletCard = WalletResponse["cards"][number];

/** Where a next debit comes from, in her words (same texts as the command center). Card rows are an estimate. */
const SOURCE: Record<WalletNextDebit["source"], string> = {
  statement: "לפי דף החיוב",
  fixed_terms: "לפי תנאי החזר קבועים",
  card_rows: "הערכה לפי חיובי הכרטיס",
};

/** A card is named only by its own id (digits once, identity notes marked); a row without one says so — never inferred. */
function CardName({ cards, id }: { cards: WalletCard[] | undefined; id: number | null }) {
  const card = (cards ?? []).find((c) => c.id === id);
  if (!card) return <>שורות שלא שויכו לכרטיס</>;
  return <>{cardLabel(card)} <CardIdentityMark card={card} cards={cards} /></>;
}

function countLine(debits: WalletNextDebit[]): string {
  const unknown = debits.filter((d) => d.amount === null).length;
  const head = debits.length === 1 ? "חיוב קרוב אחד" : `${debits.length} חיובים קרובים`;
  return unknown ? `${head} · ${unknown} בלי סכום` : head;
}

const daysAttr = (date: string, today: string | null) => {
  if (!today) return undefined;
  const diff = dayDifference(date, today);
  return diff === null ? undefined : String(diff);
};

/**
 * The server's next card debits (wallet.nextDebits), one line or card each, arranged by date only.
 * Nothing is added up: no total is shown (BOSS), only how many debits there are and how many have no amount.
 * `skip` leaves out the first rows (shown elsewhere, e.g. the tile's own hero figure) but they still count.
 * `list={false}` shows only the count line (e.g. as the header of a list rendered by someone else).
 */
export function UpcomingBillingSummary({ debits, cards, today, variant, skip = 0, list = true }: {
  debits: WalletNextDebit[]; cards: WalletCard[] | undefined; today: string | null; variant: "row" | "cards" | "band"; skip?: number; list?: boolean;
}) {
  const sorted = [...debits].sort((a, b) => a.date.localeCompare(b.date));
  if (!sorted.length) return null;
  const rows = list ? sorted.slice(skip) : [];
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return (
    <div className={`ubs ubs-v-${variant}`}>
      <div className="ubs-head">
        <span className="ubs-count">{countLine(sorted)}</span>
        {variant === "band" && (
          <span className="ubs-range">
            <time dateTime={first.date.slice(0, 10)}>{formatDate(first.date)}</time>
            {last.date.slice(0, 10) !== first.date.slice(0, 10) && <> – <time dateTime={last.date.slice(0, 10)}>{formatDate(last.date)}</time></>}
            {today && <> · הקרוב <Countdown date={first.date} today={today} /></>}
          </span>
        )}
      </div>
      {rows.length > 0 && (
        <ul className="ubs-list" aria-label="חיובים קרובים בכרטיסים" tabIndex={0} /* may scroll sideways: reachable by keyboard (axe scrollable-region-focusable) */>
          {rows.map((d) => (
            <li key={`${d.cardId}:${d.date}`} className="ubs-row" data-days={daysAttr(d.date, today)}>
              <span className="ubs-card"><CardName cards={cards} id={d.cardId} /></span>
              <span className="ubs-amount"><MoneyValue amount={d.amount} /></span>
              <span className="ubs-when">
                <time dateTime={d.date.slice(0, 10)}>{formatDate(d.date)}</time>
                {today && <Countdown date={d.date} today={today} className="ubs-countdown" />}
              </span>
              <span className="ubs-meta"><CertaintyChip level={certaintyLevel(d.certainty)} /> <span className="ubs-source">{SOURCE[d.source]}</span></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
