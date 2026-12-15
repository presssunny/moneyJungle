import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../components/common/Icon";
import { AsyncSection } from "../components/common/AsyncSection";
import { Button } from "../components/common/Button";
import { Card } from "../components/common/Card";
import { EmptyState } from "../components/common/EmptyState";
import { Input } from "../components/common/Input";
import { PageShell } from "../components/common/PageShell";
import { Select } from "../components/common/Select";
import { SkeletonKpiRow, SkeletonRows } from "../components/common/Skeleton";
import { SummaryCard } from "../components/dashboard/SummaryCard";
import { useAsync } from "../hooks/useAsync";
import { useConfirm } from "../hooks/useConfirm";
import { toastApiError } from "../services/api";
import { STATE_LABELS, TYPE_LABELS, dismiss, getNotifications, readAll, savePreferences, setRead, snooze, type NotificationItem, type NotificationPreferences } from "../services/notifications.service";
import { formatCurrency, formatDate } from "../utils/format";

const SEVERITY_ICONS = { info: "ℹ️", warning: "⚠️", critical: "🚨" } as const;
const SEVERITY_LABELS = { info: "לעדכון", warning: "כדאי לבדוק", critical: "דחופה" } as const;
const CERTAINTY = { verified: ["מאומת", "verified"], user_reported: ["דיווח שלך", "reported"], estimated: ["הערכה", "estimated"], unknown: ["לא ידוע", "unknown"] } as const;
const plusDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

