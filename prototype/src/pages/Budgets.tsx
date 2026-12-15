import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CatIcon, CategoryStatus, EvidenceTag } from "../components/BudgetBits";
import { BudgetUseKpi, overviewTone } from "../components/BudgetUseKpi";
import { CONCEPTS, ConceptsStrip } from "../components/Concepts";
import { CoverageBar } from "../components/CoverageChips";
import { MoneyPicture } from "../components/MoneyPicture";
import { toneStatusOf } from "../components/tone";
import { Icon } from "../components/Icon";
import { InsideButton } from "../components/InsideButton";
import { monthKey, shiftMonth } from "../lib/format";
import * as mock from "../state/mockServer";
import { TABS } from "../app/registry";
import { Hub } from "../chrome/PageParts";
import type { RowAction } from "../components/ActionMenu";
import { EmptyState, Notice, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, CertaintyChip, Money, ProgressBar, Tag } from "../components/ui";
import { insideOf, useData, type InsideMetric } from "../data";
import type { BudgetGroupView, CategoryRow } from "../data/types";
import { Lines } from "../dialogs/Extra";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { Ring } from "../templates/charts";
import { DataTable } from "../templates/DataTable";
import { EntityList } from "../templates/EntityList";
import { Segmented } from "../templates/Segmented";
import { BudgetCompare } from "./BudgetCompare";
import { PlanView } from "./BudgetPlan";

function barTone(c: CategoryRow): "alert" | "verified" | "primary" {
  return c.excessCents > 0 ? "alert" : c.status === "within" ? "verified" : "primary";
}

/** Whole shekels when the amount is whole, exact agorot otherwise, so the reconciliation never hides a rounding gap. */
function Amt({ c }: { c: number | null }) {
  return <Money v={c === null ? null : c / 100} exact={c !== null && c % 100 !== 0} />;
}

function Fig({ testId, alias, label, v, c, metric, sub, tone, signed }: {
  testId: string; alias?: string; label: string; v: number | null; c: number | null; metric?: InsideMetric; sub?: ReactNode; tone?: "alert"; signed?: boolean;
}) {
  const value = <span data-testid={testId} data-cents={c ?? undefined}><Money v={v} size="kpi" signed={signed} exact={c !== null && c % 100 !== 0} /></span>;
  return (
    <div className={`pj-fig ${tone === "alert" ? "pj-fig-alert" : ""}`}>
      <span className="pj-kpi-label">{label}</span>
      <span className="pj-kpi-value">{alias ? <span data-testid={alias}>{value}</span> : value}</span>
      {sub && <span className="pj-kpi-sub">{sub}</span>}
      {metric && <InsideButton metric={metric} title={label} />}
    </div>
  );
}

function noteOf(c: CategoryRow, partial: boolean): ReactNode {
  const asRecorded = partial ? " · חריגה לפי מה שנרשם" : "";
  if (c.status === "no_budget") return "אין תקציב: לא הוגדר יעד, וזה לא אפס";
  if (c.status === "unknown") return "אין נתון הוצאה, ולכן אין השוואה ליעד";
  if (c.status === "zero") return c.excessCents > 0 ? <>חריגה של <Amt c={c.excessCents} /> מול יעד אפס{asRecorded}</> : "יעד אפס, ללא אחוז";
  if (c.excessCents > 0) return <>חריגה של <Amt c={c.excessCents} /> · נוצל <bdi className="pj-num">{c.pctLabel}%</bdi>{asRecorded}</>;
  if (c.targetCents === null || c.spentCents === null) return null;
  return <>נותר <Amt c={c.targetCents - c.spentCents} /> · נוצל <bdi className="pj-num">{c.pctLabel}%</bdi></>;
}

interface CardHandlers { onOpen: (c: CategoryRow) => void; onEdit: (c: CategoryRow) => void; onDelete: (c: CategoryRow) => void }

