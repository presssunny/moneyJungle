import { Link } from "react-router-dom";
import { InsideButton } from "../components/InsideButton";
import { TABS } from "../app/registry";
import { Hub } from "../chrome/PageParts";
import { EmptyState, Notice, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, CertaintyChip, Money, Tag } from "../components/ui";
import { useData } from "../data";
import { monthLabel } from "../lib/format";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { useAct } from "../state/actions";
import * as mock from "../state/mockServer";
import { CalendarGrid } from "../templates/CalendarGrid";
import { EntityList } from "../templates/EntityList";

/** Scheduled repayments from the loan schedule: principal and interest side by side. Shown for planning; never added to totals. */
function LoanSchedule() {
  const d = useData();
  const rows = d.loans.filter((l) => !l.closed && l.monthly !== null).flatMap((l) => l.schedule.slice(0, 3).map((r) => ({ l, r })));
  if (rows.length === 0) return null;
  const cents = (n: number): number => Math.round(n * 100);
  return (
    <Card title="החזרי הלוואה קרובים" actions={<CertaintyChip kind="projected" />}>
      <ul className="pj-plainlist" data-testid="commit-loans" aria-label="החזרי הלוואה לפי לוח הסילוקין">
        {rows.map(({ l, r }) => (
          <li key={`${l.id}-${r.n}`} data-testid={`commit-loan-${l.id}-${r.n}`}>
            <span>{l.name} <small className="pj-sub"><bdi className="pj-num">{r.date}</bdi></small></span>
            <span className="pj-inside-amt">
              <span>תשלום <span data-testid={`commit-loan-pay-${l.id}-${r.n}`} data-cents={cents(l.monthly ?? 0)}><Money v={l.monthly} exact /></span></span>
              <span>קרן <span data-testid={`commit-loan-principal-${l.id}-${r.n}`} data-cents={cents(r.principal)}><Money v={r.principal} exact /></span></span>
              <span>ריבית <span data-testid={`commit-loan-interest-${l.id}-${r.n}`} data-cents={cents(r.interest)}><Money v={r.interest} exact /></span></span>
            </span>
          </li>
        ))}
      </ul>
      <p className="pj-sub">לפי לוח הסילוקין: תחזית ולא נתון בפועל. הקרן אינה הוצאה אבל יוצאת מהחשבון, הריבית נספרת פעם אחת, והסכומים לא מתווספים לסך הקרובים.</p>
    </Card>
  );
}

function Agenda() {
  const d = useData();
  const { readOnly, scenario } = useApp();
  const { open } = useDialogs();
  if (d.agenda.length === 0) return <EmptyState title="אין התחייבויות קרובות" text="תשלומים קבועים, חיובי כרטיס ותזכורות יופיעו כאן." action={!readOnly ? <Button variant="primary" icon="plus" onClick={() => open("reminder", {})}>הוספת תזכורת</Button> : undefined} />;
  const upcoming = d.agenda.filter((a) => !a.decided);
  const decided = d.agenda.filter((a) => a.decided);
  const uncertain = upcoming.some((a) => a.kind !== "verified");
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      {d.undecidedPast > 0 && <Notice tone="partial" icon="clock" title={`${d.undecidedPast} תשלומים מהעבר מחכים להחלטה`} action={!readOnly ? <Button size="sm" onClick={() => open("commitmentDecision", { item: "תשלום מהעבר", id: null })}>להחלטה</Button> : undefined}>הם לא נכללים ברשימת הקרובים.</Notice>}
      <Card title="קרובים" actions={<span className="pj-row-gap"><span className="pj-sub">סך הכול</span><Money v={d.agendaTotal} marker={uncertain ? "estimated" : undefined} /></span>}>
        <Section id="agenda-up" title="התחייבויות קרובות" minHeight={160}>
          {uncertain && <p className="pj-sub">הסכום אינו מדויק: חלק מהסכומים הם הערכה או עדיין לא ידועים.</p>}
          <EntityList label="התחייבויות קרובות" items={upcoming.map((a) => ({ id: a.id, title: a.name, meta: <>מועד חיוב: <bdi className="pj-num">{a.date}</bdi></>, badges: <> <CertaintyChip kind={a.kind} size="sm" /></>, trailing: <Money v={a.amount} dir="expense" marker={a.kind === "estimated" ? "estimated" : undefined} /> }))}
            actions={(it) => [{ label: "החלטה", icon: "check", mutating: true, onClick: () => open("commitmentDecision", { item: d.agenda.find((a) => a.id === it.id)?.name ?? "", id: it.id }) }, { label: "הוספת תזכורת", icon: "bell", mutating: true, onClick: () => open("reminder", { name: d.agenda.find((a) => a.id === it.id)?.name }) }]} />
        </Section>
      </Card>
      <LoanSchedule />
      <Card title="הוחלט בעבר">
        <EntityList label="החלטות קודמות" items={decided.map((a) => ({ id: a.id, title: a.name, meta: <><bdi className="pj-num">{a.date}</bdi></>, badges: <> <Tag>{a.decision}</Tag></>, trailing: <Money v={a.amount} dir="expense" /> }))} />
      </Card>
    </div>
  );
}

