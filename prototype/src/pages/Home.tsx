import { Link } from "react-router-dom";
import { Icon } from "../components/Icon";
import { Collapsible, EmptyState, Notice, Section } from "../components/feedback";
import { Button, Card, CertaintyChip, Money, Tag, Unknown } from "../components/ui";
import { useData } from "../data";
import { LAST_DATA, hasMonthData, monthLabel } from "../lib/format";
import { useMedia } from "../lib/useMedia";
import { Ring, TrendChart, ChartFrame, LegendItem } from "../templates/charts";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { useAct } from "../state/actions";
import * as mock from "../state/mockServer";
import { InsideButton } from "../components/InsideButton";
import { BudgetUseKpi, overviewTone } from "../components/BudgetUseKpi";
import { CONCEPTS, ConceptsStrip } from "../components/Concepts";
import { CoverageBar } from "../components/CoverageChips";
import { MoneyPicture } from "../components/MoneyPicture";
import { StatusLegend } from "./StatusLegend";

const FROM_HOME = { from: { label: "בית", path: "/" } };

function BalanceStrip() {
  const { month, scenario, setMonth } = useApp();
  const { open } = useDialogs();
  const { summary, budgetTotals, budgetOverview } = useData();
  if (!summary.hasData) {
    if (scenario !== "empty" && !hasMonthData(month)) {
      return <Notice tone="missing" title={`אין נתונים לחודש ${monthLabel(month)}`} action={<Button size="sm" onClick={() => setMonth(LAST_DATA)}>לחודש האחרון עם נתונים</Button>}>עוד לא הועלו דוחות שמכסים את החודש הזה, ולכן הסכומים לא ידועים.</Notice>;
    }
    return <EmptyState title="עוד לא הועלה מידע" text="אחרי העלאת דף חשבון או דוח כרטיס אשראי יופיעו כאן כמה נכנס, כמה יצא וכמה נשאר." action={<><Link className="pj-btn pj-btn-primary pj-btn-md" to="/imports"><Icon name="upload" size={18} />העלאת דוחות</Link><Link className="pj-btn pj-btn-outline pj-btn-md" to="/onboarding">התחלה מודרכת</Link></>} />;
  }
  return (
    <>
      <div className="pj-balance" aria-label={`סיכום ${monthLabel(month)}`}>
        <Link className="pj-bal-cell" data-testid="home-income" to="/transactions?tab=incomes" state={FROM_HOME}><span className="pj-kpi-label">נכנס</span><Money v={summary.income} size="kpi" dir="income" /></Link>
        <Link className="pj-bal-cell" data-testid="home-spent" to="/transactions?tab=expenses" state={FROM_HOME}><span className="pj-kpi-label">יצא</span><Money v={summary.spent} size="kpi" dir="expense" /></Link>
        <Link className="pj-bal-cell pj-bal-hero" data-testid="home-left" to="/budgets?tab=month" state={FROM_HOME}>
          <span className="pj-kpi-label">{CONCEPTS.income_minus_expense.name}{summary.left !== null && <CertaintyChip kind={summary.certainty} size="sm" inert />}</span>
          <Money v={summary.left} size="hero" signed />
          <span className="pj-bal-link">לתקציב<Icon name="chevron-left" size={14} /></span>
        </Link>
        {summary.budgetUsePct !== null && <div className="pj-bal-ring"><Ring pct={summary.budgetUsePct} label="ניצול התקציב" tone={overviewTone(budgetOverview)} testId="ring-budget-use-home" /></div>}
      </div>
      <p className="pj-caption">
        {summary.caption ?? "כל המקורות לחודש הזה אושרו."}{" "}
        <button type="button" className="pj-linkbtn" onClick={() => open("metric", { metric: "left" })}>{`מה זה "${CONCEPTS.income_minus_expense.name}"?`}</button>
      </p>
      <CoverageBar scope="home" />
      <div className="pj-row-gap" role="group" aria-label="מה בתוך הסכומים">
        <InsideButton metric="income" title="נכנס" label="מה בתוך הנכנס" />
        <InsideButton metric="spent" title="יצא" label="מה בתוך היצא" />
        <InsideButton metric="left" title="נשאר" label="מה בתוך הנשאר" />
        <span className="pj-sub" data-testid="home-budget-remaining">{CONCEPTS.gross_unused.name}: <Money v={summary.hasData ? budgetTotals.remaining : null} /></span>
      </div>
      <BudgetUseKpi scope="home" />
      <MoneyPicture scope="home" />
      <ConceptsStrip />
    </>
  );
}