function CategoryCard({ c, partial, readOnly, onOpen, onEdit, onDelete }: CardHandlers & { c: CategoryRow; partial: boolean; readOnly: boolean }) {
  const noTarget = c.target === null;
  const tone = toneStatusOf(c);
  return (
    <article className={`pj-catcard pj-catcard-${c.status}`} data-testid={`cat-card-${c.id}`} data-status={c.status} data-tone={tone} data-group={c.group}>
      <div className="pj-catcard-head">
        <button type="button" className="pj-catcard-name" onClick={() => onOpen(c)}><CatIcon icon={c.icon} /><strong>{c.name}</strong></button>
        {!readOnly && (
          <span className="pj-catcard-acts">
            <button type="button" className="pj-iconbtn" aria-label={`עריכת יעד ${c.name}`} title="עריכת יעד" onClick={() => onEdit(c)}><Icon name="edit" size={19} /></button>
            <button type="button" className="pj-iconbtn pj-iconbtn-danger" aria-label={`מחיקת יעד ${c.name}`} title={noTarget ? "אין יעד למחיקה בקטגוריה הזו." : "מחיקת יעד"} aria-disabled={noTarget ? true : undefined} onClick={() => onDelete(c)}><Icon name="trash" size={19} /></button>
          </span>
        )}
      </div>
      <div className="pj-catcard-chips"><CategoryStatus c={c} /><EvidenceTag id={c.id} evidence={c.evidence} /></div>
      <span className="pj-catcard-amounts">
        {c.spentCents === 0 ? <span>הוצאה בפועל <Amt c={0} /></span> : <Amt c={c.spentCents} />}
        {c.target !== null && <span className="pj-sub">מתוך <Amt c={c.targetCents} /></span>}
      </span>
      {c.pct !== null && <ProgressBar pct={c.pct} tone={barTone(c)} toneId={tone} label={`ניצול ${c.name}`} />}
      <span className="pj-sub">{noteOf(c, partial)}</span>
    </article>
  );
}

function NotCounted() {
  const d = useData();
  const ms = mock.useMock();
  const v = insideOf(d, ms, "budget_recorded", null);
  const lines = [...v.excluded, ...v.commitments];
  return (
    <details className="pj-disclosure" data-testid="budget-not-counted">
      <summary><span>מה לא נספר ({lines.length})</span></summary>
      <p className="pj-sub">החזר קרן של הלוואה או משכנתא הוא החזר חוב ולא הוצאה. הריבית נספרת פעם אחת, כמימון. חיוב כרטיס בבנק, כפילויות, תחזיות והתחייבויות לא נוספות מעל מה שנרשם.</p>
      <Lines lines={lines} empty="אין שורות שהוחרגו." />
    </details>
  );
}