function CalendarTab() {
  const d = useData();
  const { month, readOnly } = useApp();
  const { open } = useDialogs();
  if (!d.summary.hasData) return <EmptyState title="אין נתונים ליומן" text="הלוח יתמלא בחיובים ותשלומים אחרי העלאת דוחות." />;
  const unknownDate = d.cards.filter((c) => c.chargeDate === null);
  return (
    <div className="pj-split pj-split-wide">
      <Card title={monthLabel(month)}>
        <Section id="cal-grid" title="לוח השנה" minHeight={300}>
          <p className="pj-sub">היום לפי השרת: <bdi className="pj-num">15.12.2026</bdi>. החודש שמוצג: {monthLabel(month)}.</p>
          {d.days.length === 0 ? <EmptyState kind="calm" title="אין תשלומים בחודש הזה" text="הלוח תקין, פשוט אין בו חיובים צפויים." /> : <CalendarGrid month={month} days={d.days} onPick={(day) => open("dayDrawer", { day })} />}
        </Section>
      </Card>
      <div className="pj-stack">
        <Card title="סך החודש">
          <Section id="cal-total" title="סך החודש">
            <span data-testid="calendar-total"><Money v={d.calendarTotal} size="kpi" marker="estimated" /></span>
            <InsideButton metric="calendar" title="סך החודש ביומן" />
            <p className="pj-sub">לפי נתוני השרת. לא כולל תשלומים ללא מועד ידוע.</p>
          </Section>
        </Card>
        <Card title="תשלומים ללא מועד ידוע">
          {unknownDate.length === 0 ? <p className="pj-sub">לכל החיובים יש מועד.</p> : <ul className="pj-plainlist">{unknownDate.map((c) => <li key={c.id}><span>חיוב {c.issuer} {c.last4}</span><span className="pj-sub">מועד לא ידוע</span></li>)}</ul>}
        </Card>
        <Card title="אופק קרוב">
          <ul className="pj-plainlist">{d.agenda.filter((a) => !a.decided).slice(0, 3).map((a) => <li key={a.id}><span>{a.name}<small className="pj-sub"> <bdi className="pj-num">{a.date}</bdi></small></span><Money v={a.amount} /></li>)}</ul>
        </Card>
        {!readOnly && <Button icon="plus" onClick={() => open("reminder", {})}>הוספת תזכורת</Button>}
      </div>
    </div>
  );
}

