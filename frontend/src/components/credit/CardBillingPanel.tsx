import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { AsyncSection } from "../common/AsyncSection";
import { Button } from "../common/Button";
import { Card } from "../common/Card";
import { Input } from "../common/Input";
import { Modal } from "../common/Modal";
import { Select } from "../common/Select";
import { SkeletonRows } from "../common/Skeleton";
import { Table } from "../common/Table";
import { useAsync } from "../../hooks/useAsync";
import { useConfirm } from "../../hooks/useConfirm";
import { toastApiError } from "../../services/api";
import { CERTAINTY_LABELS, MODEL_LABELS, STATUS_LABELS, billingAction, getBilling, type CardBilling, type Certainty } from "../../services/creditBilling.service";
import { MASKED_AMOUNT, areAmountsMasked, cardDigits, formatCurrency, formatDate } from "../../utils/format";

const Tag = ({ c }: { c: Certainty }) => <span className={`uncert-badge uncert-badge-${c === "user_reported" ? "reported" : c}`}>{CERTAINTY_LABELS[c]}</span>;
const show = (v: { amount: number; certainty: Certainty; asOf?: string } | null) => v ? <>{formatCurrency(v.amount)} <Tag c={v.certainty} />{v.asOf ? <span className="text-muted"> · נכון ל־{formatDate(v.asOf)}</span> : null}</> : <>לא ידוע <Tag c="unknown" /></>;
const toNum = (s: FormDataEntryValue | null) => (s === null || String(s).trim() === "" ? null : Number(s));
const toStr = (s: FormDataEntryValue | null) => (s === null || String(s).trim() === "" ? null : String(s));

/**
 * Card billing (M7.1): terms by date, statements as printed, and bank repayments tied to statements — every value
 * labelled verified / yours / estimated / unknown. Nothing is inferred; each change asks first and can be undone.
 */