function Coverage() {
  const { summary } = useData();
  const act = useAct();
  const { readOnly } = useApp();
  if (!summary.hasData) return null;
  const open = summary.coverage.filter((c) => c.state !== "verified").length;
  return (
    <details className="pj-coverage">
      <summary><Icon name="shield" size={18} /><span>כיסוי הנתונים: {summary.coverage.length} מקורות{open > 0 ? `, ${open} דורשים תשומת לב` : ", הכול מעודכן"}</span><Icon name="chevron-down" size={16} /></summary>
      <ul className="pj-plainlist">
        {summary.coverage.map((c) => <li key={c.id}><span>{c.label}<small className="pj-sub"> {c.note}</small></span><CertaintyChip kind={c.state} size="sm" /></li>)}
      </ul>
      <div className="pj-row-gap">
        <Link className="pj-btn pj-btn-outline pj-btn-sm" to="/data">לפירוט המקורות</Link>
        {!readOnly && <Button size="sm" onClick={() => act(mock.setMark("coverage-checked", "2026-12-15", "כבר סומן להיום."), "סומן: המידע מעודכן להיום.")}>בדקתי, המידע מעודכן להיום</Button>}
      </div>
    </details>
  );
}

/** Compact picture: quiet when nothing blocks, otherwise the single next step (mirrors the product's compact panel). */
function FinancialPicture() {
  const { summary, review } = useData();
  if (!summary.hasData) return null;
  const next = review.find((r) => r.blocking) ?? review[0];
  if (!next) return <p className="pj-picture-quiet"><Icon name="check-circle" size={18} />המידע נבדק להיום. <Link to="/onboarding">מה כלול בתמונה שלי?</Link></p>;
  return (
    <div className="pj-picture">
      <span className="pj-kpi-label"><Icon name="shield" size={16} />תמונת מצב כספית: הצעד הבא</span>
      <strong>{next.title}</strong>
      <p className="pj-sub">{next.why}</p>
      <div className="pj-row-gap"><Link className="pj-btn pj-btn-outline pj-btn-sm" to={next.to} state={FROM_HOME}>לצעד הבא</Link><Link className="pj-linkbtn" to="/onboarding">מה כבר ידוע ומה עוד חסר?</Link></div>
    </div>
  );
}

function NextDebit() {
  const { nextDebit, agenda } = useData();
  if (!nextDebit) return <EmptyState kind="calm" title="אין חיוב קרוב ידוע" text="כשיהיו דוחות כרטיס עם מועד חיוב, החיוב הבא יופיע כאן." />;
  const near = agenda.filter((a) => !a.decided).slice(0, 4);
  return (
    <div className="pj-split">
      <Link className="pj-nextdebit" to={`/accounts?tab=credit&card=${nextDebit.cardId}`} state={FROM_HOME}>
        <span className="pj-kpi-label"><Icon name="card" size={16} />החיוב הקרוב</span>
        <strong className="pj-nextdebit-card">{nextDebit.label}</strong>
        <Money v={nextDebit.amount} size="kpi" marker={nextDebit.estimated && nextDebit.amount !== null ? "estimated" : undefined} />
        <span className="pj-datechip"><span>מועד חיוב</span>{nextDebit.date ? <bdi className="pj-num">{nextDebit.date}</bdi> : <Unknown compact />}</span>
        <span className="pj-bal-link">לכרטיס ולפירוט<Icon name="chevron-left" size={14} /></span>
      </Link>
      <div>
        <div className="pj-listhead"><strong>חיובים קרובים</strong><Link to="/commitments?tab=calendar" className="pj-linkbtn"><Icon name="calendar" size={16} />ליומן</Link></div>
        <ul className="pj-plainlist">
          {near.map((a) => <li key={a.id}><span>{a.name}<small className="pj-sub"> <bdi className="pj-num">{a.date}</bdi></small></span><Money v={a.amount} dir="expense" marker={a.kind === "estimated" ? "estimated" : undefined} /></li>)}
        </ul>
        <InsideButton metric="nextDebit" title="החיוב הקרוב" />
      </div>
    </div>
  );
}

function ActionCenter() {
  const d = useData();
  const rows: { id: string; icon: string; text: string; to: string; cta: string }[] = [];
  if (d.undecidedPast > 0) rows.push({ id: "undecided", icon: "clock", text: `${d.undecidedPast} תשלומים מהעבר מחכים להחלטה`, to: "/commitments?tab=agenda", cta: "להחלטה" });
  d.review.filter((r) => r.blocking).forEach((r) => rows.push({ id: r.id, icon: "alert", text: r.title, to: r.to, cta: "לטיפול" }));
  if (d.uncategorized.count > 0) rows.push({ id: "uncat", icon: "tag", text: `${d.uncategorized.count} תנועות ללא קטגוריה`, to: "/transactions?tab=expenses&view=uncategorized", cta: "לסיווג" });
  rows.push({ id: "add", icon: "upload", text: "הוספת מידע: דף חשבון או דוח כרטיס", to: "/imports", cta: "העלאת דוחות" });
  rows.push({ id: "weekly", icon: "leaf", text: "בדיקת הכסף השבועית", to: "/check-in", cta: "להתחלה" });
  return (
    <ul className="pj-actions" aria-label="מה כדאי לעשות עכשיו">
      {rows.map((r) => (
        <li key={r.id}><Icon name={r.icon} size={20} /><span>{r.text}</span><Link className="pj-btn pj-btn-outline pj-btn-sm" to={r.to} state={FROM_HOME}>{r.cta}</Link></li>
      ))}
    </ul>
  );
}

