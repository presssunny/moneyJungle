import { useId, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AsyncSection } from "../common/AsyncSection";
import { Loading } from "../common/Loading";
import { DropZone } from "../common/DropZone";
import { QuickAddBar } from "../common/QuickAddBar";
import { KpiTile } from "../common/KpiTile";
import { MoneyValue } from "../common/MoneyValue";
import { CertaintyChip } from "../common/CertaintyChip";
import { DataGapNotice } from "../common/DataGapNotice";
import { MetricExplanation } from "../common/MetricExplanation";
import { Countdown, dayDifference } from "../common/Countdown";
import { UpcomingBillingSummary } from "../credit/UpcomingBillingSummary";
import { CardIdentityMark } from "../credit/CardIdentityMark";
import { cardLabel } from "../credit/cardIdentity";
import { isB, useDesign } from "../../design/designMode";
import { CERTAINTY_TEXT, certaintyLevel } from "../common/certainty";
import { PendingImportNotice } from "../bank/PendingImports";
import { IncomingPendingNotice } from "../incomes/IncomingPendingNotice";
import { OutgoingPendingNotice } from "../expenses/OutgoingPendingNotice";
import { SectionBoundary } from "../common/SectionBoundary";
import { NotificationSummary } from "./NotificationSummary";
import { MonthDataNotice } from "./MonthDataNotice";
import type { AsyncResource } from "../../hooks/useAsync";
import type { DashboardSummary, DataAvailability } from "../../types/dashboard.types";
import type { Commitment, EventSource, HomeStatus } from "../../types/journey.types";
import type { WalletNextDebit, WalletResponse } from "../../types/models";
import { apiErrorMessage } from "../../services/api";
import type { BillingOverview } from "../../services/creditBilling.service";
import { pendingBankImports, uploadSession, type ImportSessionSummary } from "../../services/journey.service";
import { cardDigits, formatDate } from "../../utils/format";

/**
 * The command center's tiles. Every figure is a server field placed as-is: nothing here adds, nets or re-derives money.
 * Accounting (monthTotals), bank cash flow and future commitments sit in separate tiles, each naming its source, and are
 * never summed together (Banker). Expenses already include confirmed card spending, so card spending is "of which".
 */
type Span = 3 | 4 | 5 | 6 | 7 | 8 | 12;
export function Tile({ span, kicker, title, action, className = "", children }: { span: Span; kicker?: string; title: string; action?: ReactNode; className?: string; children: ReactNode }) {
  const id = useId();
  return <article className={`bento-tile bento-span-${span} cc-tile ${className}`} aria-labelledby={id}>
    <header className="tile-head">
      <div>{kicker && <span className="tile-kicker">{kicker}</span>}<h3 id={id} className="cc-tile-title">{title}</h3></div>
      {action}
    </header>
    {children}
  </article>;
}

/** A named band of tiles. Its name is the region the specs and screen readers find ("היום", "צפוי בקרוב", …). */
export function Band({ title, className = "", children }: { title: string; className?: string; children: ReactNode }) {
  const id = useId();
  return <section className={`home-section cc-band ${className}`} aria-labelledby={id}><h2 id={id} className="home-section-title">{title}</h2><div className="bento">{children}</div></section>;
}

/** Where a future figure comes from, in her words. Card rows are an estimate, never a statement (Banker). */
export const SOURCE_TEXT: Record<EventSource, string> = {
  statement: "לפי דף החיוב", fixed_terms: "לפי תנאי החזר קבועים", card_rows: "הערכה לפי חיובי הכרטיס", loan_schedule: "לפי לוח הסילוקין",
  loan_estimate: "אומדן הלוואה", recurring: "תשלום קבוע", subscription: "מנוי", reminder: "תזכורת", history: "הערכה לפי חיובים קודמים",
};

const KINDS = [{ value: "bank", label: "דף חשבון בנק" }, { value: "credit", label: "פירוט כרטיס אשראי" }, { value: "loan_schedule", label: "לוח סילוקין להלוואה" }];

