import { Link } from "react-router-dom";
import type { ImportSessionSummary } from "../../services/journey.service";
import { formatDate } from "../../utils/format";

/** A bank statement read and still waiting for her: its rows are not in the account until she approves it. */
export function PendingImportNotice({ session }: { session: ImportSessionSummary }) {
  const review = session.status === "review";
  return <div className="pending-import" role="status" data-testid={`pending-import-${session.id}`}>
    <strong>{session.fileName}</strong>
    <span>{review ? "התנועות נוספו — נשאר לסמן שהבדיקה הסתיימה"
      : session.status === "needs_input" ? "ממתין להשלמת פרטים — התנועות עוד לא נוספו" : "ממתין לאישור — התנועות עוד לא נוספו לחשבון"}</span>
    <span className="text-muted">
      {session.rowCount ?? "?"} תנועות{session.dateFrom && session.dateTo ? ` · ${formatDate(session.dateFrom)}–${formatDate(session.dateTo)}` : ""}
    </span>
    <Link className="btn btn-primary" to={`/imports?session=${session.id}`}>{review ? "לסיום הבדיקה" : "לאישור והוספת התנועות"}</Link>
  </div>;
}
