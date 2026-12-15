import { useState, type ReactNode } from "react";
import { Link, Outlet, useParams } from "react-router-dom";
import { Toaster } from "../chrome/Toaster";
import { EmptyState, Section } from "../components/feedback";
import { Icon } from "../components/Icon";
import { Button, Card, Money, Tag, Unknown } from "../components/ui";
import { useData } from "../data";
import type { Customer } from "../data/types";
import { DialogHost } from "../dialogs/DialogHost";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { DataTable } from "../templates/DataTable";

const ROLE_LABELS = { ADMIN: "מנהל/ת", USER: "משתמש/ת", VIEWER: "צפייה בלבד" } as const;

/** UX gate only (the real enforcement is on the server): USER sees a no-access screen. */
export function RequireCrmAccess({ children }: { children: ReactNode }) {
  const { role } = useApp();
  if (role === "USER") {
    return (
      <div className="pj-crm-shell"><main className="pj-crm-content">
        <EmptyState kind="no-permission" title="אין לך גישה למסך הזה" text="מסך ה־CRM פתוח למנהלים ולצופים בלבד." action={<Link className="pj-btn pj-btn-primary pj-btn-md" to="/">חזרה לאפליקציה</Link>} />
      </main></div>
    );
  }
  return <>{children}</>;
}

export function CrmLayout() {
  return (
    <div className="pj-crm-shell">
      <header className="pj-crm-topbar">
        <div className="pj-crm-brand"><Icon name="users" size={20} />CRM · ניהול לקוחות</div>
        <Link to="/" className="pj-crm-back"><Icon name="arrow-right" size={16} />חזרה לאפליקציה</Link>
      </header>
      <main className="pj-crm-content" id="pj-main"><Outlet /></main>
      <DialogHost />
      <Toaster />
    </div>
  );
}

const statusTag = (c: Customer): ReactNode => <Tag tone={c.status === "active" ? "primary" : "neutral"}>{c.status === "active" ? "פעיל" : "לא פעיל"}</Tag>;

export function CrmCustomers() {
  const d = useData();
  const { role } = useApp();
  const { open } = useDialogs();
  const [q, setQ] = useState("");
  const rows = d.customers.filter((c) => !q.trim() || c.name.includes(q.trim()) || c.email.includes(q.trim()));
  return (
    <div className="pj-page">
      <div className="pj-pageheader-row">
        <div><h1 className="pj-h1">לקוחות</h1><p className="pj-sub">{role === "ADMIN" ? "אפשר ליצור ולערוך לקוחות." : "מצב צפייה בלבד: אין יצירה ועריכה."}</p></div>
        {role === "ADMIN" && <Button variant="primary" icon="plus" onClick={() => open("customerForm", { id: null })}>לקוח חדש</Button>}
      </div>
      <label className="pj-search"><Icon name="search" size={18} /><input type="search" value={q} placeholder="חיפוש לפי שם או אימייל" aria-label="חיפוש לקוחות" onChange={(e) => setQ(e.target.value)} /></label>
      <Section id="crm-list" title="רשימת הלקוחות" minHeight={200}>
        {rows.length === 0 ? <EmptyState kind="filtered" title="לא נמצאו לקוחות" text="נסי חיפוש אחר." /> : (
          <DataTable<Customer> caption="לקוחות" rows={rows} rowKey={(c) => c.id}
            columns={[
              { key: "n", header: "שם", render: (c) => <Link to={`/crm/customers/${c.id}`}>{c.name}</Link> },
              { key: "e", header: "אימייל", render: (c) => <bdi className="pj-num">{c.email}</bdi>, wide: true },
              { key: "r", header: "תפקיד", render: (c) => <Tag>{ROLE_LABELS[c.role]}</Tag> },
              { key: "s", header: "מצב", render: statusTag, wide: true },
              { key: "rc", header: "רשומות", num: true, render: (c) => <bdi className="pj-num">{c.records}</bdi>, wide: true },
              { key: "nt", header: "תזרים נטו", num: true, render: (c) => <Money v={c.net} unmasked />, wide: true },
            ]}
            card={(c) => ({ title: <Link to={`/crm/customers/${c.id}`}>{c.name}</Link>, meta: <>{ROLE_LABELS[c.role]} · {c.status === "active" ? "פעיל" : "לא פעיל"}</>, amount: <Money v={c.net} unmasked /> })} />
        )}
      </Section>
    </div>
  );
}

export function CrmCustomerDetail() {
  const { id } = useParams();
  const d = useData();
  const { role } = useApp();
  const { open } = useDialogs();
  const c = d.customers.find((x) => String(x.id) === id);
  return (
    <div className="pj-page">
      <Link to="/crm/customers" className="pj-linkbtn"><Icon name="arrow-right" size={16} />חזרה לרשימת הלקוחות</Link>
      {!c ? <EmptyState title="הלקוח לא נמצא" text="ייתכן שהקישור ישן." /> : (
        <>
          <div className="pj-pageheader-row">
            <div><h1 className="pj-h1">{c.name}</h1><p className="pj-sub"><bdi className="pj-num">{c.email}</bdi> · {ROLE_LABELS[c.role]} {statusTag(c)}</p></div>
            {role === "ADMIN" && <Button icon="edit" onClick={() => open("customerForm", { id: c.id })}>עריכת פרטים</Button>}
          </div>
          <Section id="crm-detail" title="פרטי הלקוח" minHeight={160}>
            <div className="pj-split">
              <Card title="פעילות">
                <ul className="pj-plainlist">
                  <li><span>רשומות</span><bdi className="pj-num">{c.records}</bdi></li>
                  <li><span>פעילות אחרונה</span>{c.last ? <bdi className="pj-num">{c.last}</bdi> : <Unknown compact />}</li>
                  <li><span>תזרים נטו</span><Money v={c.net} unmasked /></li>
                </ul>
              </Card>
              <Card title="הרשאות">
                <p className="pj-sub">{role === "ADMIN" ? "מנהל/ת יכול/ה לערוך. אין מחיקת לקוחות במסך הזה." : "מצב צפייה בלבד: אין עריכה."}</p>
              </Card>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
