import { Link } from "react-router-dom";
import { Card } from "../common/Card";
import { useAsync } from "../../hooks/useAsync";
import { getIncoming } from "../../services/incoming.service";
import { formatCurrency } from "../../utils/format";

/** On the home screen: incoming money that is not yet known to be income keeps the picture incomplete (M6). */
export function IncomingPendingNotice() {
  const res = useAsync(() => getIncoming(), [], "");
  const c = res.data?.completeness;
  if (!c?.pending || !c.unconfirmed || c.complete) return null;
  return (
    <Card className="home-incoming-pending" title="תקבולים בבנק שממתינים לסיווג">
      <p>{c.pending.count} תקבולים ({formatCurrency(c.pending.amount)}) אינם נספרים כהכנסה עד שתסווגי אותם{c.unconfirmed.count ? <>, ו־{c.unconfirmed.count} ({formatCurrency(c.unconfirmed.amount)}) נספרים כהכנסה בלי אישור</> : null}.</p>
      <Link to="/incomes">לסיווג התקבולים</Link>
    </Card>
  );
}
