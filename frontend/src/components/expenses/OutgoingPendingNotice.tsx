import { Link } from "react-router-dom";
import { Card } from "../common/Card";
import { useAsync } from "../../hooks/useAsync";
import { getOutgoing } from "../../services/outgoing.service";
import { formatCurrency } from "../../utils/format";

/** On the home screen: money out whose purpose she has not decided is not counted as spending yet (M7.3). */
export function OutgoingPendingNotice() {
  const res = useAsync(() => getOutgoing(), [], "");
  const p = res.data?.totals?.pending;
  if (!p?.count) return null;
  return (
    <Card className="home-incoming-pending" title="תשלומים מהבנק שממתינים לסיווג">
      <p>{p.count} תשלומים ({formatCurrency(p.amount)}) אינם נספרים כהוצאה עד שתסווגי אותם.</p>
      <Link to="/transactions">לסיווג התשלומים</Link>
    </Card>
  );
}