/** One place for every financial notification: filter, read/unread, snooze, hide (kept, never deleted), and preferences. */
export default function AlertsPage() {
  const [showHidden, setShowHidden] = useState(false);
  const [type, setType] = useState("");
  const [severity, setSeverity] = useState("");
  const res = useAsync(() => getNotifications({ includeHidden: showHidden }), [showHidden], "לא הצלחנו לטעון את ההתראות", ["alerts", "financial", "credit", "bank", "imports"]);
  const confirm = useConfirm();
  const run = async (fn: () => Promise<unknown>) => { try { await fn();res.reload(); } catch (e) { toastApiError(e); } };

  function onPrefs(prefs: NotificationPreferences, e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const leadDays = String(f.get("leadDays")).split(/[,\s]+/).filter(Boolean).map(Number);
    const types = Object.fromEntries(Object.keys(TYPE_LABELS).map((t) => [t, f.get(`t_${t}`) === "on"]).filter(([, on]) => !on));
    void run(() => savePreferences({ ...prefs, leadDays, paymentDay: f.get("paymentDay") === "on", minAmount: Number(f.get("minAmount") || 0), types }));
  }
  const row = (a: NotificationItem) => (
    <Card key={a.id} className={`alert-card severity-${a.severity} ${a.isRead ? "alert-read" : ""}`}>
      <div className="alert-row">
        <span className="alert-icon"><Icon name={SEVERITY_ICONS[a.severity]} size={24} /></span>
        <div className="alert-body">
          <div className="alert-status">{SEVERITY_LABELS[a.severity]} · {TYPE_LABELS[a.type] ?? a.type} · {a.isRead ? "נקראה" : "חדשה"}{a.state !== "active" ? ` · ${STATE_LABELS[a.state]}${a.snoozedUntil && a.state === "snoozed" ? ` עד ${formatDate(a.snoozedUntil)}` : ""}` : ""}</div>
          <div className="alert-title">{a.title}</div>
          <div className="alert-message text-muted">{a.message}</div>
          <div className="alert-date text-muted">
            {a.amount !== null ? formatCurrency(a.amount) : "סכום לא ידוע"}
            {a.certainty && <> <span className={`uncert-badge uncert-badge-${CERTAINTY[a.certainty][1]}`}>{CERTAINTY[a.certainty][0]}</span></>}
            {" · "}{formatDate(a.createdAt)}{a.link && <> · <Link to={a.link}>לפרטים</Link></>}
          </div>
        </div>
        {a.state !== "dismissed" && <span className="row-actions">
          <Button size="sm" variant="ghost" onClick={() => run(() => setRead(a.id, !a.isRead))}>{a.isRead ? "סימון כלא נקראה" : "סימון כנקראה"}</Button>
          <Button size="sm" variant="ghost" onClick={() => confirm.ask({ title: "דחיית התראה", confirmLabel: "לדחות", message: `להסתיר את "${a.title}" לשבוע? היא תחזור ב־${formatDate(plusDays(7))}.` }, () => run(() => snooze(a.id, plusDays(7))))}>דחייה לשבוע</Button>
          <Button size="sm" variant="ghost" onClick={() => confirm.ask({ title: "הסתרת התראה", confirmLabel: "להסתיר", message: `להסתיר את "${a.title}"? היא נשמרת ולא תופיע שוב.` }, () => run(() => dismiss(a.id)))}>הסתרה</Button>
        </span>}
      </div>
    </Card>
  );

  return (
    <PageShell
      toolbar={(res.data?.counts.unread ?? 0) > 0 ? <Button variant="outline" onClick={() => run(readAll)}>סימון הכל כנקרא ✓</Button> : undefined}
      summary={
        <AsyncSection resource={res} errorTitle="לא הצלחנו לטעון את סיכום ההתראות" skeleton={<SkeletonKpiRow count={3} label="טוען סיכום" />}>
          {(d) => (
            <div className="kpi-row">
              <SummaryCard label="לא נקראו" value={String(d.counts.unread)} icon="🔔" tone={d.counts.unread > 0 ? "warning" : "success"} accent={d.counts.unread > 0} />
              <SummaryCard label="דחופות" value={String(d.counts.critical)} icon="🚨" tone="danger" />
              <SummaryCard label="פעילות" value={String(d.counts.total)} icon="📋" />
            </div>
          )}
        </AsyncSection>
      }
    >
      {confirm.dialog}
      <AsyncSection resource={res} errorTitle="לא הצלחנו לטעון את ההתראות" skeleton={<SkeletonRows rows={3} label="טוען התראות" />}>
        {(d) => {
          const rows = d.alerts.filter((a) => (!type || a.type === type) && (!severity || a.severity === severity));
          const types = [...new Set(d.alerts.map((a) => a.type))];
          return (<>
            <div className="incoming-actions">
              <Select label="סוג" value={type} placeholder="הכל" options={types.map((t) => ({ value: t, label: TYPE_LABELS[t] ?? t }))} onChange={(e) => setType(e.target.value)} />
              <Select label="חומרה" value={severity} placeholder="הכל" options={Object.entries(SEVERITY_LABELS).map(([value, label]) => ({ value, label }))} onChange={(e) => setSeverity(e.target.value)} />
              <label><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> להציג גם דחויות, מוסתרות ופתורות</label>
            </div>
            {rows.length ? <div className="alerts-list">{rows.map(row)}</div>
              : <Card><EmptyState icon="🚨" title="אין התראות" hint="חיובי כרטיס, תשלומי הלוואות, תזכורות ותנועות שממתינות לסיווג יופיעו כאן" /></Card>}
            <details><summary>העדפות התראה</summary>
              <form className="incoming-actions" onSubmit={(e) => onPrefs(d.preferences, e)}>
                <Input label="תזכורת לפני מועד (ימים, מופרד בפסיקים)" name="leadDays" defaultValue={d.preferences.leadDays.join(", ")} required />
                <label><input type="checkbox" name="paymentDay" defaultChecked={d.preferences.paymentDay} /> תזכורת גם ביום התשלום</label>
                <Input label="סכום מינימלי להצגה (₪) — סכום לא ידוע תמיד מוצג" name="minAmount" type="number" min="0" step="1" defaultValue={d.preferences.minAmount} />
                <fieldset><legend>סוגי התראות</legend>
                  {Object.entries(TYPE_LABELS).map(([t, label]) => <label key={t}><input type="checkbox" name={`t_${t}`} defaultChecked={d.preferences.types[t] !== false} /> {label}</label>)}
                </fieldset>
                <Button type="submit">שמירת העדפות</Button>
                <p className="text-muted">התראות מוצגות בתוך האפליקציה בלבד.</p>
              </form>
            </details>
          </>);
        }}
      </AsyncSection>
    </PageShell>
  );
}