/** Adding data starts a session only; reviewing and approving it stays on the import screen, as always. */
export function AddDataPanel({ id }: { id: string }) {
  const navigate = useNavigate();
  const [kind, setKind] = useState("");const [busy, setBusy] = useState(false);const [error, setError] = useState("");
  async function upload(file: File) {
    setBusy(true);setError("");
    try { navigate(`/imports?session=${(await uploadSession(file, { kind })).id}`); } catch (e) { setError(apiErrorMessage(e, "לא הצלחנו להעלות את הקובץ. לא נוסף דבר; אפשר לנסות שוב.")); } finally { setBusy(false); }
  }
  return <Tile span={12} kicker="קליטה" title="הוספת מידע כספי" className="home-add-data"><div id={id}>
    <fieldset className="home-add-kinds"><legend>איזה מידע מוסיפים?</legend>
      {KINDS.map((k) => <label key={k.value}><input type="radio" name="home-add-kind" value={k.value} checked={kind === k.value} onChange={() => setKind(k.value)} /> {k.label}</label>)}
    </fieldset>
    <DropZone onFile={upload} disabled={!kind} busy={busy} accept=".xlsx,.xls,.csv,.pdf" title={kind ? "גררי לכאן את הקובץ או לחצי לבחירה" : "יש לבחור קודם את סוג המידע"} hint="אחרי ההעלאה נפתח מסך הבדיקה. שום דבר לא נשמר בלי אישורך." />
    {error && <p role="alert">{error}</p>}
    <QuickAddBar />
  </div></Tile>;
}

/** Bank statements read but not approved: they added nothing yet, so they lead the page. */
export function PendingImportsTile({ sessions }: { sessions: ImportSessionSummary[] | null }) {
  const pending = pendingBankImports(sessions);
  if (!pending.length) return null;
  return <Tile span={12} kicker="ממתין לאישור" title={`${pending.length} דוחות בנק ממתינים לך`} className="home-pending-imports">
    <p>התנועות והיתרות שלהם עוד לא נוספו לחשבונות. רק האישור שלך מוסיף אותן.</p>
    {pending.map((s) => <PendingImportNotice key={s.id} session={s} />)}
  </Tile>;
}

const BANK_STATES = ["complete", "to_date", "partial"];
const hasBankMonth = (d: DashboardSummary) => BANK_STATES.includes(d.coverage?.state ?? "unknown");

function CoverageNote({ d }: { d: DashboardSummary }) {
  const coverage = d.financial?.coverage;
  if (coverage?.state === "complete") return null;
  if (coverage?.state === "to_date" && coverage.to) {
    return <p className="text-muted" role="note">לפי הנתונים שנקלטו עד {formatDate(coverage.to)}.</p>;
  }
  return <p className="text-muted" role="note">{coverage?.state === "partial"
    ? "כיסוי חלקי · לפי הנתונים שנקלטו עד כה."
    : "כיסוי החודש לא ידוע."}</p>;
}

