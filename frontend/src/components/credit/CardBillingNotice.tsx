import { Link } from "react-router-dom";
import { Card } from "../common/Card";
import { useAsync } from "../../hooks/useAsync";
import { CERTAINTY_LABELS, getBilling } from "../../services/creditBilling.service";
import { cardDigits, formatCurrency, formatDate } from "../../utils/format";

/** On the home screen: card debt and the next card debit only as far as they are known, each with its certainty (M7.1). */
export function CardBillingNotice() {
  const res = useAsync(getBilling, [], "", ["credit", "bank", "imports"]);
  const cards = res.data?.cards ?? [];
  if (!cards.length) return null;
  const unknown = cards.filter((c) => c.billingModel === "unknown").length;
  return (
    <Card className="home-card-billing" title="כרטיסי אשראי — חוב וחיוב הבא">
      <ul>{cards.map((c) => <li key={c.cardId}>{c.name} · {cardDigits(c.lastFour)}: {c.outstanding ? `יתרה ${formatCurrency(c.outstanding.amount)} (${CERTAINTY_LABELS[c.outstanding.certainty]}, ${formatDate(c.outstanding.asOf)})` : "יתרה לא ידועה"}
        {c.nextScheduledDebit ? ` · חיוב הבא ${formatCurrency(c.nextScheduledDebit.amount)} ב־${formatDate(c.nextScheduledDebit.dueDate)} (${CERTAINTY_LABELS[c.nextScheduledDebit.certainty]})` : ""}</li>)}</ul>
      {unknown > 0 && <p className="text-muted">מודל החיוב של {unknown} כרטיסים לא ידוע — החוב שלהם לא מחושב מהתנועות.</p>}
      <Link to="/credit">לתנאי החיוב ודפי החיוב</Link>
    </Card>
  );
}
