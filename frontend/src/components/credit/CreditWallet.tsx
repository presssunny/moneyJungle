import { MetricExplanation } from "../common/MetricExplanation";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AsyncSection } from "../common/AsyncSection";
import { Button } from "../common/Button";
import { Card } from "../common/Card";
import { DataGapNotice } from "../common/DataGapNotice";
import { FreshnessStamp } from "../common/FreshnessStamp";
import { Input } from "../common/Input";
import { MoneyValue } from "../common/MoneyValue";
import { Select } from "../common/Select";
import { SkeletonCard } from "../common/Skeleton";
import { Table } from "../common/Table";
import { SummaryCard } from "../dashboard/SummaryCard";
import { useAsync } from "../../hooks/useAsync";
import { getWallet, createCreditCard, assignCreditCard, assignTransactionCard, getCardChargeReport } from "../../services/future.service";
import { getFinancialStatus } from "../../services/journey.service";
import { apiErrorMessage } from "../../services/api";
import { CARD_ISSUER_OPTIONS, type CreditCardInput, type CreditImport } from "../../types/models";
import { cardDigits, formatCurrency, formatDate, formatMonthKey } from "../../utils/format";
import { NextDebitHero, CardCycles, WalletCardArt } from "./WalletParts";
import { UpcomingBillingSummary } from "./UpcomingBillingSummary";
import { isB, useDesign, usePhone } from "../../design/designMode";
import { CardIdentityMark } from "./CardIdentityMark";
import { bankDataEnd, bankRowForTransaction, cyclesForCard, installmentText, nextDebitFor, serverToday, usableReport } from "./walletModel";
import "../../styles/future.css";
import "../../styles/wallet.css";

const blank: CreditCardInput = { name: "", issuer: "", lastFour: null, billingDay: null };

/**
 * הארנק: the cards as a wallet. Every amount is the server's (nextDebits → nextCharge as an estimate → card-file cycle
 * totals); the browser only arranges rows by date. Three dates are never mixed: purchase (transactionDate), the card's
 * charge date (chargeDate), and the bank debit — which exists only as a bank row in the card-charge report.
 */