function RecurringTab() {
  const d = useData();
  const { readOnly } = useApp();
  const { open } = useDialogs();
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      {!readOnly && <div className="pj-row-gap"><Button variant="primary" icon="plus" onClick={() => open("recurringForm", { id: null })}>תשלום קבוע חדש</Button></div>}
      <Section id="recurring" title="תשלומים קבועים" minHeight={160}>
        {d.recurring.length === 0 ? <EmptyState title="אין הוראות קבע" text="תשלומים שחוזרים כל חודש יופיעו כאן, ואפשר להוסיף ידנית." /> : (
          <EntityList label="הוראות קבע ותשלומים" items={d.recurring.map((r) => ({ id: r.id, title: r.name, meta: <>ב־<bdi className="pj-num">{r.day}</bdi> בחודש · {r.account}</>, trailing: <Money v={r.amount} dir="expense" /> }))}
            actions={(it) => [{ label: "עריכה", icon: "edit", mutating: true, onClick: () => open("recurringForm", { id: it.id }) }, { label: "מחיקה", icon: "trash", danger: true, mutating: true, onClick: () => open("confirm", { title: "מחיקת תשלום קבוע", message: `"${d.recurring.find((r) => r.id === it.id)?.name}" יימחק מהרשימה.`, impact: "תנועות שכבר נרשמו לא נמחקות. אפשר לבטל מיד.", confirmLabel: "מחיקה", run: () => mock.deleteRecurring(it.id), done: "התשלום הקבוע נמחק." })}]} />
        )}
      </Section>
    </div>
  );
}

function SubscriptionsTab() {
  const d = useData();
  const { open } = useDialogs();
  const act = useAct();
  const managed = d.subs.filter((s) => s.status === "active");
  const cands = d.subs.filter((s) => s.status === "candidate");
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      <Section id="subs" title="המנויים" minHeight={160}>
        {d.subs.length === 0 ? <EmptyState title="אין מנויים" text="מנויים מזוהים מחיובים חוזרים בדוחות." /> : (
          <>
            <Card title="מנויים מנוהלים">
              <EntityList label="מנויים מנוהלים" items={managed.map((s) => ({ id: s.id, title: <span dir="auto">{s.name}</span>, meta: `מנוי מ־${s.since}`, badges: <> <CertaintyChip kind="verified" label="פעיל" size="sm" /></>, trailing: <Money v={s.amount} exact dir="expense" /> }))}
                actions={(it) => [{ label: "מחיקה", icon: "trash", danger: true, mutating: true, onClick: () => open("confirm", { title: "מחיקת מנוי", message: "המנוי יוסר מהרשימה.", impact: "אפשר לבטל מיד.", confirmLabel: "מחיקה", run: () => mock.deleteSub(it.id), done: "המנוי נמחק." }) }]} />
            </Card>
            <Card title="מועמדים לזיהוי">
              <p className="pj-sub">חיובים חוזרים שזוהו ועוד לא אושרו כמנוי.</p>
              <EntityList label="מועמדים" items={cands.map((s) => ({ id: s.id, title: <span dir="auto">{s.name}</span>, meta: s.since, trailing: <Money v={s.amount} exact dir="expense" /> }))}
                actions={(it) => [{ label: "אישור כמנוי", icon: "check", mutating: true, onClick: () => act(mock.confirmSub(it.id), "סומן כמנוי.") }]} />
            </Card>
          </>
        )}
      </Section>
      <Link className="pj-linkbtn" to="/commitments?tab=recurring">להוראות הקבע והתשלומים</Link>
    </div>
  );
}

export function CommitmentsPage() {
  const { readOnly } = useApp();
  const { open } = useDialogs();
  return (
    <Hub title="יומן והתחייבויות" subtitle="מה צפוי לצאת, ומתי" tabs={TABS.commitments} actions={!readOnly ? <Button variant="outline" icon="bell" onClick={() => open("reminder", {})}>תזכורת חדשה</Button> : undefined}>
      {(tab) => (tab === "calendar" ? <CalendarTab /> : tab === "recurring" ? <RecurringTab /> : tab === "subscriptions" ? <SubscriptionsTab /> : <Agenda />)}
    </Hub>
  );
}