export function MonthBand({ title, monthKey, summary, wallet, availability }: { title: string; monthKey: string; summary: AsyncResource<DashboardSummary>; wallet: AsyncResource<WalletResponse>; availability: AsyncResource<DataAvailability> }) {
  const navigate = useNavigate();
  return <Band title={title} className="home-month">
    {availability.data && <div className="bento-span-12 cc-span-full"><MonthDataNotice data={availability.data} scope="combined" /></div>}
    <SectionBoundary title="הסיכום החשבונאי לא הוצג.">
      <Tile span={5} kicker="מקור: הרישומים החשבונאיים" title="סיכום החודש" className="cc-accounting"><AsyncSection resource={summary} errorTitle="סיכום החודש לא נטען" skeleton={<Loading />}>{(d) => <>
        <div className="cc-kpis">
          <KpiTile label="נכנס" value={<MoneyValue amount={d.financial?.income ?? null} size="lg" />} onClick={() => navigate("/transactions?tab=incomes")} />
          <KpiTile label="יצא" value={<MoneyValue amount={d.financial?.spending ?? null} size="lg" />} sub={<>מתוכן באשראי <MoneyValue amount={d.financial?.creditSpending ?? null} /></>} onClick={() => navigate("/transactions?tab=expenses")} />
          <KpiTile label="נשאר" value={<MoneyValue amount={d.financial?.balance ?? null} size="lg" signed />} sub="הכנסות פחות הוצאות בחודש" />
          <KpiTile label="תקציב מאושר" value={d.budgetOverview?.target == null
            ? "לא הוגדר תקציב" : <MoneyValue amount={d.budgetOverview.target} />}
            sub={d.budgetOverview?.overrun != null && d.budgetOverview.overrun > 0
              ? <>חריגה <MoneyValue amount={d.budgetOverview.overrun} />{d.financial?.coverage.state !== "complete" && " לפי הנתונים שנקלטו"}</>
              : undefined}
            onClick={() => navigate("/budgets")} />
        </div>
        <CoverageNote d={d} />
        {d.financial?.overlapRisk && <DataGapNotice tone="warning" title="חשד לכפל ספירה"><p>ייתכן שחיוב כרטיס בבנק והפירוט שלו נכללים בהוצאות הרשומות. <Link to="/accounts?tab=reconcile">לבדיקה בהתאמת הבנק</Link></p></DataGapNotice>}
        <MetricExplanation title="מה נכלל בסיכום החודש?" metric="surplus" month={monthKey} />
      </>}</AsyncSection></Tile>
    </SectionBoundary>
    <SectionBoundary title="תזרים הבנק לא הוצג.">
      <Tile span={4} kicker="מקור: דפי הבנק" title="תזרים בבנק" className="cc-bank" action={<Link to="/accounts?tab=reconcile">לפירוט התנועות</Link>}><AsyncSection resource={summary} errorTitle="תזרים הבנק לא נטען" skeleton={<Loading />}>{(d) => !hasBankMonth(d)
        ? <DataGapNotice tone="missing" title="אין נתוני בנק"><p>אין דפי בנק לחודש הזה, ולכן אין תזרים בנק להציג — זה לא תזרים של 0 ₪.</p></DataGapNotice>
        : <>
          <dl className="home-facts">
            <div><dt>נכנס לחשבון</dt><dd><MoneyValue amount={d.bankMonth.income} /></dd></div>
            <div><dt>יצא כהוצאה</dt><dd><MoneyValue amount={d.bankMonth.spend} /></dd></div>
            <div><dt>החזרי הלוואות (הקטנת חוב)</dt><dd><MoneyValue amount={d.bankMonth.debtReduction} /></dd></div>
            <div><dt>חיובי אשראי שכבר פורטו</dt><dd><MoneyValue amount={d.bankMonth.cardSettled} /></dd></div>
          </dl>
          {d.coverage?.state !== "complete" && <p className="text-muted">דוחות הבנק לא מכסים את כל החודש.</p>}
          {d.bankReview?.needsAttention > 0 && <p role="status"><Link to="/accounts?tab=reconcile"><MoneyValue amount={d.bankReview.needsAttention} /> לבדיקה במסך ההתאמה</Link> — למשל חיוב כרטיס שלא נמצא לו פירוט. נספר כהוצאה עד שיוחלט אחרת.</p>}
          <p className="text-muted">תזרים הבנק מוצג בנפרד. חיובי כרטיס בבנק ללא התאמה עדיין עשויים להיכלל בסיכום ההוצאות לצד הפירוט.</p>
        </>}</AsyncSection></Tile>
    </SectionBoundary>
    <SectionBoundary title="נתוני האשראי לא הוצגו.">
      <Tile span={3} kicker="מקור: פירוטי אשראי שאושרו" title="כרטיסי אשראי בחודש" action={<Link to="/accounts?tab=credit">לפירוט</Link>}><AsyncSection resource={wallet} errorTitle="נתוני האשראי לא נטענו" skeleton={<Loading />}>{(w) => <>
        <dl className="home-facts">
          <div><dt>הוצאה באשראי (כלולה בהוצאות)</dt><dd><MoneyValue amount={w.all.total} /></dd></div>
          <div><dt>מימון והלוואות — לא הוצאה</dt><dd><MoneyValue amount={w.all.financingTotal} /></dd></div>
        </dl>
        {w.pendingCount > 0 && <p role="status">פירוט כרטיס ממתין לאישור — עסקאותיו עוד לא נספרות. <Link to="/accounts?tab=credit">לאישור</Link></p>}
      </>}</AsyncSection></Tile>
    </SectionBoundary>
  </Band>;
}