function MonthView() {
  const d = useData();
  const ms = mock.useMock();
  const { readOnly, scenario, month } = useApp();
  const mk = monthKey(month);
  const prevMk = monthKey(shiftMonth(month, -1));
  const prevCount = Object.keys(ms.budgets[prevMk] ?? {}).length;
  const { open, toast } = useDialogs();
  const [view, setView] = useState<"cards" | "table">("cards");
  const o = d.budgetOverview;
  const partial = o.certainty === "partial";

  const edit = (c: CategoryRow): void => open("budgetForm", { category: c });
  const del = (c: CategoryRow): void => {
    if (c.target === null) { toast("אין יעד למחיקה בקטגוריה הזו.", { tone: "info" }); return; }
    open("confirm", { title: "מחיקת יעד", message: `היעד של "${c.name}" יימחק.`, impact: "ההוצאות בקטגוריה לא נמחקות. אפשר לבטל מיד.", confirmLabel: "מחיקת יעד", run: () => mock.deleteBudget(mk, c.id), done: "היעד נמחק." });
  };
  const openCat = (c: CategoryRow): void => open("categoryDrawer", { category: c });
  const actions = (c: CategoryRow): RowAction[] => [
    { label: `עריכת יעד ${c.name}`, icon: "edit", mutating: true, onClick: () => edit(c) },
    { label: `מחיקת יעד ${c.name}`, icon: "trash", danger: true, mutating: true, reason: c.target === null ? "אין יעד למחיקה בקטגוריה הזו." : undefined, onClick: () => del(c) },
    { label: `מה בתוך הסכום: ${c.name}`, icon: "info", onClick: () => open("inside", { metric: "category", categoryId: c.id, title: c.name }) },
  ];

  if (!d.summary.hasData) return <EmptyState title="אין תקציב להצגה" text="עוד אין נתוני חודש. אפשר להגדיר יעדים גם לפני שהועלו דוחות." action={!readOnly ? <Button variant="primary" icon="plus" onClick={() => open("budgetForm", { category: null })}>הוספת יעד</Button> : undefined} />;

  const table = (g: BudgetGroupView): ReactNode => (
    <DataTable<CategoryRow> caption={`קטגוריות ${g.title}`} rows={g.categories} rowKey={(c) => c.id} actions={actions} onOpen={openCat} openLabel="פרטים"
      columns={[
        { key: "n", header: "קטגוריה", render: (c) => <span className="pj-row-name"><CatIcon icon={c.icon} />{c.name}</span> },
        { key: "t", header: "יעד", num: true, render: (c) => (c.target === null ? <Tag>אין תקציב</Tag> : <Amt c={c.targetCents} />) },
        { key: "s", header: "הוצאה", num: true, render: (c) => (c.spentCents === 0 ? <span>₪0 בפועל</span> : <Amt c={c.spentCents} />) },
        { key: "p", header: "ניצול", num: true, render: (c) => (c.pctLabel === null ? <span className="pj-sub">אין אחוז</span> : <bdi className="pj-num">{c.pctLabel}%</bdi>), wide: true },
        { key: "r", header: "נותר", num: true, render: (c) => (c.targetCents === null || c.spentCents === null ? <span className="pj-sub">{c.target === null ? "אין יעד" : "לא ידוע"}</span> : c.excessCents > 0 ? <>חריגה <Amt c={c.excessCents} /></> : <Amt c={c.targetCents - c.spentCents} />), wide: true },
        { key: "st", header: "מצב", render: (c) => <CategoryStatus c={c} /> },
        { key: "ev", header: "ראיה", render: (c) => <EvidenceTag id={c.id} evidence={c.evidence} />, wide: true },
      ]}
      card={(c) => ({ title: <span className="pj-row-name"><CatIcon icon={c.icon} />{c.name}</span>, meta: <CategoryStatus c={c} inert />, amount: <Amt c={c.spentCents} /> })} />
  );

  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      {scenario === "partial" && <Notice tone="partial" title="התקציב מבוסס על נתונים חלקיים">הסכומים הם עד כה. חריגות שנרשמו מוצגות, אבל בלי הדוחות החסרים אין כאן אישור שקטגוריה עומדת ביעד.</Notice>}
      {scenario === "unknown" && <Notice tone="missing" title="עוד אין דוחות לחודש הזה">הסכומים לא ידועים, ולכן לא מוצגים כאפס.</Notice>}
      <Section id="budget-mp" title="שלושה מספרים שונים" minHeight={120}><MoneyPicture scope="budgets" /></Section>
      <ConceptsStrip />
      <Section id="budget-kpis" title="התאמת ההוצאות לתקציב" minHeight={150}>
        <div className="pj-recon">
          <div className="pj-recon-head">
            <p className="pj-sub" data-testid="budget-equation">סך הוצאות רשומות = הוצאות עם יעד + הוצאות ללא יעד + הוצאות ללא קטגוריה.</p>
            <CertaintyChip kind={o.certainty} label={partial ? "חלקי: עד כה" : undefined} size="sm" />
          </div>
          <CoverageBar scope="budgets" />
          <div className="pj-recon-row pj-recon-sum" role="group" aria-label="מרכיבי ההוצאות הרשומות">
            <Fig testId="budget-recorded" label="סך הוצאות רשומות" v={o.recorded} c={o.cents.recorded} metric="budget_recorded" />
            <Fig testId="budget-budgeted" alias="budget-spent" label="הוצאות עם יעד" v={o.budgeted} c={o.cents.budgeted} metric="budget_budgeted" sub={<>מתוך יעד כולל <span data-testid="budget-total-target"><Money v={d.budgetTotals.target} /></span></>} />
            <Fig testId="budget-unbudgeted" label="הוצאות ללא יעד" v={o.unbudgeted} c={o.cents.unbudgeted} metric="budget_unbudgeted" />
            <Fig testId="budget-uncategorized" label="הוצאות ללא קטגוריה" v={o.uncategorized} c={o.cents.uncategorized} metric="budget_uncategorized"
              sub={<><bdi className="pj-num">{o.uncategorizedCount}</bdi> תנועות · <Link to="/transactions?tab=expenses&view=uncategorized" state={{ from: { label: "תקציב", path: "/budgets?tab=month" } }}>לסיווג</Link></>} />
          </div>
          <div className="pj-recon-row pj-recon-vs" role="group" aria-label="מול היעדים">
            <Fig testId="budget-remaining" label={CONCEPTS.gross_unused.name} v={o.remaining} c={o.cents.remaining} metric="budget_remaining" sub="ברוטו: מרווח בקטגוריות עם יעד שלא חרגו" />
            <Fig testId="budget-overrun" label={CONCEPTS.overspend.name} v={o.overrun} c={o.cents.overrun} metric="budget_overrun" tone="alert" sub={partial ? "חריגה לפי מה שנרשם, לא מקוזזת" : "סכום החריגות, לא מקוזז מהנותר"} />
            <Fig testId="budget-net" label={CONCEPTS.net_remaining.name} v={o.net} c={o.cents.net} signed sub="נותר בתקציב פחות חריגה מצטברת" />
            {d.summary.budgetUsePct !== null && <div className="pj-recon-ring"><Ring pct={d.summary.budgetUsePct} label="ניצול התקציב" tone={overviewTone(o)} testId="ring-budget-use-budgets" /></div>}
          </div>
          <div className="pj-recon-row pj-recon-use"><BudgetUseKpi scope="budgets" /></div>
        </div>
      </Section>
      <Card title="קטגוריות לפי סוג" actions={<>
        <Segmented<"cards" | "table"> label="תצוגה" value={view} onChange={setView} options={[{ value: "cards", label: "כרטיסים" }, { value: "table", label: "טבלה" }]} />
        {!readOnly && <Button size="sm" icon="plus" onClick={() => open("budgetForm", { category: null })}>הוספת יעד</Button>}
        {!readOnly && <Button size="sm" icon="copy" onClick={() => open("confirm", { title: "העתקה מהחודש הקודם", message: `יועתקו היעדים של ${prevCount} קטגוריות מהחודש הקודם. יעדים קיימים בחודש הזה יוחלפו, ומקור כל יעד נשמר.`, impact: `תצוגה מקדימה: ${prevCount} קטגוריות. אפשר לבטל מיד.`, confirmLabel: "העתקה", tone: "primary", run: () => mock.copyBudgets(prevMk, mk), done: "היעדים הועתקו." })}>העתקה מהחודש הקודם</Button>}
      </>}>
        <Section id="budget-cats" title="קטגוריות התקציב" minHeight={200}>
          <div className="pj-bgroups">
            {d.budgetGroups.filter((g) => g.count > 0).map((g) => (
              <section key={g.id} className="pj-bgroup" data-testid={`budget-group-${g.id}`} data-count={g.count} aria-labelledby={`bg-${g.id}`}>
                <header className="pj-bgroup-head">
                  <h3 id={`bg-${g.id}`} className="pj-bgroup-title">{g.title}<span className="pj-count" data-testid={`budget-group-count-${g.id}`}>{g.count}</span></h3>
                  <span className="pj-bgroup-sum">סך ההוצאה{g.incomplete ? " עד כה" : ""}: <span data-testid={`budget-group-spent-${g.id}`} data-cents={g.spentCents ?? undefined}><Amt c={g.spentCents} /></span></span>
                </header>
                <p className="pj-sub">{g.note}</p>
                {view === "cards" ? (
                  <div className="pj-catgrid">
                    {g.categories.map((c) => <CategoryCard key={c.id} c={c} partial={partial} readOnly={readOnly} onOpen={openCat} onEdit={edit} onDelete={del} />)}
                  </div>
                ) : table(g)}
              </section>
            ))}
          </div>
        </Section>
      </Card>
      <BudgetCompare />
      <NotCounted />
    </div>
  );
}

function HistoryView() {
  const d = useData();
  const ms = mock.useMock();
  if (!d.summary.hasData) return <EmptyState title="אין עדיין תוכניות" text="כשתוחל תוכנית תקציב, היא תופיע כאן עם המקור והתאריך." />;
  return (
    <EntityList label="היסטוריית תוכניות" items={ms.plans.map((p) => ({ id: p.id, title: p.title, meta: p.meta, badges: <> <Tag tone={p.source === "מהמלצה" ? "primary" : "neutral"}>{p.source}</Tag></> }))} />
  );
}

export function BudgetsPage() {
  return (
    <Hub title="תקציב" subtitle="יעדים חודשיים מול הוצאה בפועל" tabs={TABS.budgets}>
      {(tab) => (tab === "plan" ? <PlanView /> : tab === "history" ? <HistoryView /> : <MonthView />)}
    </Hub>
  );
}