export function CardBillingPanel() {
  const res = useAsync(getBilling, [], "לא הצלחנו לטעון את נתוני החיוב של הכרטיסים", ["credit", "bank", "imports"]);
  const confirm = useConfirm();
  const { hash } = useLocation();
  const data = res.data;
  useEffect(() => {
    if (!data || !/^#card-terms-\d+$/.test(hash)) return;
    const section = document.getElementById(hash.slice(1));
    if (!(section instanceof HTMLDetailsElement)) return;
    section.open = true;
    section.querySelector("summary")?.focus();
  }, [hash, data]);
  const [alloc, setAlloc] = useState<Record<number, { statementId: string; amount: string }>>({});
  // Ending a terms period asks for its date in the app's own accessible dialog (M7.5 — was window.prompt).
  const [ending, setEnding] = useState<{ id: number; to: string } | null>(null);
  const act = (title: string, message: string, path: Parameters<typeof billingAction>[0], body: Record<string, unknown>, after?: () => void) =>
    confirm.ask({ title, confirmLabel: "לאשר", message }, async () => { try { await billingAction(path, body);after?.();res.reload(); } catch (e) { toastApiError(e); } });

  function saveTerms(card: CardBilling, e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { cardId: card.cardId, effectiveFrom: String(f.get("effectiveFrom")), effectiveTo: toStr(f.get("effectiveTo")), billingModel: String(f.get("billingModel")),
      creditLimit: toNum(f.get("creditLimit")), fixedRepayment: toNum(f.get("fixedRepayment")), billingDay: toNum(f.get("billingDay")), annualRate: toNum(f.get("annualRate")),
      monthlyFee: toNum(f.get("monthlyFee")), source: String(f.get("source")), evidence: toStr(f.get("evidence")) };
    act("תנאי חיוב", `לשמור תנאי חיוב לכרטיס ${cardDigits(card.lastFour)} מ־${body.effectiveFrom}? ערך ריק נשמר כ"לא ידוע", לא כאפס.`, "terms", body);
  }
  function saveStatement(card: CardBilling, e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { cardId: card.cardId, closingDate: String(f.get("closingDate")), dueDate: toStr(f.get("dueDate")), statementBalance: toNum(f.get("statementBalance")),
      minimumDue: toNum(f.get("minimumDue")), scheduledDebit: toNum(f.get("scheduledDebit")), financingCharges: toNum(f.get("financingCharges")), fees: toNum(f.get("fees")),
      creditLimit: toNum(f.get("creditLimit")), availableCredit: toNum(f.get("availableCredit")), source: String(f.get("source")), evidence: toStr(f.get("evidence")) };
    act("דף חיוב", `להוסיף דף חיוב לכרטיס ${cardDigits(card.lastFour)} שנסגר ב־${body.closingDate}? הערכים יירשמו כפי שהוזנו.`, "statements", body);
  }

  return (
    <Card title="חיוב כרטיסי אשראי — תנאים, דפי חיוב ותשלומים">
      {confirm.dialog}
      <Modal title="סיום תקופת תנאים" open={!!ending} onClose={() => setEnding(null)}
        footer={<><Button variant="ghost" onClick={() => setEnding(null)}>ביטול</Button>
          <Button disabled={!ending?.to} onClick={() => { const e = ending!;setEnding(null);act("סיום תקופה", `לסיים את התנאים ב־${e.to}?`, "terms/end", { id: e.id, effectiveTo: e.to }); }}>המשך</Button></>}>
        <Input label="תאריך סיום" type="date" required value={ending?.to ?? ""} onChange={(e) => setEnding((x) => (x ? { ...x, to: e.target.value } : x))} />
      </Modal>
      <AsyncSection resource={res} errorTitle="לא הצלחנו לטעון את נתוני החיוב" skeleton={<SkeletonRows rows={4} />}>
        {(data) => (<>
          {data.cards.map((card) => (
            <section key={card.cardId} aria-label={`חיוב כרטיס ${cardDigits(card.lastFour)}`} className="card-billing">
              <h3><bdi>{card.name}</bdi> · {cardDigits(card.lastFour)} — {MODEL_LABELS[card.billingModel]}{card.terms ? <> <Tag c={card.terms.certainty} /></> : null}</h3>
              <div className="incoming-totals">
                <div><span className="text-muted">יתרה לפי דף חיוב</span> <strong>{show(card.outstanding)}</strong></div>
                <div><span className="text-muted">מסגרת</span> <strong>{show(card.creditLimit)}</strong></div>
                <div><span className="text-muted">אשראי פנוי</span> <strong>{show(card.availableCredit)}</strong></div>
                <div><span className="text-muted">החיוב הבא</span> <strong>{card.nextScheduledDebit ? <>{formatCurrency(card.nextScheduledDebit.amount)} · {formatDate(card.nextScheduledDebit.dueDate)} <Tag c={card.nextScheduledDebit.certainty} /></> : "לא ידוע"}</strong></div>
                <div><span className="text-muted">מימון ועמלות</span> <strong className="mono">{formatCurrency(card.financing.total + card.financing.fromStatements)}</strong></div>
                <div><span className="text-muted">חיובים עתידיים בתזרים</span> <strong>{card.futureCharges.cashFlowSource === "statement" ? "לפי דף החיוב (בלי כפילות)" : card.futureCharges.cashFlowSource === "card_rows" ? `${formatCurrency(card.futureCharges.amount)} לפי הפירוט` : "לא ידוע"}</strong></div>
              </div>
              {card.statements.length > 0 && <Table rowKey={(s) => s.id} rows={card.statements} pageSize={12} columns={[
                { key: "c", header: "סגירה", render: (s) => formatDate(s.closingDate) }, { key: "d", header: "מועד חיוב", render: (s) => s.dueDate ? formatDate(s.dueDate) : "—" },
                { key: "b", header: "יתרה", align: "left", render: (s) => s.statementBalance === null ? "לא ידוע" : formatCurrency(s.statementBalance) },
                { key: "m", header: "מינימום", align: "left", render: (s) => s.minimumDue === null ? "—" : formatCurrency(s.minimumDue) },
                { key: "s", header: "חיוב מתוכנן", align: "left", render: (s) => s.scheduled ? <>{formatCurrency(s.scheduled.amount)} <Tag c={s.scheduled.certainty} /></> : "לא ידוע" },
                { key: "a", header: "שולם בפועל", align: "left", render: (s) => formatCurrency(s.actual) },
                { key: "st", header: "סטטוס", render: (s) => STATUS_LABELS[s.status] ?? s.status },
                { key: "p", header: "", render: (s) => <>{s.payments.map((p) => <Button key={p.id} size="sm" variant="ghost" onClick={() => act("ביטול שיוך", `לבטל את שיוך התשלום מ־${p.date} (${p.amount}) לדף החיוב?`, "release", { paymentId: p.id })}>ביטול {formatCurrency(p.amount)}</Button>)}
                  {!s.payments.length && <Button size="sm" variant="ghost" onClick={() => act("מחיקת דף חיוב", "למחוק את דף החיוב שהוזן?", "statements/remove", { id: s.id })}>מחיקה</Button>}</> },
              ]} />}
              <details id={`card-terms-${card.cardId}`}><summary>עריכת תנאי חיוב לפי תאריך</summary>
                <p>יום חיוב קבוע: {card.terms?.billingDay ?? "לא ידוע"}. לשינוי, סיימי את התנאים הקודמים והוסיפי תקופה מתאריך התחולה החדש.</p>
                {card.termsHistory.map((t) => <p key={t.id}>{formatDate(t.effectiveFrom)}–{t.effectiveTo ? formatDate(t.effectiveTo) : "היום"} · {MODEL_LABELS[t.billingModel]} ({t.source})
                  {!t.effectiveTo && <Button size="sm" variant="ghost" onClick={() => setEnding({ id: t.id, to: "" })}>סיום תקופה</Button>}
                  <Button size="sm" variant="ghost" onClick={() => act("מחיקת תנאים", "למחוק את התנאים האלה?", "terms/remove", { id: t.id })}>מחיקה</Button></p>)}
                <form className="incoming-actions" onSubmit={(e) => saveTerms(card, e)}>
                  <Input label="מתאריך" name="effectiveFrom" type="date" required /><Input label="עד תאריך" name="effectiveTo" type="date" />
                  <Select label="מודל חיוב" name="billingModel" defaultValue="unknown" options={Object.entries(MODEL_LABELS).map(([value, label]) => ({ value, label }))} />
                  <Input label="מסגרת" name="creditLimit" type="number" step="0.01" min="0" /><Input label="החזר קבוע" name="fixedRepayment" type="number" step="0.01" min="0" />
                  <Input label="יום חיוב" name="billingDay" type="number" min="1" max="31" /><Input label="ריבית שנתית %" name="annualRate" type="number" step="0.01" min="0" max="100" />
                  <Input label="עמלה חודשית" name="monthlyFee" type="number" step="0.01" min="0" />
                  <Select label="מקור" name="source" defaultValue="user" options={[{ value: "user", label: "דיווח שלי" }, { value: "statement", label: "דף חיוב" }, { value: "site", label: "אתר החברה" }, { value: "contract", label: "חוזה" }]} />
                  <Input label="אסמכתה" name="evidence" maxLength={255} /><Button type="submit">שמירת תנאים</Button>
                </form>
              </details>
              <details><summary>הוספת דף חיוב</summary>
                <form className="incoming-actions" onSubmit={(e) => saveStatement(card, e)}>
                  <Input label="תאריך סגירה" name="closingDate" type="date" required /><Input label="מועד חיוב" name="dueDate" type="date" />
                  <Input label="יתרת דף" name="statementBalance" type="number" step="0.01" /><Input label="תשלום מינימום" name="minimumDue" type="number" step="0.01" min="0" />
                  <Input label="חיוב מתוכנן בבנק" name="scheduledDebit" type="number" step="0.01" min="0" /><Input label="ריבית" name="financingCharges" type="number" step="0.01" min="0" />
                  <Input label="עמלות" name="fees" type="number" step="0.01" min="0" /><Input label="מסגרת" name="creditLimit" type="number" step="0.01" min="0" />
                  <Input label="אשראי פנוי" name="availableCredit" type="number" step="0.01" min="0" />
                  <Select label="מקור" name="source" defaultValue="statement" options={[{ value: "statement", label: "דף חיוב" }, { value: "site", label: "אתר החברה" }, { value: "user", label: "דיווח שלי" }]} />
                  <Input label="אסמכתה" name="evidence" maxLength={255} /><Button type="submit">הוספה</Button>
                </form>
              </details>
            </section>
          ))}
          <h3>תשלומי כרטיס מהבנק שלא שויכו לדף חיוב ({data.unmatchedRepayments.length})</h3>
          <p className="text-muted">שיוך מוכיח תשלום בלבד — לא שהרכישות פורטו. חיוב שלא פורט נשאר הוצאה עד שיש פירוט מאומת.</p>
          {data.unmatchedRepayments.length > 0 && <Table rowKey={(t) => t.id} rows={data.unmatchedRepayments} pageSize={10} columns={[
            { key: "d", header: "תאריך", render: (t) => formatDate(t.date) }, { key: "t", header: "תיאור בבנק", render: (t) => <span dir="auto">{t.description}</span> },
            { key: "r", header: "לא שויך", align: "left", render: (t) => formatCurrency(t.remaining) },
            { key: "x", header: "שיוך", render: (t) => {
              const opts = data.cards.flatMap((c) => c.statements.map((s) => ({ value: String(s.id), label: `${cardDigits(c.lastFour)} · ${formatDate(s.closingDate)}` })));
              const cur = alloc[t.id] ?? { statementId: "", amount: String(t.remaining) };
              return opts.length ? <span className="incoming-actions">
                <Select label={`דף חיוב לתשלום ${t.id}`} value={cur.statementId} placeholder="בחירה" options={opts} onChange={(e) => setAlloc((a) => ({ ...a, [t.id]: { ...cur, statementId: e.target.value } }))} />
                <Input label="סכום" type="number" step="0.01" min="0" value={cur.amount} onChange={(e) => setAlloc((a) => ({ ...a, [t.id]: { ...cur, amount: e.target.value } }))} />
                <Button size="sm" disabled={!cur.statementId || !(Number(cur.amount) > 0)} onClick={() => act("שיוך תשלום לדף חיוב", `לשייך ${areAmountsMasked() ? MASKED_AMOUNT : cur.amount} מהתשלום מ־${t.date} לדף החיוב? אפשר לבטל.`, "allocate", { statementId: Number(cur.statementId), bankTransactionId: t.id, amount: Number(cur.amount) }, () => setAlloc((a) => { const n = { ...a };delete n[t.id];return n; }))}>שיוך</Button>
              </span> : <span className="text-muted">אין דפי חיוב</span>;
            } },
          ]} />}
        </>)}
      </AsyncSection>
    </Card>
  );
}