export function StatusTile({ state }: { state: AsyncResource<HomeStatus> }) {
  return <Tile span={5} kicker="תכנון" title="איפה אנחנו עומדים היום?" className="home-status"><AsyncSection resource={state} errorTitle="לא ניתן לבדוק את תמונת הכסף" skeleton={<Loading />}>{(data) => <>
    {data.blockers.length > 0
      ? <><p className="financial-status">התמונה עדיין חלקית</p><p>אין כרגע מספיק מידע לאומדן יומי לאחר התחייבויות.</p><Link to="/data">מה חסר ואיך משלימים?</Link></>
      : <><p className="text-muted">אומדן לתכנון הוצאה יומית עד {formatDate(data.end)}</p><p className="financial-status stat-big"><MoneyValue amount={data.allowance.amount} /></p>{!!data.allowance.shortfall && <p>פער צפוי בכיסוי ההתחייבויות: <MoneyValue amount={data.allowance.shortfall} /></p>}</>}
    <p className="text-muted">נכון ל־{formatDate(data.today)} · {data.sources.length} פריטים בתמונה · {data.blockers.length ? "מידע חלקי" : "עדכניות אושרה"}</p>
    <p>יתרות בנק רשומות: <strong><MoneyValue amount={data.balances.length && data.balances.every((b) => b.anchor) ? data.allowance.cash : null} /></strong></p>
    <MetricExplanation metric="allowance" version={data.dataVersion}><p>{data.allowance.formula}</p><p>שמור בצד — כרית ביטחון, חיסכון וחיובי כרטיס של החודש הבא: <MoneyValue amount={data.allowance.reserves} /> · הוצאות חיוניות שטרם נרשמו: <MoneyValue amount={data.allowance.essentialReserve} /></p><ul>{data.balances.map((b) => <li key={b.id}>{b.name}: {b.explanation}</li>)}{data.allowance.assumptions.map((a) => <li key={a}>{a}</li>)}{data.blockers.map((b) => <li key={b}>{b}</li>)}</ul><Link to="/commitments">פירוט ההתחייבויות</Link></MetricExplanation>
    <MetricExplanation title="מאיפה מגיעות יתרות הבנק" metric="cash" version={data.dataVersion} />
  </>}</AsyncSection></Tile>;
}

/** Each balance as recorded, with the statement date it rests on; a balance no statement anchors says so. */
export function BalancesTile({ state }: { state: AsyncResource<HomeStatus> }) {
  return <Tile span={4} kicker="מקור: דפי הבנק" title="יתרות בחשבונות" action={<Link to="/accounts">לחשבונות</Link>}><AsyncSection resource={state} errorTitle="היתרות לא נטענו" skeleton={<Loading />}>{(d) => d.balances.length
    ? <>
      <ul className="journey-list cc-balances">{d.balances.map((b) => <li key={b.id}><span>{b.name}<small className="text-muted">{b.anchor ? `יתרה לפי דוח הבנק, נכון ל־${formatDate(b.anchor.coverageTo)}` : "לא אומתה מול דף בנק"}</small></span><strong><MoneyValue amount={b.balance} /></strong></li>)}</ul>
      <p className="text-muted">יתרות רשומות מהדוח האחרון — לא יתרה בזמן אמת, ולא מחוברות לסכומים האחרים בדף.</p>
    </>
    : <p className="text-muted">אין חשבונות בנק רשומים.</p>}</AsyncSection></Tile>;
}

/** Shown only once loans exist (or while that is still being checked); an unknown balance is "לא ידוע", never ₪0. */
export function LoansTile({ summary }: { summary: AsyncResource<DashboardSummary> }) {
  const loans = summary.data?.loans;
  if (summary.data && (!loans || loans.count === 0)) return null;
  return <Tile span={3} kicker="מקור: לוחות ההלוואות" title="הלוואות וחובות" action={<Link to="/accounts?tab=loans">להלוואות</Link>}><AsyncSection resource={summary} errorTitle="ההלוואות לא נטענו" skeleton={<Loading />}>{(d) => {
    const allUnknown = d.loans.unknownBalanceCount >= d.loans.count;
    return <>
      <dl className="home-facts">
        <div><dt>{d.loans.unknownBalanceCount && !allUnknown ? "יתרת הלוואות ידועה" : "יתרת הלוואות"}</dt><dd><MoneyValue amount={allUnknown ? null : d.loans.totalBalance} /></dd></div>
        <div><dt>החזר חודשי</dt><dd><MoneyValue amount={d.loans.monthlyPayment ?? null} /></dd></div>
      </dl>
      {d.loans.unknownBalanceCount > 0 && <p role="note">{d.loans.unknownBalanceCount} הלוואות ללא יתרה ידועה — {allUnknown ? "היתרה לא ידועה." : "הסכום לעיל אינו כל החוב."}</p>}
    </>;
  }}</AsyncSection></Tile>;
}


