import { useState } from "react";
import { TABS } from "../app/registry";
import { Hub } from "../chrome/PageParts";
import { EmptyState, Notice, Section } from "../components/feedback";
import { Button, Card, CertaintyChip, KpiRow, KpiTile, Money } from "../components/ui";
import { useData } from "../data";
import type { CompareRow, SeriesPoint } from "../data/types";
import { monthLabel, shiftMonth } from "../lib/format";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import * as mock from "../state/mockServer";
import { BarsChart, ChartFrame, Donut, LegendItem } from "../templates/charts";
import { DataTable } from "../templates/DataTable";
import { Segmented } from "../templates/Segmented";
import { InsideButton } from "../components/InsideButton";
import { CoverageBar } from "../components/CoverageChips";
import { CONCEPTS } from "../components/Concepts";

const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--primary)", "var(--secondary)", "var(--warning)", "var(--danger)"];

function MonthlyTab() {
  const d = useData();
  const [span, setSpan] = useState<"6" | "12">("6");
  if (!d.summary.hasData) return <EmptyState title="אין נתונים לדוח" text="אחרי העלאת דוחות יופיעו כאן התפלגות ההוצאות והמגמה." />;
  const slices = d.categories.filter((c) => c.spent !== null).map((c, i) => ({ label: c.name, value: c.spent ?? 0, color: COLORS[i % COLORS.length] }));
  return (
    <div className="pj-stack">
      <Section id="rep-kpi" title="נתוני החודש" minHeight={100}>
        <KpiRow>
          <KpiTile label="נכנס" value={<span data-testid="rep-income"><Money v={d.summary.income} size="kpi" dir="income" /></span>} chip={d.summary.certainty} />
          <KpiTile label="יצא" value={<span data-testid="rep-spent"><Money v={d.summary.spent} size="kpi" dir="expense" /></span>} chip={d.summary.certainty} />
          <KpiTile label={CONCEPTS.income_minus_expense.name} value={<span data-testid="rep-left"><Money v={d.summary.left} size="kpi" /></span>} />
          <KpiTile label="ממוצע חודשי" value={<Money v={null} size="kpi" />} sub="ממתין לנתון מהשרת" delta="אין השוואה" />
        </KpiRow>
        <div className="pj-row-gap" role="group" aria-label="מה בתוך הסכומים">
          <InsideButton metric="income" title="נכנס" label="מה בתוך הנכנס" />
          <InsideButton metric="spent" title="יצא" label="מה בתוך היצא" />
          <InsideButton metric="left" title="נשאר" label="מה בתוך הנשאר" />
        </div>
      </Section>
      <div className="pj-split">
        <Card title="התפלגות ההוצאות">
          <Section id="rep-donut" title="התפלגות ההוצאות" minHeight={220}>
            <Donut slices={slices} centerLabel="הוצאות" centerValue={<Money v={d.summary.spent} size="kpi" />} />
            <ul className="pj-plainlist">{d.categories.map((c, i) => <li key={c.id}><LegendItem color={COLORS[i % COLORS.length]} label={c.name} /><Money v={c.spent} /></li>)}</ul>
          </Section>
        </Card>
        <Card title="מגמה חודשית" actions={<Segmented<"6" | "12"> label="טווח" value={span} onChange={setSpan} options={[{ value: "6", label: "6 חודשים" }, { value: "12", label: "12 חודשים" }]} />}>
          <Section id="rep-bars" title="המגמה החודשית" minHeight={220}>
            {span === "12" && <Notice tone="info" title="12 חודשים: חלקם נתוני הדגמה">ינואר עד מאי הם נתוני היסטוריה סינתטיים. יוני עד דצמבר מחושבים מהתנועות. חודש בלי נתונים מוצג בלי עמודה, לא כאפס.</Notice>}
            <ChartFrame title="הכנסות והוצאות לפי חודש" caption="חודשים חלקיים מסומנים בקווים אלכסוניים." legend={<><LegendItem color="var(--money-positive)" label="הכנסות" /><LegendItem color="var(--money-negative)" label="הוצאות" /><CertaintyChip kind="to_date" size="sm" /></>}>
              <BarsChart series={span === "12" ? d.series12.map((p) => ({ ...p, label: p.label.slice(0, 3) })) : d.series} />
            </ChartFrame>
          </Section>
        </Card>
      </div>
    </div>
  );
}

