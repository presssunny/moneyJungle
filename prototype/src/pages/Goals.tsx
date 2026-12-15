import { Hub } from "../chrome/PageParts";
import { TABS } from "../app/registry";
import { EmptyState, Notice, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, CertaintyChip, KpiRow, KpiTile, Money, ProgressBar, Tag } from "../components/ui";
import { InsideButton } from "../components/InsideButton";
import { NETWORTH_VARIANTS, useData } from "../data";
import { useAct } from "../state/actions";
import * as mock from "../state/mockServer";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { EntityList } from "../templates/EntityList";

function SavingsTab() {
  const d = useData();
  const { readOnly } = useApp();
  const { open } = useDialogs();
  if (d.goals.length === 0) return <EmptyState title="עוד אין יעדי חיסכון" text="יעד עוזר לראות כמה כבר נחסך וכמה נשאר." action={!readOnly ? <Button variant="primary" icon="plus" onClick={() => open("goalForm", { goalId: null })}>יעד חדש</Button> : undefined} />;
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      <Notice tone="info" title="סכומי היעדים עשויים לחפוף ליתרות הבנק">יעד חיסכון הוא סימון בתוך הכסף הקיים, לא חשבון נפרד.</Notice>
      <Section id="goals-summary" title="סיכום החיסכון" minHeight={90}>
        <KpiRow cols={3}>
          <KpiTile label="התקדמות רשומה" value={<span data-testid="goals-saved"><Money v={d.goalsTotals.saved} size="kpi" /></span>} />
          <KpiTile label="יעד כולל" value={<span data-testid="goals-target"><Money v={d.goalsTotals.target} size="kpi" /></span>} />
          <KpiTile label="אחוז השלמה" value={<bdi className="pj-num pj-kpi-pct" data-testid="goals-pct">{d.goalsTotals.pctLabel ?? "לא ידוע"}</bdi>} />
        </KpiRow>
        <InsideButton metric="savings" title="חיסכון" />
      </Section>
      <Section id="goals" title="יעדי החיסכון" minHeight={180}>
        <div className="pj-catgrid">
          {d.goals.map((g) => (
            <Card key={g.id} title={g.name} actions={!readOnly ? <><Button size="sm" icon="edit" onClick={() => open("goalForm", { goalId: g.id })}>עריכה</Button><Button size="sm" variant="ghost" icon="trash" onClick={() => open("confirm", { title: "מחיקת יעד", message: `היעד "${g.name}" יימחק יחד עם ההפקדות שנרשמו בו.`, impact: "הכסף עצמו לא נמחק, רק הסימון. אפשר לבטל מיד.", confirmLabel: "מחיקה", run: () => mock.deleteGoal(g.id), done: "היעד נמחק." })}>מחיקה</Button></> : undefined}>
              <div className="pj-catcard-amounts"><span data-testid={`goal-saved-${g.id}`}><Money v={g.saved} size="kpi" /></span><span className="pj-sub">מתוך <Money v={g.target} /></span></div>
              <ProgressBar pct={g.pct} tone={g.pct >= 100 ? "verified" : "primary"} label={`התקדמות ${g.name}`} />
              <p className="pj-sub">הושג <bdi className="pj-num" data-testid={`goal-pct-${g.id}`}>{g.pctLabel}</bdi></p>
              {!readOnly && <Button size="sm" icon="plus" onClick={() => open("depositForm", { goalId: g.id })}>הפקדה</Button>}
            </Card>
          ))}
        </div>
      </Section>
      {!readOnly && <Button icon="plus" onClick={() => open("goalForm", { goalId: null })}>יעד חדש</Button>}
    </div>
  );
}