function FutureRow({ e, today, cards }: { e: Commitment; today: string; cards?: WalletResponse["cards"] }) {
  const card = cards && e.cardId != null ? cards.find((c) => c.id === e.cardId) : undefined;
  return <li className="timeline-item">
    <span className="timeline-when"><Countdown date={e.date} today={today} /><small className="text-muted">{formatDate(e.date)}</small></span>
    <span className="timeline-body"><Link to={e.to}>{e.name}</Link>{card && <> <CardIdentityMark card={card} cards={cards} /></>}
      <small className="text-muted">{[e.source ? SOURCE_TEXT[e.source] : null, e.decision ? null : "לבדיקה"].filter(Boolean).join(" · ")}</small></span>
    <span className="timeline-amount"><MoneyValue amount={e.amount} />{e.certainty && <CertaintyChip level={certaintyLevel(e.certainty)} />}</span>
  </li>;
}

/** The next 30 days from the server's today. Listed one by one, not totalled: amounts of different certainty never merge. */
export function FutureTile({ state, cards }: { state: AsyncResource<HomeStatus>; cards?: WalletResponse["cards"] }) {
  return <Tile span={8} kicker="מקור: התחייבויות ותחזית" title="30 הימים הקרובים" className="cc-future" action={<Link to="/commitments">לכל ההתחייבויות</Link>}><AsyncSection resource={state} errorTitle="ההתחייבויות לא נטענו" skeleton={<Loading />}>{(d) => {
    const rows = (d.upcoming ?? []).filter((event) => event.date >= d.today);
    return rows.length
      ? <><ol className="timeline">{rows.slice(0, 8).map((e) => <FutureRow key={e.key} e={e} today={d.today} cards={cards} />)}</ol>
        {rows.length > 8 && <p className="text-muted"><Link to="/commitments">ועוד {rows.length - 8} חיובים ב־30 הימים הקרובים</Link></p>}
        <p className="text-muted">תחזית — לא נוספת לסיכום החשבונאי או לתזרים הבנק.</p></>
      : <p>לא רשומים חיובים ל־30 הימים הקרובים. ייתכנו חיובים שטרם נוספו.</p>;
  }}</AsyncSection></Tile>;
}

const DEBIT_SOURCE: Record<WalletNextDebit["source"], string> = { statement: SOURCE_TEXT.statement, fixed_terms: SOURCE_TEXT.fixed_terms, card_rows: SOURCE_TEXT.card_rows };

/**
 * One next card debit, from one source: the wallet's obligations projection (the calendar's). Only when the server sends
 * no projection does the tile fall back to the billing terms' scheduled debit, and it says which one it shows.
 */