function ComparisonTab() {
  const d = useData();
  const { month } = useApp();
  if (!d.summary.hasData) return <EmptyState title="אין מה להשוות" text="ההשוואה בין חודשים מתחילה אחרי שיש נתונים לשני חודשים." />;
  return (
    <Card title={`${monthLabel(month)} מול ${monthLabel(shiftMonth(month, -1))}`}>
      <Section id="rep-compare" title="ההשוואה בין החודשים" minHeight={200}>
        <DataTable<CompareRow> caption="השוואת חודשים" rows={d.compare} rowKey={(r) => r.name}
          columns={[
            { key: "n", header: "קטגוריה", render: (r) => r.name },
            { key: "c", header: "החודש", num: true, render: (r) => <Money v={r.current} /> },
            { key: "p", header: "החודש הקודם", num: true, render: (r) => <Money v={r.previous} />, wide: true },
            { key: "d", header: "שינוי", num: true, render: (r) => (r.delta === null ? <span className="pj-sub">אין השוואה</span> : <Money v={r.delta} signed tone="auto" />) },
          ]}
          card={(r) => ({ title: r.name, meta: r.delta === null ? "אין השוואה" : <>שינוי: <Money v={r.delta} signed tone="auto" /></>, amount: <Money v={r.current} /> })} />
      </Section>
    </Card>
  );
}

function ForecastTab() {
  const d = useData();
  const { open } = useDialogs();
  const [sel, setSel] = useState<string>("keep");
  const { month, readOnly } = useApp();
  if (d.forecast.length === 0) return <EmptyState title="אין בסיס לתחזית" text="תחזית דורשת לפחות כמה חודשים של נתונים." />;
  const scenario = d.forecast.find((f) => f.id === sel) ?? d.forecast[0];
  const series: SeriesPoint[] = scenario.values.map((v, i) => ({ label: monthLabel(shiftMonth(month, i + 1)).split(" ")[0], income: v, spent: null, partial: false }));
  return (
    <div className="pj-stack">
      <Notice tone="info" icon="trend-up" title="זו תחזית, לא נתונים בפועל">התחזית מוצגת בסגנון שונה (מסגרת מקווקווית) ולא נסכמת יחד עם הוצאות בפועל.</Notice>
      <Card title="הנחות ותרחיש" actions={!readOnly ? <Button size="sm" variant="ghost" icon="undo" onClick={() => open("confirm", { title: "איפוס ההנחות", message: "ההנחות יחזרו לברירת המחדל.", impact: "העדפות התחזית השמורות יימחקו. אפשר לבטל מיד.", confirmLabel: "איפוס", run: () => mock.setMark("forecast-reset", "1", "ההנחות כבר במצב ברירת המחדל."), done: "ההנחות אופסו." })}>איפוס הנחות</Button> : undefined}>
        <Segmented<string> label="תרחיש" value={sel} onChange={setSel} options={d.forecast.map((f) => ({ value: f.id, label: f.label }))} />
        <ul className="pj-bullets"><li>הכנסה חודשית קבועה כמו בשלושת החודשים האחרונים</li><li>תשלומים קבועים והלוואות נמשכים כסדרם</li><li>חיובי כרטיס לפי הממוצע של הדוחות המאושרים</li></ul>
      </Card>
      <Card title="צפי לחיסכון חודשי" actions={<CertaintyChip kind="projected" />}>
        <Section id="rep-forecast" title="גרף התחזית" minHeight={200}>
          <ChartFrame title="צפי לחיסכון חודשי" caption="כל הערכים הם תחזית." legend={<LegendItem color="var(--primary)" label="תחזית" dashed />}>
            <BarsChart series={series} projected single />
          </ChartFrame>
          <ul className="pj-plainlist">{series.map((s) => <li key={s.label}><span>{s.label}</span><Money v={s.income} marker="projected" /></li>)}</ul>
        </Section>
      </Card>
    </div>
  );
}

export function ReportsPage() {
  return (
    <Hub title="דוחות" subtitle="תמונה חודשית, השוואה ומבט קדימה" tabs={TABS.reports}>
      {(tab) => <><CoverageBar scope="reports" />{tab === "comparison" ? <ComparisonTab /> : tab === "forecast" ? <ForecastTab /> : <MonthlyTab />}</>}
    </Hub>
  );
}