function AssetsTab() {
  const d = useData();
  const { readOnly } = useApp();
  const { open } = useDialogs();
  const ms = mock.useMock();
  const act = useAct();
  const nw = d.netWorth;
  const nwLabel = nw.label === "net" ? "שווי נקי" : nw.label === "lower_bound" ? "חסם תחתון" : "שווי נקי חלקי";
  const variant = ms.marks["fixture:networth"] ?? "realistic";
  const KIND: Record<"asset" | "cash" | "liability", string> = { asset: "נכס", cash: "מזומן", liability: "התחייבות" };
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      <KpiRow cols={2}>
        <div className="pj-kpi" data-testid="networth-card" data-label={nw.label}>
          <span className="pj-kpi-label"><span data-testid="networth-label">{nwLabel}</span><CertaintyChip kind={nw.value === null ? "unknown" : nw.label === "net" ? "verified" : "partial"} size="sm" inert /></span>
          <span className="pj-kpi-value"><span data-testid="networth" data-cents={nw.valueCents ?? undefined}><Money v={nw.value} size="kpi" signed exact={nw.valueCents !== null && nw.valueCents % 100 !== 0} /></span></span>
          {nw.reason && <span className="pj-kpi-sub" data-testid="networth-reason">{nw.reason}</span>}
        </div>
        <KpiTile label="נכסים שנספרו" value={<bdi className="pj-num">{d.assets.filter((a) => a.value !== null).length} מתוך {d.assets.length}</bdi>} />
      </KpiRow>
      <InsideButton metric="networth" title="שווי נטו" />
      {!readOnly && <div className="pj-row-gap"><Button variant="primary" icon="plus" onClick={() => open("assetForm", { id: null })}>נכס חדש</Button></div>}
      {nw.components.length > 0 && (
        <details className="pj-disclosure" open data-testid="networth-breakdown">
          <summary><span>ממה מורכב השווי הנקי ({nw.components.length})</span></summary>
          <ul className="pj-plainlist" data-testid="networth-components">
            {nw.components.map((c) => (
              <li key={c.id} data-component={c.id} data-kind={c.kind} data-known={c.cents === null ? "false" : "true"} data-overlap={c.overlapsWith ?? undefined}>
                <span>{c.label} <Tag>{KIND[c.kind]}</Tag><small className="pj-sub pj-block">{c.note}</small></span>
                <span data-cents={c.cents ?? undefined}>{c.kind === "liability" && c.cents !== null && <span className="pj-sub">מופחת: </span>}<Money v={c.cents === null ? null : c.cents / 100} exact={c.cents !== null && c.cents % 100 !== 0} /></span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!readOnly && (
        <label className="pj-field pj-fixture">
          <span>נתוני בדיקה: וריאנט שווי נקי</span>
          <select data-testid="fixture-networth" value={variant} onChange={(e) => act(mock.setMark("fixture:networth", e.target.value, "הווריאנט כבר נבחר."), "וריאנט נתוני הבדיקה עודכן.")}>
            {NETWORTH_VARIANTS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </label>
      )}
      <Section id="assets" title="הנכסים" minHeight={140}>
        {d.assets.length === 0 ? <EmptyState title="עוד אין נכסים" text="אפשר להוסיף נכס כדי לראות שווי נטו." /> : (
          <EntityList label="נכסים" items={d.assets.map((a) => ({ id: a.id, title: <>{a.name} {a.value === null && <CertaintyChip kind="unknown" size="sm" />}</>, meta: a.note, trailing: <Money v={a.value} size="kpi" /> }))}
            actions={(it) => [{ label: "עריכת נכס", icon: "edit", mutating: true, onClick: () => open("assetForm", { id: it.id }) }, { label: "מחיקת נכס", icon: "trash", danger: true, mutating: true, onClick: () => open("confirm", { title: "מחיקת נכס", message: "הנכס יוסר מחישוב השווי הנקי.", impact: "אפשר לבטל מיד.", confirmLabel: "מחיקה", run: () => mock.deleteAsset(it.id), done: "הנכס נמחק." }) }]} />
        )}
      </Section>
    </div>
  );
}

export function GoalsPage() {
  return (
    <Hub title="יעדים" subtitle="חיסכון, נכסים ושווי נטו" tabs={TABS.goals}>
      {(t) => (t === "assets" ? <AssetsTab /> : <SavingsTab />)}
    </Hub>
  );
}
