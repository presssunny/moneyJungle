import { Link } from "react-router-dom";
import { Card } from "../common/Card";
import { useAsync } from "../../hooks/useAsync";
import { getNotifications } from "../../services/notifications.service";
import { formatCurrency } from "../../utils/format";

const RANK = { critical: 0, warning: 1, info: 2 } as const;

/** Home screen: how many alerts need attention and the three most urgent — amounts only when known (M7.2). */
export function NotificationSummary() {
  const res = useAsync(() => getNotifications(), [], "", ["alerts", "financial", "credit", "bank", "imports"]);
  const d = res.data;
  if (!d?.counts?.total || !Array.isArray(d.alerts)) return null;
  const top = [...d.alerts].sort((a, b) => RANK[a.severity] - RANK[b.severity]).slice(0, 3);
  return (
    <Card className="home-notifications" title={`התראות — ${d.counts.total} פעילות${d.counts.critical ? `, ${d.counts.critical} דחופות` : ""}`}>
      <ul>{top.map((a) => <li key={a.id}>{a.title}{a.amount !== null ? ` · ${formatCurrency(a.amount)}` : ""}</li>)}</ul>
      <Link to="/alerts">לכל ההתראות</Link>
    </Card>
  );
}
