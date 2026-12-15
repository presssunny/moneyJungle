import { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "../chrome/PageParts";
import { EmptyState, Notice, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, CertaintyChip, Money, Tag } from "../components/ui";
import { Icon } from "../components/Icon";
import { useData } from "../data";
import type { ActivityItem, DocItem } from "../data/types";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { useAct } from "../state/actions";
import * as mock from "../state/mockServer";
import { DataTable } from "../templates/DataTable";
import { EntityList } from "../templates/EntityList";
import { Segmented } from "../templates/Segmented";
import { SettingsTiles } from "../templates/SettingsTiles";
import { Wizard } from "../templates/Wizard";
import { MANAGE_TILES } from "./Settings";

const MANAGE_LEGACY: Record<string, string> = { recurring: "/commitments?tab=recurring", subscriptions: "/commitments?tab=subscriptions", calendar: "/commitments?tab=calendar", alerts: "/alerts", documents: "/data", categories: "/settings?tab=categories", "payment-methods": "/settings?tab=payment-methods", family: "/settings?tab=family", settings: "/settings" };

export function ManagePage() {
  const [params] = useSearchParams();
  const target = MANAGE_LEGACY[params.get("tab") ?? ""];
  if (target) return <Navigate to={target} replace />;
  return (
    <div className="pj-page">
      <PageHeader title="ניהול" subtitle="כלי העזר והמידע של החשבון" />
      <SettingsTiles label="ניהול" tiles={[...MANAGE_TILES, { icon: "settings", title: "הגדרות", text: "קטגוריות, אמצעי תשלום, משפחה והעדפות", to: "/settings" }, { icon: "calendar", title: "יומן והתחייבויות", text: "תשלומים, מנויים ולוח שנה", to: "/commitments" }]} />
    </div>
  );
}

export function DataPage() {
  const d = useData();
  const { readOnly } = useApp();
  const { open } = useDialogs();
  const [params] = useSearchParams();
  const source = params.get("source");
  const stmt = d.cards.flatMap((c) => c.statements.map((s) => ({ ...s, card: `${c.issuer} ${c.last4}` }))).find((s) => s.id === source);
  return (
    <div className="pj-page">
      <PageHeader title="מידע ומסמכים" subtitle="מה הועלה, מה כוסה ומה עוד חסר" />
      <ReadOnlyNote />
      {stmt && (
        <Card title={`מקור: ${stmt.sourceName ?? "אין מקור לדוח הזה"}`} tone="hero">
          <ul className="pj-plainlist">
            <li><span>כרטיס</span><span>{stmt.card}</span></li><li><span>תקופה</span><span>{stmt.period}</span></li>
            <li><span>סכום הדוח</span><Money v={stmt.amount} exact /></li><li><span>איפה נרשם</span><span>{stmt.landed}</span></li>
          </ul>
          <Link className="pj-btn pj-btn-outline pj-btn-sm" to="/transactions?tab=expenses">לתנועות מהדוח</Link>
        </Card>
      )}
      <Card title="כיסוי לפי מקור">
        <Section id="data-cov" title="כיסוי הנתונים" minHeight={120}>
          {d.summary.coverage.length === 0 ? <EmptyState title="עוד לא הועלה מידע" text="העלי דף חשבון או דוח אשראי כדי לראות כיסוי." action={<Link className="pj-btn pj-btn-primary pj-btn-md" to="/imports">העלאת דוחות</Link>} /> : (
            <ul className="pj-plainlist">{d.summary.coverage.map((c) => <li key={c.id}><span>{c.label}<small className="pj-sub"> {c.note}</small></span><CertaintyChip kind={c.state} size="sm" /></li>)}</ul>
          )}
        </Section>
      </Card>
      <Card title="ארכיון הקבצים" actions={!readOnly ? <Button size="sm" variant="danger" icon="undo" onClick={() => open("confirm", { title: "ביטול ייבוא אחרון", message: `הייבוא האחרון (${d.docs[0]?.name ?? ""}) יבוטל והקובץ יוסר מהארכיון.`, impact: "שורות שאושרו וסווגו ידנית יימחקו איתו. אפשר לבטל מיד.", confirmLabel: "ביטול הייבוא", run: () => mock.removeDoc(d.docs[0]?.id ?? ""), done: "הייבוא בוטל." })}>ביטול ייבוא אחרון</Button> : undefined}>
        <Section id="data-docs" title="הארכיון"><DocsTable /></Section>
      </Card>
    </div>
  );
}

function DocsTable() {
  const d = useData();
  const { open } = useDialogs();
  if (d.docs.length === 0) return <EmptyState title="הארכיון ריק" text="קבצים שהועלו יישמרו כאן." />;
  return (
    <DataTable<DocItem> caption="ארכיון המסמכים" rows={d.docs} rowKey={(x) => x.id} onOpen={(x) => open("documentPreview", { name: x.name, docId: x.id })} openLabel="תצוגה מקדימה"
      actions={(x) => [{ label: "הסרת המסמך", icon: "trash", danger: true, mutating: true, onClick: () => open("confirm", { title: "הסרת מסמך", message: `המסמך "${x.name}" יוסר מהארכיון.`, impact: `${x.rows} השורות שנקלטו ממנו נשארות כפי שאושרו. אפשר לבטל מיד.`, confirmLabel: "הסרה", run: () => mock.removeDoc(x.id), done: "המסמך הוסר." }) }]}
      columns={[
        { key: "n", header: "קובץ", render: (x) => <span dir="auto">{x.name}</span> },
        { key: "k", header: "סוג", render: (x) => x.kind, wide: true },
        { key: "a", header: "הועלה", render: (x) => <bdi className="pj-num">{x.added}</bdi>, wide: true },
        { key: "r", header: "שורות", num: true, render: (x) => <bdi className="pj-num">{x.rows}</bdi> },
        { key: "l", header: "נרשם", render: (x) => <Tag>{x.landed}</Tag> },
      ]}
      card={(x) => ({ title: <span dir="auto">{x.name}</span>, meta: <>{x.kind} · <bdi className="pj-num">{x.added}</bdi></>, amount: <Tag>{x.landed}</Tag> })} />
  );
}

export function DocumentsPage() {
  return (
    <div className="pj-page">
      <PageHeader title="מרכז המסמכים" subtitle="ארכיון הקבצים שהועלו" />
      <Section id="docs" title="הארכיון" minHeight={200}><DocsTable /></Section>
    </div>
  );
}

export function ReviewPage() {
  const d = useData();
  return (
    <div className="pj-page">
      <PageHeader title="פריטים לבדיקה" subtitle="מה חוסם סיכום מלא ומה רק כדאי לבדוק" />
      <Section id="review" title="הפריטים לבדיקה" minHeight={160}>
        {d.review.length === 0 ? <EmptyState kind="calm" title="אין פריטים פתוחים לבדיקה" text="עוד לא הועלה מידע, ולכן אין מה לבדוק. זה לא אומר שהכול הושלם." /> : (
          <>
            <Notice tone="info" title="פריט שלא חוסם אינו אומר שהכול הושלם">רק פריטים שמסומנים "חוסם" מונעים סיכום מלא.</Notice>
            <EntityList label="פריטים לבדיקה" items={d.review.map((r) => ({ id: r.id, title: r.title, meta: r.why, badges: <> {r.blocking ? <CertaintyChip kind="alert" label="חוסם" size="sm" /> : <CertaintyChip kind="partial" label="לא חוסם" size="sm" />}</>, trailing: <Link className="pj-btn pj-btn-outline pj-btn-sm" to={r.to}>לטיפול</Link> }))} />
          </>
        )}
      </Section>
    </div>
  );
}

export function CheckInPage() {
  const d = useData();
  const act = useAct();
  const navigate = useNavigate();
  return (
    <div className="pj-page">
      <PageHeader title="בדיקת הכסף השבועית" subtitle="שלוש דקות, שלושה צעדים" />
      <Card>
        <Wizard id="checkin" exitText="הבדיקה תיסגר. אפשר להמשיך אותה אחר כך." onExit={() => navigate("/")} finishLabel="סיום הבדיקה" onFinish={() => { if (act(mock.setMark("checkin:2026-w50", "done", "הבדיקה של השבוע כבר הושלמה."), "הבדיקה השבועית הושלמה.")) navigate("/"); }}
          steps={[
            { id: "s1", label: "החודש עד כה", content: <ul className="pj-plainlist"><li><span>נכנס</span><Money v={d.summary.income} dir="income" /></li><li><span>יצא</span><Money v={d.summary.spent} dir="expense" /></li><li><span>נשאר</span><Money v={d.summary.left} /></li></ul> },
            { id: "s2", label: "חיובים קרובים", skippable: true, content: d.agenda.length === 0 ? <p className="pj-sub">אין חיובים קרובים ידועים.</p> : <ul className="pj-plainlist">{d.agenda.filter((a) => !a.decided).slice(0, 3).map((a) => <li key={a.id}><span>{a.name}</span><Money v={a.amount} /></li>)}</ul> },
            { id: "s3", label: "פריטים פתוחים", content: <p>{d.review.length} פריטים ממתינים לבדיקה. <Link to="/review">לרשימה המלאה</Link></p> },
          ]} />
      </Card>
    </div>
  );
}

export function AssistantPage() {
  const { readOnly } = useApp();
  const act = useAct();
  const ms = mock.useMock();
  const [q, setQ] = useState("");
  return (
    <div className="pj-page">
      <PageHeader title="העוזר המשפחתי" subtitle="בדיקת רישומים דומים והצעדים הבאים" />
      <ReadOnlyNote />
      <Card title="שאלה לעוזר">
        <label className="pj-field"><span>מה תרצי לדעת?</span><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="למשל: למה ההוצאות גבוהות החודש?" /></label>
        <Button variant="primary" icon="sparkle" disabled reason="העוזר החכם אינו זמין כרגע (ספק חיצוני לא מחובר באב־טיפוס)">שאלי</Button>
      </Card>
      <Card title="רישומים דומים לבדיקה">
        <Section id="assist-dups" title="הרישומים הדומים">
          {["dp1", "dp2"].every((k) => ms.marks[`dup:${k}`]) ? <p className="pj-sub">כל הרישומים הדומים טופלו.</p> : (
          <EntityList label="רישומים דומים" items={[{ id: "dp1", title: <span dir="auto">סופר הפינה, 312.40</span>, meta: "14.12 · נראה זהה לרישום מה־13.12" }, { id: "dp2", title: <span dir="auto">Streamly, 44.90</span>, meta: "10.12 · שני חיובים באותו יום" }].filter((it) => !ms.marks[`dup:${it.id}`])}
            actions={(it) => readOnly ? [] : [{ label: "לא כפילות", icon: "check", mutating: true, onClick: () => act(mock.setMark(`dup:${it.id}`, "keep", "כבר סומן."), "סומן כלא כפילות.") }, { label: "הסתרת הכפילות", icon: "trash", danger: true, mutating: true, onClick: () => act(mock.setMark(`dup:${it.id}`, "hidden", "כבר טופל."), "הרישום הכפול הוסתר מהרשימה.") }]} />
        )}
        </Section>
      </Card>
    </div>
  );
}

export function AlertsPage() {
  const d = useData();
  const { open } = useDialogs();
  const act = useAct();
  const { readOnly } = useApp();
  const [show, setShow] = useState<"all" | "unread">("all");
  const list = d.alerts.filter((a) => show === "all" || !a.read);
  return (
    <div className="pj-page">
      <PageHeader title="התראות" subtitle="אירועים שדורשים תשומת לב" actions={!readOnly ? <Button size="sm" onClick={() => act(mock.markAlertsRead(d.alerts.filter((a) => !a.read).map((a) => a.id)), "כל ההתראות סומנו כנקראו.")}>סימון הכול כנקרא</Button> : undefined} />
      <Segmented<"all" | "unread"> label="סינון" value={show} onChange={setShow} options={[{ value: "all", label: "הכול" }, { value: "unread", label: "שלא נקראו" }]} />
      <Section id="alerts" title="ההתראות" minHeight={160}>
        {list.length === 0 ? <EmptyState kind={show === "unread" ? "calm" : "first-use"} title={show === "unread" ? "אין התראות שלא נקראו" : "אין התראות"} text="כשיהיה משהו שדורש תשומת לב הוא יופיע כאן וגם בפעמון." /> : (
          <EntityList label="התראות" items={list.map((a) => ({ id: a.id, title: <>{a.title} {!a.read && <Tag tone="primary">חדש</Tag>}</>, meta: <>{a.text} · {a.when}</>, badges: <> <CertaintyChip kind={a.tone === "alert" ? "alert" : a.tone === "verified" ? "verified" : "partial"} label={a.tone === "alert" ? "חריגה" : a.tone === "verified" ? "הושלם" : "לתשומת לב"} size="sm" /></> }))}
            actions={(it) => [{ label: "פתיחה", icon: "info", onClick: () => open("alertDetail", { id: it.id }) }]} />
        )}
      </Section>
      <Card title="העדפות התראות">
        <label className="pj-check"><input type="checkbox" defaultChecked /><span>התראה על חריגה מיעד בקטגוריה</span></label>
        <label className="pj-check"><input type="checkbox" defaultChecked /><span>התראה על דוח שממתין לאישור</span></label>
        <label className="pj-check"><input type="checkbox" /><span>התראה על חיוב חוזר חדש</span></label>
      </Card>
    </div>
  );
}

export function ActivityPage() {
  const d = useData();
  return (
    <div className="pj-page">
      <PageHeader title="היסטוריית פעילות" subtitle="מה השתנה בחשבון ומתי" trail={[{ label: "ניהול", path: "/manage" }]} />
      <Section id="activity" title="היסטוריית הפעילות" minHeight={200}>
        {d.activity.length === 0 ? <EmptyState title="אין עדיין פעילות" text="שינויים בחשבון יירשמו כאן." /> : (
          <DataTable<ActivityItem> caption="היסטוריית פעילות" rows={d.activity} rowKey={(a) => a.id}
            columns={[{ key: "w", header: "מתי", render: (a) => <bdi className="pj-num">{a.when}</bdi> }, { key: "u", header: "מי", render: (a) => a.who, wide: true }, { key: "t", header: "מה קרה", render: (a) => a.what }]}
            card={(a) => ({ title: a.what, meta: <><bdi className="pj-num">{a.when}</bdi> · {a.who}</>, amount: <Icon name="history" size={16} /> })} />
        )}
      </Section>
    </div>
  );
}