export function NextDebitTile({ wallet, billing, today, variant = "tile" }: { wallet: AsyncResource<WalletResponse>; billing: AsyncResource<BillingOverview>; today: string | null; variant?: "tile" | "hero" }) {
  const design = useDesign();
  const hero = design !== "0" && variant === "hero";
  return <Tile span={hero ? 12 : 4} kicker="מקור: פירוטים ודפי חיוב" title="החיוב הקרוב בכרטיסים" className={hero ? "cc-next-debit cc-next-debit-hero" : "cc-next-debit"} action={<Link to="/credit">לתנאי החיוב</Link>}><AsyncSection resource={wallet} errorTitle="החיוב הקרוב לא נטען" skeleton={<Loading />}>{(w) => {
    const cardName = (id: number | null) => { const c = (w.cards ?? []).find((x) => x.id === id); return c ? `${c.name} · ${cardDigits(c.lastFour)}` : "שורות שלא שויכו לכרטיס"; };
    const debits = [...(w.nextDebits ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    if (debits.length && design !== "0") {
      // UX2 proposals: the next debit leads; the others are listed one by one beside it (never totalled).
      const next = debits[0];
      const nextCard = (w.cards ?? []).find((c) => c.id === next.cardId);
      const days = today ? dayDifference(next.date, today) : null;
      return <>
        <div className="cc-nd-layout">
          <div className="cc-nd-main" data-days={days === null ? undefined : String(days)}>
            <p className="stat-big"><MoneyValue amount={next.amount} size="xl" /></p>
            <p className="cc-nd-when">{today && <><Countdown date={next.date} today={today} className="cc-nd-countdown" /> · </>}{formatDate(next.date)} · {nextCard ? <>{cardLabel(nextCard)} <CardIdentityMark card={nextCard} cards={w.cards} /></> : cardName(next.cardId)}</p>
            <p className="cc-chip-line"><CertaintyChip level={certaintyLevel(next.certainty)} /> <span className="text-muted">{DEBIT_SOURCE[next.source]}</span></p>
          </div>
          <UpcomingBillingSummary debits={debits} cards={w.cards} today={today} variant={isB(design) ? "cards" : "row"} skip={1} />
        </div>
        <BillingDebt billing={billing} />
      </>;
    }
    if (debits.length) {
      const [next, ...rest] = debits;
      return <>
        <p className="stat-big"><MoneyValue amount={next.amount} size="xl" /></p>
        <p>{today && <><Countdown date={next.date} today={today} /> · </>}{formatDate(next.date)} · {cardName(next.cardId)}</p>
        <p className="cc-chip-line"><CertaintyChip level={certaintyLevel(next.certainty)} /> <span className="text-muted">{DEBIT_SOURCE[next.source]}</span></p>
        {rest.length > 0 && <ul className="journey-list">{rest.slice(0, 4).map((d) => <li key={`${d.cardId}:${d.date}`}><span>{cardName(d.cardId)} · {formatDate(d.date)}</span><span><MoneyValue amount={d.amount} /> <CertaintyChip level={certaintyLevel(d.certainty)} /></span></li>)}</ul>}
        <BillingDebt billing={billing} />
      </>;
    }
    return <BillingFallback billing={billing} today={today} />;
  }}</AsyncSection></Tile>;
}

function BillingFallback({ billing, today }: { billing: AsyncResource<BillingOverview>; today: string | null }) {
  return <AsyncSection resource={billing} errorTitle="תנאי החיוב לא נטענו" skeleton={<Loading />}>{(b) => {
    const next = (b.cards ?? []).flatMap((c) => c.nextScheduledDebit ? [{ card: c, debit: c.nextScheduledDebit }] : []).sort((x, y) => x.debit.dueDate.localeCompare(y.debit.dueDate))[0];
    if (!next) return <><p className="text-muted">אין חיוב קרוב ידוע בפירוטים ובדפי החיוב שאושרו.</p><BillingDebt billing={billing} /></>;
    const d = next.debit;
    return <>
      <p className="stat-big"><MoneyValue amount={d.amount} size="xl" /></p>
      <p>{today && <><Countdown date={d.dueDate} today={today} /> · </>}{formatDate(d.dueDate)} · {next.card.name} · {cardDigits(next.card.lastFour)}</p>
      <p className="cc-chip-line"><CertaintyChip level={certaintyLevel(d.certainty)} /> <span className="text-muted">לפי דף החיוב ותנאי החיוב</span></p>
      <BillingDebt billing={billing} />
    </>;
  }}</AsyncSection>;
}

/** Card debt as the billing terms know it — a balance, not another "next charge". */
function BillingDebt({ billing }: { billing: AsyncResource<BillingOverview> }) {
  const cards = billing.data?.cards ?? [];
  if (!cards.length) return null;
  const unknown = cards.filter((c) => c.billingModel === "unknown").length;
  return <details className="cc-debt"><summary>חוב בכרטיסים לפי דפי החיוב</summary>
    <ul className="journey-list">{cards.map((c) => <li key={c.cardId}><span>{c.name} · {cardDigits(c.lastFour)}</span><span>{c.outstanding ? <><MoneyValue amount={c.outstanding.amount} /> <small className="text-muted">({CERTAINTY_TEXT[certaintyLevel(c.outstanding.certainty)]}, {formatDate(c.outstanding.asOf)})</small></> : "יתרה לא ידועה"}</span></li>)}</ul>
    {unknown > 0 && <p className="text-muted">מודל החיוב של {unknown} כרטיסים לא ידוע — החוב שלהם לא מחושב מהתנועות.</p>}
  </details>;
}

/** What to do now: her journey actions, statements waiting for approval and rows held out of the totals — each a link to its workflow. */
export function ActionCenterTile({ state, summary, wallet, sessions }: { state: AsyncResource<HomeStatus>; summary: AsyncResource<DashboardSummary>; wallet: AsyncResource<WalletResponse>; sessions: AsyncResource<ImportSessionSummary[]> }) {
  const bankPending = pendingBankImports(sessions.data).length;
  const review = summary.data?.bankReview;
  const cardPending = wallet.data?.pendingCount ?? 0;
  return <Tile span={12} kicker="מרכז פעולות" title="פעולות לטיפול" className="home-actions">
    <div className="cc-actions">
      <AsyncSection resource={state} errorTitle="לא ניתן לטעון פעולות חשובות" skeleton={<Loading />}>{(data) => <div>
        {data.actions.length ? <ol className="journey-steps">{data.actions.map((a) => <li key={a.id}><Link to={a.to}>{a.title}</Link><p className="text-muted">{a.reason}</p></li>)}</ol> : <p>אין כרגע פעולה דחופה במידע הרשום. אפשר להתחיל בדיקה שבועית.</p>}
        <Link to="/review">לכל הפעולות והפריטים לבדיקה ({data.actionCount})</Link>
      </div>}</AsyncSection>
      <ul className="cc-queue" aria-label="ממתין לטיפול">
        {bankPending > 0 && <li><Link to="/accounts?tab=bank">{bankPending} דוחות בנק ממתינים לאישור</Link></li>}
        {cardPending > 0 && <li><Link to="/accounts?tab=credit">{cardPending} עסקאות כרטיס ממתינות לאישור</Link></li>}
        {review && review.unresolvedCount > 0 && <li><Link to="/accounts?tab=reconcile">{review.unresolvedCount} שורות בנק בלי משמעות — לא נספרות</Link></li>}
        {review && review.pendingCount > 0 && <li><Link to="/accounts?tab=reconcile">{review.pendingCount} שורות בנק ממתינות לסיווג</Link></li>}
        {!bankPending && !cardPending && !review?.unresolvedCount && !review?.pendingCount && <li className="text-muted">אין ייבוא או שורות בנק שממתינים לך.</li>}
      </ul>
    </div>
    <div className="cc-notices">
      <SectionBoundary title="סטטוס התקבולים בבנק לא הוצג."><IncomingPendingNotice /></SectionBoundary>
      <SectionBoundary title="סטטוס התשלומים מהבנק לא הוצג."><OutgoingPendingNotice /></SectionBoundary>
      <SectionBoundary title="סיכום ההתראות לא הוצג."><NotificationSummary /></SectionBoundary>
    </div>
  </Tile>;
}

const OPEN = ["uploaded", "processing", "needs_input", "ready_for_review", "review"];
export function SourcesBand({ state, sessions }: { state: AsyncResource<HomeStatus>; sessions: AsyncResource<ImportSessionSummary[]> }) {
  return <Band title="מקורות ומצב הנתונים" className="home-sources">
    <Tile span={6} kicker="מקורות" title="מה יש בתמונה" action={<Link to="/data">לכל המקורות</Link>}><AsyncSection resource={state} errorTitle="המקורות לא נטענו" skeleton={<Loading />}>{(d) => <>
      {d.sources.length ? <ul className="journey-list">{d.sources.map((s) => <li key={s.key}><span>{s.name}</span><span className="text-muted">{s.observedFrom && s.observedTo ? `רשומות מ־${formatDate(s.observedFrom)} עד ${formatDate(s.observedTo)}` : "אין רשומות"}</span></li>)}</ul> : <p className="text-muted">עוד לא נוספו מקורות.</p>}
      <p className="text-muted">טווח של רשומות אינו הוכחה שהחודשים בו מכוסים במלואם.{d.blockers.length ? ` ${d.blockers.length} פריטים חסרים לתמונה מלאה.` : ""}</p>
    </>}</AsyncSection></Tile>
    <Tile span={6} kicker="ייבוא" title="ייבואים פתוחים"><AsyncSection resource={sessions} errorTitle="הייבואים לא נטענו" skeleton={<Loading />}>{(rows) => {
      const open = rows.filter((s) => OPEN.includes(s.status) || s.status === "failed").slice(0, 5);
      return open.length ? <ul className="journey-list">{open.map((s) => <li key={s.id}><Link to={`/imports?session=${s.id}`}>{s.fileName}</Link><span>{s.status === "failed" ? `נעצר: ${s.failureReason ?? "אפשר לנסות שוב"}` : "ממתין לבדיקה ולאישור"}</span></li>)}</ul> : <p className="text-muted">אין ייבואים שממתינים לטיפול.</p>;
    }}</AsyncSection></Tile>
  </Band>;
}
