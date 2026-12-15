import type { ExpectedIncome } from "../../types/journey.types";
import { formatDate } from "../../utils/format";
import { CertaintyChip } from "../common/CertaintyChip";
import { MoneyValue } from "../common/MoneyValue";
import { certaintyLevel } from "../common/certainty";
import { shortDayLabel, dayKey } from "./calendarModel";

/**
 * Recurring incomes projected from their last record. Their own section and color —
 * never added to, netted against, or shown inside any outflow figure.
 */
export function ExpectedIncomeList({ items, compact = false }: { items: readonly ExpectedIncome[]; compact?: boolean }) {
  if (!items.length) return null;
  return (
    <ul className={`cal-income-list ${compact ? "is-compact" : ""}`} aria-label="הכנסה צפויה">
      {items.map((income) => (
        <li key={income.key} className="cal-income-item">
          <span className="cal-income-flag" aria-hidden="true" />
          <div className="cal-income-main">
            <span className="cal-income-name">{income.name}</span>
            <span className="cal-income-when">
              <time dateTime={dayKey(income.date)}>{shortDayLabel(dayKey(income.date))}</time>
              {" · "}לפי הרישום האחרון מ־{formatDate(income.lastDate)}
            </span>
          </div>
          <div className="cal-income-side">
            <MoneyValue amount={income.amount} className="cal-income-amount" />
            <CertaintyChip level={certaintyLevel(income.certainty)} label={income.certainty === "estimated" ? "הערכה לפי ההכנסה האחרונה" : undefined} />
          </div>
        </li>
      ))}
    </ul>
  );
}