function Balances() {
  const d = useData();
  return (
    <div className="pj-split">
      <div>
        <div className="pj-listhead"><strong>יתרות בנק</strong><Link to="/accounts?tab=bank" className="pj-linkbtn">לחשבונות</Link></div>
        {d.banks.length === 0 ? <p className="pj-sub">אין חשבונות בנק מחוברים.</p> : <ul className="pj-plainlist">{d.banks.map((b) => <li key={b.id}><span>{b.name} <bdi className="pj-num pj-sub">{b.last4}</bdi>{b.stale && <> <CertaintyChip kind="to_date" size="sm" /></>}</span><Money v={b.balance} /></li>)}</ul>}
      </div>
      <div>
        <div className="pj-listhead"><strong>הלוואות</strong><Link to="/accounts?tab=loans" className="pj-linkbtn">להלוואות</Link></div>
        {d.loans.filter((l) => !l.closed).length === 0 ? <p className="pj-sub">אין הלוואות פתוחות.</p> : <ul className="pj-plainlist">{d.loans.filter((l) => !l.closed).map((l) => <li key={l.id}><span>{l.name}</span><Money v={l.remaining} /></li>)}</ul>}
      </div>
    </div>
  );
}

function Trend() {
  const { series } = useData();
  if (series.length === 0) return <p className="pj-sub">אין עדיין מגמה להצגה.</p>;
  return (
    <ChartFrame title="הכנסות והוצאות, שישה חודשים" caption="החודש האחרון עדיין לא נסגר ומסומן כעד כה."
      legend={<><LegendItem color="var(--money-positive)" label="הכנסות" /><LegendItem color="var(--money-negative)" label="הוצאות" /><LegendItem color="var(--certainty-estimated)" label="חודש חלקי" dashed /></>}>
      <TrendChart series={series} />
    </ChartFrame>
  );
}

function More() {
  const d = useData();
  return (
    <div className="pj-split">
      <div>
        <strong>תובנות</strong>
        <ul className="pj-bullets">{d.insights.map((t) => <li key={t}>{t}</li>)}</ul>
        <strong>הישגים</strong>
        <ul className="pj-plainlist">{d.achievements.map((a) => <li key={a.id}><span><Icon name={a.icon} size={16} /> {a.title}</span></li>)}</ul>
      </div>
      <div>
        <div className="pj-listhead"><strong>פעילות אחרונה</strong><Link className="pj-linkbtn" to="/activity">להיסטוריה</Link></div>
        <ul className="pj-plainlist">{d.activity.slice(0, 3).map((a) => <li key={a.id}><span>{a.what}<small className="pj-sub"> {a.when}</small></span></li>)}</ul>
      </div>
    </div>
  );
}

export function HomePage() {
  const desktop = useMedia("(min-width: 1200px)");
  const { month } = useApp();
  return (
    <div className="pj-page pj-home">
      <div className="pj-greeting">
        <h1 className="pj-h1">בוקר טוב, משפחת לביא</h1>
        <p className="pj-sub">{monthLabel(month)} <Tag>עודכן ב־15.12.2026 08:40</Tag></p>
      </div>
      <Section id="balance" title="סיכום החודש" minHeight={120}><BalanceStrip /></Section>
      <Section id="coverage" title="כיסוי הנתונים" survive minHeight={44}><Coverage /></Section>
      <Section id="picture" title="תמונת מצב כספית" survive minHeight={44}><FinancialPicture /></Section>
      <Card title="צפוי בקרוב"><Section id="next-debit" title="החיוב הקרוב" minHeight={120}><NextDebit /></Section></Card>
      <Card title="מה כדאי לעשות עכשיו"><Section id="actions" title="מרכז הפעולות" minHeight={120}><ActionCenter /></Section></Card>
      <Collapsible title="יתרות ותכנון" defaultOpen={desktop}><Section id="balances" title="היתרות וההלוואות"><Balances /></Section></Collapsible>
      <Collapsible title="מגמות" defaultOpen={desktop}><Section id="trend" title="הגרף" minHeight={200}><Trend /></Section></Collapsible>
      <Collapsible title="עוד: תובנות, הישגים ופעילות אחרונה"><Section id="more" title="התוכן הנוסף"><More /></Section></Collapsible>
      <StatusLegend />
    </div>
  );
}