export function CreditWallet({ monthKey, revision, imports, onChanged, onImport }: { monthKey: string; revision: number; imports: CreditImport[]; onChanged: () => void; onImport: () => void }) {
  const design = useDesign();
  const phone = usePhone();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("card") ?? "all";
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState(blank);
  const [importId, setImportId] = useState("");
  const [assignment, setAssignment] = useState("");
  const [singleCard, setSingleCard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const resource = useAsync(() => getWallet(monthKey), [monthKey, revision], undefined, ["credit","imports","documents","categories"]);
  // Bank evidence and the server's date/coverage load on their own: if either fails the wallet still shows, saying "לא ידוע".
  const reportRes = useAsync(() => getCardChargeReport(), [revision], "התאמת החיובים לבנק לא נטענה", ["credit", "bank", "imports"]);
  const statusRes = useAsync(() => getFinancialStatus(), [revision], "תאריך נתוני הבנק לא נטען", ["credit", "bank", "imports"]);
  const selectCard = (value: string) => {
    setParams((old) => { const next = new URLSearchParams(old); next.set("card", value); return next; }, { replace: true });
    setSearch(""); setCategory("");
  };
  async function mutate(action: () => Promise<unknown>, success: string) {
    setBusy(true); setMessage("");
    try { await action(); resource.reload(); reportRes.reload(); onChanged(); setMessage(success); }
    catch (error) { setMessage(apiErrorMessage(error)); }
    finally { setBusy(false); }
  }

  return <div className="future-page wallet-page">
    <div className="future-heading"><div><span className="text-muted">כרטיסי האשראי שלך, במקום אחד</span><h2>הארנק שלי</h2><p>בחירת כרטיס מציגה את החיוב הבא שלו ואת ההוצאות שלו ב־{formatMonthKey(monthKey)}.</p></div><div className="row-actions"><Button onClick={onImport}>ייבוא דוח</Button><Button variant="outline" onClick={() => { setDraft(blank); setFormOpen(!formOpen); }} aria-expanded={formOpen}>+ הוספת כרטיס</Button></div></div>
    {message && <p className="info-banner" role="status">{message}</p>}
    {formOpen && <Card title="כרטיס חדש"><form onSubmit={(e) => { e.preventDefault(); void mutate(async () => { const card = await createCreditCard(draft); setDraft(blank); setFormOpen(false); selectCard(String(card.id)); }, "פרטי הכרטיס נשמרו. אפשר לשייך אליו דוח או עסקאות."); }}>
      <div className="future-form">
        <Input label="שם הכרטיס" maxLength={80} required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="למשל: הכרטיס הביתי" />
        <Select label="חברת האשראי" required placeholder="בחירת חברה" value={draft.issuer} onChange={(e) => setDraft({ ...draft, issuer: e.target.value })}
          options={[...CARD_ISSUER_OPTIONS.map((name) => ({ value: name, label: name === "אחר" ? "אחרת — החיוב בבנק לא יותאם לכרטיס" : name }))]} />
        <Input label="ארבע ספרות אחרונות" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={draft.lastFour ?? ""} onChange={(e) => setDraft({ ...draft, lastFour: e.target.value || null })} />
      </div><Button type="submit" disabled={busy}>שמירת כרטיס</Button>
    </form></Card>}
    <AsyncSection resource={resource} errorTitle="לא הצלחנו לטעון את הארנק" skeleton={<SkeletonCard />}>
      {(data) => {
        const report = usableReport(reportRes.data);
        const status = statusRes.data;
        const today = serverToday(status, data);
        const bankEnd = bankDataEnd(status);
        const card = data.cards.find((item) => String(item.id) === selectedId);
        const cardSource = card ? status?.sources?.find((source) => source.key === `credit:${card.id}`) : undefined;
        const effectiveId = selectedId === "unassigned" ? "unassigned" : card ? selectedId : "all";
        const summary = effectiveId === "unassigned" ? data.unassigned : card ?? data.all;
        const label = effectiveId === "unassigned" ? "עסקאות ללא כרטיס" : card?.name ?? "כל הכרטיסים";
        const options = [{ value: "", label: "ללא שיוך" }, ...data.cards.map((item) => ({ value: String(item.id), label: `${item.name} · ${cardDigits(item.lastFour)}` }))];
        const rows = summary.transactions.filter((row) => (!category || row.categoryName === category) && row.businessName.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
        const nextOf = (id: number | null) => nextDebitFor(data, id, id === null ? data.unassigned.nextCharge : data.cards.find((c) => c.id === id)?.nextCharge ?? null);
        const unassignedNext = (data.nextDebits ?? []).some((d) => d.cardId === null) ? nextOf(null) : null;
        const reportMissing = !reportRes.loading && !report;
        // UX2 proposals: the per-card next debits arranged by date (earliest first); a card with no known date goes last.
        const byNextDate = [...data.cards].sort((a, b) => (nextOf(a.id)?.date ?? "9999").localeCompare(nextOf(b.id)?.date ?? "9999"));
        const billingTable = effectiveId === "all" && data.cards.length > 0 && (
            <div className="bento wallet-bento" aria-label="החיוב הבא בכל כרטיס">
              {design === "a" && <UpcomingBillingSummary debits={data.nextDebits ?? []} cards={data.cards} today={today} variant="row" list={false} />}
              {(design === "0" ? data.cards : byNextDate).map((item) => <NextDebitHero key={item.id} compact title={item.name} next={nextOf(item.id)} today={today} mark={design === "0" ? undefined : <CardIdentityMark card={item} cards={data.cards} />} />)}
              {unassignedNext && <NextDebitHero compact title="ללא שיוך לכרטיס" next={unassignedNext} today={today} />}
            </div>
        );
        return <>
          {isB(design) && <UpcomingBillingSummary debits={data.nextDebits ?? []} cards={data.cards} today={today} variant="band" list={false} />}
          {design !== "0" && phone && billingTable}
          <div className="wallet-carousel" role="group" aria-label="בחירת כרטיס">
            <button type="button" className="wallet-overview" aria-pressed={effectiveId === "all"} onClick={() => selectCard("all")}><span>כל הכרטיסים</span><strong><MoneyValue amount={data.all.total} /></strong><small>הוצאות שנרשמו בפירוטים מאושרים</small></button>
            {data.cards.map((item) => <WalletCardArt key={item.id} card={item} cards={data.cards} next={nextOf(item.id)} selected={effectiveId === String(item.id)} onSelect={() => selectCard(String(item.id))} />)}
            <button type="button" className="wallet-overview" aria-pressed={effectiveId === "unassigned"} onClick={() => selectCard("unassigned")}><span>ללא שיוך לכרטיס</span><strong><MoneyValue amount={data.unassigned.total} /></strong><small>שיוך ידני דרך העסקאות או הדוח</small></button>
          </div>
          {design !== "0" && !phone && billingTable}
          {!data.cards.length && <p className="info-banner">הוספת כרטיס ושיוך העסקאות יאפשרו לראות הוצאות לכל כרטיס. העסקאות הקיימות מופיעות בינתיים ללא שיוך.</p>}
          <div className="wallet-stamps">
            <FreshnessStamp label="נתוני בנק" date={bankEnd} />
            <span className="text-muted">{data.lastConfirmedImportAt ? `ייבוא הדוח המאושר האחרון: ${formatDate(data.lastConfirmedImportAt)}` : "אין עדיין דוח מאושר בחשבון"}</span>
          </div>
          {data.pendingCount > 0 && <DataGapNotice title={`${data.pendingCount} עסקאות ממתינות לאישור`} tone="warning"><p>הן אינן נכללות בסכומים עד שהדוח יאושר.</p></DataGapNotice>}
          {reportMissing && <DataGapNotice title="ההתאמה לבנק לא זמינה כרגע" tone="missing"><p>הירידה מהבנק מוצגת כ"לא ידוע" — זה לא אומר שהחיוב לא ירד.</p>{reportRes.error && <Button size="sm" variant="ghost" onClick={() => void reportRes.reload()}>נסי שוב</Button>}</DataGapNotice>}

          {design === "0" && billingTable}
          {card && <>
            <NextDebitHero title={card.name} next={nextOf(card.id)} today={today} />
            <DataGapNotice title="כיסוי רכישות בכרטיס">
              {cardSource?.observedFrom && cardSource.observedTo
                ? <p>רכישות בפירוטים מאושרים נרשמו בין {formatDate(cardSource.observedFrom)} ל־{formatDate(cardSource.observedTo)}. ייתכנו תקופות חסרות בטווח הזה.</p>
                : <p>טווח הרכישות בפירוטים מאושרים לא ידוע.</p>}
              <p>חיוב שמבוסס על פירוטים חלקיים עשוי להתעדכן עם אישור דוח נוסף.</p>
            </DataGapNotice>
            <Link className="btn btn-outline wallet-terms-link" to={`#card-terms-${card.id}`}>עריכת תנאי חיוב</Link>
            <Card title={`מועדי חיוב · ${card.name}`}>
              <p className="text-muted">מועד החיוב בכרטיס אינו תאריך הירידה מהבנק. ירידה מהבנק מוצגת רק כשיש שורת בנק שהותאמה לקובץ הכרטיס.</p>
              <CardCycles card={card} cycles={cyclesForCard(card, report, nextOf(card.id))} report={report} bankEnd={bankEnd} today={today} />
            </Card>
          </>}
          {effectiveId === "unassigned" && <NextDebitHero title="ללא שיוך לכרטיס" next={nextOf(null)} today={today} />}

          <div className="kpi-row">
            <SummaryCard label={`הוצאות · ${label}`} value={summary.total === null ? "אין נתונים" : formatCurrency(summary.total)} sub={formatMonthKey(monthKey)} />
            <SummaryCard label="שינוי מול החודש הקודם" value={summary.delta === null ? "—" : `${summary.delta > 0 ? "+" : ""}${formatCurrency(summary.delta)}`} certainty={summary.delta === null ? "unknown" : "measured"} sub="לפי עסקאות רשומות · לא בהכרח חודשים מלאים" />
          </div>
          <MetricExplanation title="מה נכלל בחיוב הקרוב?" metric="creditCharge" card={effectiveId}/>
          <Card title={`עסקאות · ${label}`}>
            <div className="future-form"><Input label="חיפוש בית עסק" type="search" value={search} onChange={(e) => setSearch(e.target.value)} /><Select label="קטגוריה" value={category} onChange={(e) => setCategory(e.target.value)} options={[{ value: "", label: "כל הקטגוריות" }, ...summary.categories.map((item) => ({ value: item.name, label: item.name }))]} /></div>
            <Table key={`${effectiveId}-${monthKey}-${search}-${category}`} rows={rows} pageSize={25} rowKey={(row) => row.id} emptyState={<p>אין עסקאות להצגה בבחירה הזו.</p>} columns={[
              { key: "date", header: "תאריך רכישה", render: (row) => formatDate(row.transactionDate) },
              { key: "business", header: "בית עסק", priority: "primary", render: (row) => <span>{row.businessName}{installmentText(row) && <small className="text-muted"> · {installmentText(row)}</small>}</span> },
              { key: "category", header: "קטגוריה", render: (row) => row.categoryName },
              { key: "charge", header: "מועד חיוב בכרטיס", render: (row) => row.chargeDate ? formatDate(row.chargeDate) : "לא ידוע" },
              { key: "bank", header: "ירידה מהבנק", render: (row) => { const bank = bankRowForTransaction(report, row.id); return bank ? <>{formatDate(bank.date)}{bank.match === "partial" && <small className="text-muted"> · יש פער</small>}</> : "לא ידוע"; } },
              { key: "amount", header: "סכום", priority: "amount", align: "left", render: (row) => <MoneyValue amount={row.amount} /> },
              { key: "card", header: "שיוך לכרטיס", render: (row) => { const select = <Select aria-label={`כרטיס לעסקה ${row.businessName}`} disabled={busy} value={row.cardId ?? ""} options={options} onChange={(e) => { void mutate(() => assignTransactionCard(row.id, e.target.value ? Number(e.target.value) : null), "שיוך העסקה עודכן"); }} />;
                // UX2: an <option> cannot hold a chip, so the chosen card's unverified-identity note sits beside the select.
                return design === "0" ? select : <span className="card-select-cell">{select}<CardIdentityMark card={data.cards.find((c) => c.id === row.cardId)} cards={data.cards} /></span>; } },
            ]} />
          </Card>
          <details className="card"><summary>סיכומים נוספים והסבר</summary><ul className="future-events">{summary.categories.map((item) => <li key={item.name}><span>{item.name}</span><strong><MoneyValue amount={item.amount} /></strong></li>)}</ul>
            <p>מימון פנימי בחודש: <MoneyValue amount={summary.financingTotal} /> — מוחרג מסכומי ההוצאה. זיכויים מקטינים את ההוצאה.</p>
            <p>חודש ההוצאה נקבע לפי תאריך הייחוס במערכת. החיוב הבא נלקח מתחזית ההתחייבויות של השרת (דף חיוב → תנאי החזר → חיובי הכרטיס); בלי תחזית — מסכום העסקאות במועד החיוב הקרוב, כהערכה. בלי לוח תשלומים מלא לא מחושבת יתרת תשלומים עתידית.</p>
          </details>
          <details className="card"><summary>שיוך דוח שלם לכרטיס</summary><p>פעולה זו משייכת מחדש את כל העסקאות בדוח. לדוח שמכיל כמה כרטיסים, השתמשו בשיוך לכל עסקה בטבלה.</p>
            <form onSubmit={(e) => { e.preventDefault(); void mutate(() => assignCreditCard(Number(importId), assignment ? Number(assignment) : null), "עסקאות הדוח שויכו"); }}>
              <div className="future-form"><Select label="דוח לשיוך" value={importId} required placeholder="בחירת דוח" onChange={(e) => { setImportId(e.target.value); setSingleCard(false); }} options={imports.map((item) => ({ value: item.id, label: item.fileName }))} /><Select label="כרטיס לשיוך הדוח" value={assignment} onChange={(e) => setAssignment(e.target.value)} options={options} /></div>
              <label className="future-check"><input type="checkbox" checked={singleCard} onChange={(e) => setSingleCard(e.target.checked)} required />כל העסקאות בדוח שייכות לכרטיס שנבחר</label><Button type="submit" disabled={busy || !importId || !singleCard}>שיוך הדוח</Button>
            </form>
          </details>
        </>;
      }}
    </AsyncSection>
  </div>;
}
