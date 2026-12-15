import { useState } from "react";
import { Overlay } from "../components/Overlay";
import { Button, CertaintyChip, Money, Tag } from "../components/ui";
import { Notice } from "../components/feedback";
import { Icon } from "../components/Icon";
import { useData } from "../data";
import { rulePreview } from "../data/rules";
import { groupAmount, monthKey, parseAmount, parseAmountStrict, parseDateInput } from "../lib/format";
import { useApp } from "../state/AppState";
import { useAct } from "../state/actions";
import { useDialogs, type DialogMap } from "../state/dialogs";
import * as mock from "../state/mockServer";
import { FormDialog, type FieldDef } from "./Basic";

function useCatOptions(kind: "expense" | "income"): { value: string; label: string }[] {
  const ms = mock.useMock();
  return ms.categories.filter((c) => c.kind === kind).map((c) => ({ value: c.id, label: c.name }));
}
const amountError = (v: string, opts: { allowZero?: boolean; signed?: boolean } = {}): string => (parseAmount(v, opts) === null ? "סכום לא תקין: מספר חיובי, עד שתי ספרות אחרי הנקודה" : "");
const dateError = (v: string): string => (parseDateInput(v) === null ? "תאריך לא תקין, למשל 14.12.2026" : "");
const num = (v: string): number => Number(v.replace(/[₪,\s]/g, ""));

export function ExpenseEditor({ txn, kind }: DialogMap["expenseEditor"]) {
  const cats = useCatOptions(kind);
  const fields: FieldDef[] = [
    { id: "desc", label: "תיאור", initial: txn?.desc ?? "", required: true },
    { id: "amount", label: "סכום", kind: "number", initial: txn?.amount !== null && txn?.amount !== undefined ? String(txn.amount) : "", required: true, placeholder: "0.00" },
    { id: "date", label: kind === "income" ? "תאריך קבלה" : "תאריך קנייה", initial: txn ? `${txn.date}.${txn.mk.slice(0, 4)}` : "15.12.2026", required: true, placeholder: "DD.MM.YYYY" },
    { id: "cat", label: "קטגוריה", kind: "select", options: cats, initial: txn?.category ?? "" },
  ];
  return (
    <FormDialog title={txn ? (kind === "income" ? "עריכת הכנסה" : "עריכת הוצאה") : kind === "income" ? "הוספת הכנסה" : "הוספת הוצאה"} fields={fields} done={txn ? "התנועה עודכנה." : "התנועה נוספה."}
      validate={(v) => ({ amount: v.amount.trim() ? amountError(v.amount) : "", date: v.date.trim() ? dateError(v.date) : "" })}
      submit={(v) => (txn
        ? mock.updateTxn(txn.id, { desc: v.desc, amount: num(v.amount), date: v.date, category: v.cat || null })
        : mock.addTxn({ desc: v.desc, amount: num(v.amount), date: v.date, category: v.cat || null, direction: kind }))}
      intro={txn !== null && txn.source !== "manual" ? <Notice tone="info" icon="lock" title="עריכה מוגבלת לפי המקור">זו תנועה מיובאת ({txn.source === "credit" ? "אשראי" : "בנק"}). אפשר לשנות רק את הקטגוריה. את הסכום והתאריך מתקנים דרך הקובץ שממנו נקלטה.</Notice> : undefined} />
  );
}

export function AssignCategory({ ids }: DialogMap["assignCategory"]) {
  const ms = mock.useMock();
  const picked = ms.txns.filter((t) => ids.includes(t.id));
  const kind = picked[0]?.direction === "income" ? "income" : "expense";
  const cats = useCatOptions(kind);
  return (
    <FormDialog title="שיוך לקטגוריה" saveLabel={`שיוך של ${ids.length} תנועות`} done={`${ids.length} תנועות עודכנו.`}
      fields={[
        { id: "cat", label: "קטגוריה", kind: "select", options: cats, required: true },
        { id: "scope", label: "היקף", kind: "select", options: [{ value: "selected", label: "רק התנועות הנבחרות" }, { value: "selected_future", label: "הנבחרות ותנועות עתידיות מאותם בתי עסק (יוצר חוק)" }], initial: "selected" },
      ]}
      submit={(v) => mock.assignCategory(ids, v.cat, v.scope === "selected_future")}
      intro={<Notice tone="info" title={`התנועות הנבחרות: ${ids.length}`}>שיוך ידני גובר על חוקים ואינו נדרס בהחלה מחדש. אפשר לבטל מיד אחרי השמירה.</Notice>}>
      {(v) => {
        const changing = v.cat ? picked.filter((t) => t.category !== v.cat).length : null;
        return changing === null ? null : <p className="pj-sub" aria-live="polite">{changing} תנועות ישתנו, {picked.length - changing} כבר בקטגוריה הזו.</p>;
      }}
    </FormDialog>
  );
}

export function CategoryPicker({ txnId, current }: DialogMap["categoryPicker"]) {
  const { close } = useDialogs();
  const act = useAct();
  const ms = mock.useMock();
  const txn = ms.txns.find((t) => t.id === txnId);
  const cats = ms.categories.filter((c) => c.kind === (txn?.direction === "income" ? "income" : "expense"));
  const [sel, setSel] = useState<string | null>(current);
  return (
    <Overlay title="בחירת קטגוריה" onClose={close} footer={<><Button onClick={close}>ביטול</Button><Button variant="primary" disabled={!sel} reason="יש לבחור קטגוריה" onClick={() => { if (!sel) return; close(); act(mock.assignCategory([txnId], sel, false), "הקטגוריה עודכנה."); }}>בחירה</Button></>}>
      <div className="pj-pickgrid" role="radiogroup" aria-label="קטגוריות">
        {cats.map((c, i) => (
          <button key={c.id} type="button" role="radio" aria-checked={sel === c.id} className={`pj-pick ${sel === c.id ? "pj-pick-on" : ""}`} onClick={() => setSel(c.id)} data-autofocus={c.id === current || (!current && i === 0) ? "" : undefined}>
            <Icon name="tag" size={16} />{c.name}{sel === c.id && <Icon name="check" size={15} />}
          </button>
        ))}
      </div>
    </Overlay>
  );
}

export function ReminderForm({ name }: DialogMap["reminder"]) {
  return <FormDialog title="תזכורת חדשה" fields={[{ id: "name", label: "על מה להזכיר", initial: name ?? "", required: true }, { id: "date", label: "מועד", required: true, placeholder: "DD.MM.YYYY" }, { id: "amount", label: "סכום (לא חובה)", kind: "number" }]} done="התזכורת נוספה ליומן."
    validate={(v) => ({ date: v.date.trim() ? dateError(v.date) : "", amount: v.amount.trim() ? amountError(v.amount) : "" })}
    submit={(v) => mock.addReminder({ name: v.name, date: v.date, amount: v.amount.trim() ? num(v.amount) : null })} />;
}

export function CommitmentDecision({ item, id }: DialogMap["commitmentDecision"]) {
  const labels: Record<string, string> = { paid: "שולם", later: "נדחה", cancel: "בוטל" };
  return <FormDialog title={`החלטה: ${item}`} fields={[{ id: "d", label: "מה קרה עם התשלום?", kind: "select", required: true, options: Object.entries(labels).map(([value, label]) => ({ value, label })) }, { id: "note", label: "הערה", kind: "textarea" }]} saveLabel="שמירת ההחלטה" done="ההחלטה נשמרה. התשלום עבר להיסטוריה."
    submit={(v) => mock.decideAgenda(id, labels[v.d] ?? v.d)} />;
}

export function PlanPreview({ mk, monthLabel, rows, rev }: DialogMap["planPreview"]) {
  const { close } = useDialogs();
  const act = useAct();
  const ms = mock.useMock();
  const stale = ms.budgetRev !== rev;
  const sumOf = (pick: (r: (typeof rows)[number]) => number | null): number => rows.reduce((s, r) => s + (pick(r) ?? 0), 0);
  const unknownRow = rows.some((r) => r.after === null && r.before !== null);
  const d = useData();
  const monthBefore = d.budgetTotals.target;
  const monthAfter = monthBefore === null ? null : monthBefore - sumOf((r) => r.before) + sumOf((r) => r.after);
  return (
    <Overlay title={`תצוגה מקדימה: תוכנית ${monthLabel}`} wide onClose={close} footer={
      <>
        <Button onClick={close}>ביטול, שום דבר לא ישתנה</Button>
        <Button variant="primary" disabled={stale || rows.length === 0} reason={stale ? "הנתונים השתנו מאז התצוגה המקדימה. סגרי וחשבי תצוגה מקדימה מחדש." : rows.length === 0 ? "אין שינויים להחלה" : undefined}
          onClick={() => { const r = mock.applyPlan(mk, rows.map((x) => ({ id: x.id, target: x.after, provenance: x.provenance })), rev); if (r.ok) close(); act(r, `התוכנית הוחלה על ${rows.length} קטגוריות.`); }}>אישור והחלה</Button>
      </>
    }>
      {stale && <Notice tone="alert" title="התצוגה המקדימה לא עדכנית">היעדים השתנו מאז שחושבה. האישור חסום עד שתחושב תצוגה חדשה.</Notice>}
      <p className="pj-sub">שום דבר לא נשמר עד האישור. הסכומים מחושבים כפי שיישמרו.</p>
      <div className="pj-tablewrap"><table className="pj-table pj-table-compact"><caption className="pj-sr">שורות שישתנו בתוכנית</caption>
        <thead><tr><th>קטגוריה</th><th className="pj-numcol">לפני</th><th className="pj-numcol">אחרי</th><th>מקור</th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.id}><td>{r.name}</td><td className="pj-numcol">{r.before === null ? <Tag>אין תקציב</Tag> : <Money v={r.before} />}</td><td className="pj-numcol">{r.after === null ? <Tag>הסרת יעד</Tag> : <Money v={r.after} />}</td><td><Tag tone={r.provenance === "מהמלצה" ? "primary" : "neutral"}>{r.provenance}</Tag></td></tr>)}
        </tbody>
        <tfoot><tr><th scope="row">סך יעדים בשורות שישתנו</th><td className="pj-numcol" data-testid="preview-before"><Money v={sumOf((r) => r.before)} /></td><td className="pj-numcol" data-testid="preview-after"><Money v={sumOf((r) => r.after)} /></td><td /></tr></tfoot>
      </table></div>
      <p data-testid="preview-month-total">סך היעדים בחודש: לפני <Money v={monthBefore} />, אחרי <Money v={monthAfter} />.</p>
      {unknownRow && <p className="pj-sub">שורה שמוסרת מהתקציב אינה נספרת בסך היעדים.</p>}
    </Overlay>
  );
}

export function ImportDecision({ row }: DialogMap["importDecision"]) {
  return <FormDialog title={`החלטה על שורה: ${row}`} fields={[{ id: "d", label: "מה לעשות עם השורה?", kind: "select", required: true, options: [{ value: "add", label: "להוסיף כתנועה חדשה" }, { value: "dup", label: "זו כפילות, לדלג" }, { value: "merge", label: "לאחד עם תנועה קיימת" }] }]} saveLabel="שמירת ההחלטה" done="ההחלטה נשמרה. שום דבר לא נוסף עד האישור הסופי."
    submit={(v) => mock.decideImportRow(row, v.d)} />;
}

export function EarlyRepayment({ loan, loanId }: DialogMap["earlyRepayment"]) {
  const { open } = useDialogs();
  return <FormDialog title={`פירעון מוקדם: ${loan}`} fields={[{ id: "date", label: "תאריך הפירעון", required: true, placeholder: "DD.MM.YYYY" }, { id: "amt", label: "סכום הפירעון שהבנק הציע", kind: "number", required: true, hint: "הסכום מגיע מהצעת הבנק. אנחנו לא מחשבים אותו." }]} saveLabel="שמירת הצעה" done="ההצעה נשמרה להשוואה מול התשלום בפועל."
    validate={(v) => ({ date: v.date.trim() ? dateError(v.date) : "", amt: v.amt.trim() ? amountError(v.amt) : "" })}
    submit={(v) => mock.saveLoanOffer(loanId, v.date, num(v.amt))} onSaved={() => open("quote", { loanId })} />;
}

/** Shows the bank's offer next to the recorded balance; the only arithmetic is one subtraction. */
export function QuoteDialog({ loanId }: DialogMap["quote"]) {
  const { close } = useDialogs();
  const ms = mock.useMock();
  const loan = ms.loans.find((l) => l.id === loanId);
  const offer = ms.loanOffers.find((o) => o.loanId === loanId);
  return (
    <Overlay title={`הצעת הבנק: ${loan?.name ?? ""}`} onClose={close} footer={<Button variant="primary" data-autofocus="" onClick={close}>סגירה</Button>}>
      {!offer ? <p className="pj-sub">לא נשמרה הצעה להלוואה הזו.</p> : (
        <>
          <div className="pj-detail-grid">
            <div><span className="pj-kpi-label">סכום הפירעון שהבנק הציע</span><Money v={offer.amount} size="kpi" exact /></div>
            <div><span className="pj-kpi-label">תאריך הפירעון</span><bdi className="pj-num">{offer.date}</bdi></div>
            <div><span className="pj-kpi-label">יתרה רשומה</span><Money v={loan?.remaining ?? null} size="kpi" /></div>
            <div><span className="pj-kpi-label">הפרש מול היתרה</span><Money v={loan?.remaining === null || loan === undefined ? null : Math.round((offer.amount - loan.remaining) * 100) / 100} size="kpi" signed tone="auto" /></div>
          </div>
          <p className="pj-sub"><CertaintyChip kind="estimated" size="sm" /> ההצעה היא נתון מהבנק. ההשוואה לתשלום בפועל תיעשה כשהחיוב ייקלט.</p>
        </>
      )}
    </Overlay>
  );
}

export function CloseLoan({ loan, loanId }: DialogMap["closeLoan"]) {
  const { open } = useDialogs();
  return <FormDialog title={`סגירת הלוואה: ${loan}`} fields={[{ id: "date", label: "תאריך הסגירה", required: true, placeholder: "DD.MM.YYYY", initial: "15.12.2026" }]} saveLabel="סגירת ההלוואה" done="ההלוואה סומנה כסגורה."
    validate={(v) => ({ date: v.date.trim() ? dateError(v.date) : "" })} submit={(v) => mock.closeLoan(loanId, v.date)} onSaved={() => open("loanCelebration", { loan })}
    intro={<Notice tone="partial" title="הפעולה משנה את מצב ההלוואה">אחרי הסגירה ההלוואה עוברת ל"סגורות" ולא נכללת בחובות. אפשר לבטל מיד.</Notice>} />;
}

export function LoanCelebration({ loan }: DialogMap["loanCelebration"]) {
  const { close } = useDialogs();
  return (
    <Overlay title="ההלוואה נסגרה" onClose={close} footer={<Button variant="primary" data-autofocus="" onClick={close}>תודה</Button>}>
      <div className="pj-celebrate" role="status">
        <span className="pj-celebrate-mark" aria-hidden="true"><Icon name="star" size={40} /></span>
        <strong>כל הכבוד! {loan} נסגרה.</strong>
        <p className="pj-sub">החוב הזה כבר לא נספר ביתרות. החגיגה סטטית כשההגדרה "הפחתת תנועה" פעילה.</p>
      </div>
    </Overlay>
  );
}

export function ConnectDialog({ provider }: DialogMap["connect"]) {
  const { close } = useDialogs();
  return (
    <Overlay title={`חיבור: ${provider}`} onClose={close} footer={<Button onClick={close}>סגירה</Button>}>
      <Notice tone="info" icon="shield" title="החיבור נפתח בחלון הרשמי של הספק">אצלנו לא מקלידים פרטי כניסה. את שלב הכניסה, האימות והאישור את עושה בחלון של הספק עצמו.</Notice>
      <ol className="pj-steps-list">
        <li>נפתח חלון רשמי של הספק</li>
        <li>את מתחברת ומאשרת בו בעצמך</li>
        <li>רק אחרי שנכנסת, התנועות נקראות לאישור ייבוא</li>
      </ol>
      <Button variant="primary" icon="link" disabled reason="באב־טיפוס החלון הרשמי לא נפתח, ולכן שום דבר לא משתנה." data-autofocus="">פתיחת החלון הרשמי (הדגמה)</Button>
      <p className="pj-sub">הסנכרון רץ רק בלחיצה שלך. אם נתקלים בהתחברות מחדש או באימות נוסף, הוא נעצר ואין ניסיון חוזר אוטומטי.</p>
    </Overlay>
  );
}

const SAMPLE_ROWS: { d: string; t: string; a: number }[] = [{ d: "02.12", t: "סופר הפינה", a: 312.4 }, { d: "03.12", t: "תחנת דלק צפון", a: 285 }, { d: "05.12", t: "קפה רחוב 7", a: 46.5 }, { d: "08.12", t: "מרפאת השרון", a: 180 }];
export function DocumentPreview({ name, docId }: DialogMap["documentPreview"]) {
  const { close } = useDialogs();
  const ms = mock.useMock();
  const doc = ms.docs.find((d) => d.id === docId);
  const pending = doc?.landed === "ממתין לאישור";
  return (
    <Overlay title={name} wide onClose={close} footer={<Button onClick={close} data-autofocus="">סגירה</Button>}>
      {doc && (
        <div className="pj-detail-grid">
          <div><span className="pj-kpi-label">סוג</span><span>{doc.kind}</span></div>
          <div><span className="pj-kpi-label">הועלה</span><bdi className="pj-num">{doc.added}</bdi></div>
          <div><span className="pj-kpi-label">שורות שנקלטו</span><bdi className="pj-num">{doc.rows}</bdi></div>
          <div><span className="pj-kpi-label">איפה נרשם</span><span>{doc.landed}</span></div>
        </div>
      )}
      <p className="pj-sub"><CertaintyChip kind={pending ? "partial" : "verified"} label={pending ? "ממתין לאישור" : "נקלט"} size="sm" /> {pending ? "עד האישור השורות לא נספרות בסכומים." : "המסמך נקלט ונספר לפי תאריך הקנייה."}</p>
      <div className="pj-tablewrap"><table className="pj-table pj-table-compact"><caption>דוגמת שורות (סינתטית, לא מהקובץ)</caption>
        <thead><tr><th>תאריך</th><th>תיאור</th><th className="pj-numcol">סכום</th></tr></thead>
        <tbody>{SAMPLE_ROWS.map((r) => <tr key={r.t}><td><bdi className="pj-num">{r.d}</bdi></td><td>{r.t}</td><td className="pj-numcol"><Money v={r.a} exact /></td></tr>)}</tbody></table></div>
    </Overlay>
  );
}

const strictOpts = { allowZero: false, signed: false } as const;
const strictError = (v: string, opts: { allowZero?: boolean; signed?: boolean } = strictOpts): string => { const r = parseAmountStrict(v, opts); return r.ok ? "" : r.reason; };
const strictParse = (opts: { allowZero?: boolean; signed?: boolean } = strictOpts) => (raw: string): number | null => { const r = parseAmountStrict(raw, opts); return r.ok ? r.value : null; };

export function GoalForm({ goalId }: DialogMap["goalForm"]) {
  const ms = mock.useMock();
  const g = ms.goals.find((x) => x.id === goalId);
  const fields: FieldDef[] = [
    { id: "n", label: "שם היעד", required: true, initial: g?.name ?? "" },
    { id: "t", label: "סכום יעד", kind: "number", required: true, initial: g ? groupAmount(g.target) : "", preview: { parse: strictParse(), baseline: g ? { value: g.target, phrase: "מהיעד הנוכחי" } : undefined } },
    ...(g ? [] : [{ id: "s", label: "נחסך עד היום", kind: "number" as const, initial: "0", preview: { parse: strictParse({ allowZero: true }) } }]),
  ];
  return <FormDialog title={g ? "עריכת יעד" : "יעד חדש"} fields={fields} done={g ? "היעד עודכן." : "היעד נוסף."}
    validate={(v) => ({ t: v.t.trim() ? strictError(v.t) : "", s: v.s?.trim() ? strictError(v.s, { allowZero: true }) : "" })}
    submit={(v) => (g ? mock.updateGoal(g.id, { name: v.n, target: num(v.t) }) : mock.addGoal({ name: v.n, target: num(v.t), saved: v.s?.trim() ? num(v.s) : 0 }))} />;
}
export function DepositForm({ goalId }: DialogMap["depositForm"]) {
  const ms = mock.useMock();
  const g = ms.goals.find((x) => x.id === goalId);
  const saved = g ? mock.goalSaved(g) : 0;
  return <FormDialog title={`הפקדה: ${g?.name ?? ""}`} fields={[{ id: "a", label: "סכום (₪, שלילי למשיכה)", kind: "number", required: true, preview: { parse: strictParse({ signed: true }), baseline: saved > 0 ? { value: saved, phrase: "מהסכום שנחסך ביעד" } : undefined } }]} saveLabel="הפקדה" done="ההפקדה נרשמה."
    validate={(v) => ({ a: v.a.trim() ? strictError(v.a, { signed: true }) : "" })} submit={(v) => mock.depositToGoal(goalId, num(v.a))} />;
}
export function AssetForm({ id }: DialogMap["assetForm"]) {
  const ms = mock.useMock();
  const a = ms.assets.find((x) => x.id === id);
  return <FormDialog title={a ? "עריכת נכס" : "נכס חדש"} fields={[{ id: "n", label: "שם הנכס", required: true, initial: a?.name ?? "" }, { id: "v", label: "שווי (ריק = לא ידוע)", kind: "number", initial: a?.value != null ? String(a.value) : "" }, { id: "note", label: "הערה", initial: a?.note ?? "" }]} done={a ? "הנכס עודכן." : "הנכס נוסף."}
    validate={(v) => ({ v: v.v.trim() ? amountError(v.v, { allowZero: true }) : "" })} submit={(v) => mock.saveAsset(id, { name: v.n, value: v.v.trim() ? num(v.v) : null, note: v.note })} />;
}
export function RecurringForm({ id }: DialogMap["recurringForm"]) {
  const ms = mock.useMock();
  const r = ms.recurring.find((x) => x.id === id);
  return <FormDialog title={r ? "עריכת תשלום קבוע" : "תשלום קבוע חדש"} fields={[{ id: "n", label: "שם", required: true, initial: r?.name ?? "" }, { id: "a", label: "סכום", kind: "number", required: true, initial: r ? String(r.amount) : "" }, { id: "d", label: "יום בחודש", kind: "number", required: true, initial: r ? String(r.day) : "" }]} done="התשלום הקבוע נשמר."
    validate={(v) => ({ a: v.a.trim() ? amountError(v.a) : "", d: v.d.trim() && !/^\d{1,2}$/.test(v.d.trim()) ? "יום בין 1 ל־31" : "" })} submit={(v) => mock.saveRecurring(id, { name: v.n, amount: num(v.a), day: Number(v.d) })} />;
}

const MATCH_OPTIONS = [{ value: "contains", label: "מכיל את המילה" }, { value: "exact", label: "שם בית עסק זהה" }];
export function RuleForm() {
  const ms = mock.useMock();
  const cats = useCatOptions("expense");
  return (
    <FormDialog title="חוק סיווג חדש" fields={[{ id: "m", label: "סוג התאמה", kind: "select", options: MATCH_OPTIONS, initial: "contains", required: true }, { id: "p", label: "מילת מפתח או שם בית עסק", required: true, hint: "לפחות 2 תווים. שיוך ידני לא נדרס בידי חוק." }, { id: "c", label: "שייך לקטגוריה", kind: "select", options: cats, required: true }]} done="החוק נוסף. תנועות קיימות משתנות רק בהחלה מחדש."
      validate={(v) => ({ p: v.p.trim() && v.p.trim().length < 2 ? "לפחות 2 תווים" : "" })} submit={(v) => mock.addRule({ match: v.m === "exact" ? "exact" : "contains", pattern: v.p, categoryId: v.c })}>
      {(v) => {
        if (v.p.trim().length < 2 || !v.c) return <p className="pj-sub">אחרי מילוי הפרטים תוצג תצוגה מקדימה של מה שהחוק יתפוס.</p>;
        const p = rulePreview(ms, { id: "draft", match: v.m === "exact" ? "exact" : "contains", pattern: v.p.trim(), categoryId: v.c, own: true, seq: 9999 });
        return (
          <div className="pj-preview" aria-live="polite" data-testid="rule-preview">
            <strong>תצוגה מקדימה</strong>
            <p><bdi className="pj-num">{p.matching}</bdi> תנועות קיימות תואמות את החוק. <bdi className="pj-num">{p.willChange}</bdi> מהן ישתנו בהחלה מחדש, ו־<bdi className="pj-num">{p.manualKept}</bdi> עם שיוך ידני יישארו כמות שהן.</p>
            {p.conflicts.map((c) => <p key={c.merchant} className="pj-sub"><Icon name="alert" size={14} /> התנגשות: "{c.merchant}" מתאים ליותר מחוק אחד. יגבר: "{c.winner.pattern}" ({ms.categories.find((x) => x.id === c.winner.categoryId)?.name}).</p>)}
          </div>
        );
      }}
    </FormDialog>
  );
}
export function CategoryForm() {
  return <FormDialog title="קטגוריה חדשה" fields={[{ id: "n", label: "שם הקטגוריה", required: true }, { id: "k", label: "סוג", kind: "select", required: true, options: [{ value: "expense", label: "הוצאה" }, { value: "income", label: "הכנסה" }], initial: "expense" }]} done="הקטגוריה נוספה."
    submit={(v) => mock.addCategory({ name: v.n, kind: v.k === "income" ? "income" : "expense" })} />;
}
export function PaymentMethodForm({ id }: DialogMap["paymentMethodForm"]) {
  const ms = mock.useMock();
  const m = ms.methods.find((x) => x.id === id);
  return <FormDialog title={m ? "עריכת אמצעי תשלום" : "אמצעי תשלום חדש"} fields={[{ id: "n", label: "שם", required: true, initial: m?.name ?? "" }, { id: "t", label: "סוג", kind: "select", required: true, options: [{ value: "cash", label: "מזומן" }, { value: "card", label: "כרטיס" }, { value: "bank", label: "העברה בנקאית" }], initial: m?.type ?? "" }]} done="אמצעי התשלום נשמר."
    submit={(v) => mock.saveMethod(id, { name: v.n, type: v.t === "cash" || v.t === "card" || v.t === "bank" ? v.t : "" })} />;
}
export function BudgetForm({ category }: { category: { id: string; name: string; target: number | null } | null }) {
  const { month } = useApp();
  const cats = useCatOptions("expense");
  const mk = monthKey(month);
  return <FormDialog title={category ? `עריכת יעד: ${category.name}` : "יעד תקציב חדש"} fields={[{ id: "c", label: "קטגוריה", kind: "select", options: cats, required: true, initial: category?.id ?? "" }, { id: "t", label: "יעד חודשי (₪0 מותר)", kind: "number", required: true, initial: category?.target !== null && category?.target !== undefined ? String(category.target) : "" }]} done={'היעד נשמר. מקור היעד סומן כ"ידני".'}
    validate={(v) => ({ t: v.t.trim() ? amountError(v.t, { allowZero: true }) : "" })} submit={(v) => mock.upsertBudget(mk, v.c, num(v.t))} />;
}
export function CustomerForm({ id }: DialogMap["customerForm"]) {
  const ms = mock.useMock();
  const c = ms.customers.find((x) => x.id === id);
  return <FormDialog title={c ? "עריכת לקוח" : "לקוח חדש"} fields={[{ id: "n", label: "שם", required: true, initial: c?.name ?? "" }, { id: "e", label: "אימייל", required: true, initial: c?.email ?? "" }, { id: "r", label: "תפקיד", kind: "select" as const, required: true, options: [{ value: "ADMIN", label: "מנהל/ת" }, { value: "USER", label: "משתמש/ת" }, { value: "VIEWER", label: "צפייה בלבד" }], initial: c?.role ?? "USER" }]} done="הלקוח נשמר."
    submit={(v) => mock.saveCustomer(id, { name: v.n, email: v.e, role: v.r === "ADMIN" || v.r === "VIEWER" ? v.r : "USER" })} />;
}

/** The existing card form, kept as is and only restyled: issuer, last 4 digits, billing day, account. */
export function CardForm({ cardId }: DialogMap["cardForm"]) {
  const ms = mock.useMock();
  const c = ms.cards.find((x) => x.id === cardId);
  return <FormDialog title={c ? `עריכת כרטיס: ${c.issuer} ${c.last4}` : "הוספת כרטיס אשראי"} fields={[
    { id: "issuer", label: "חברת האשראי", kind: "select", required: true, options: [{ value: "visa", label: "ויזה" }, { value: "mc", label: "מאסטרקארד" }, { value: "ax", label: "אמריקן אקספרס" }], initial: c ? (c.issuer === "ויזה" ? "visa" : c.issuer === "מאסטרקארד" ? "mc" : "ax") : "" },
    { id: "last4", label: "4 ספרות אחרונות", kind: "number", required: true, initial: c?.last4 ?? "", placeholder: "0000" },
    { id: "day", label: "יום חיוב בחודש", kind: "number", initial: c?.chargeDate ? c.chargeDate.slice(0, 2) : "", hint: "אם לא ידוע, השדה נשאר ריק ובמקומו יוצג \"לא ידוע\"." },
    { id: "acct", label: "חשבון לחיוב", kind: "select", options: [{ value: "b1", label: "עו״ש ראשי 5530" }, { value: "b2", label: "עו״ש משני 0914" }], initial: "b1" },
  ]} done={c ? "הכרטיס עודכן." : "הכרטיס נוסף."}
    validate={(v) => ({ last4: v.last4.trim() && !/^\d{4}$/.test(v.last4.trim()) ? "יש להזין בדיוק 4 ספרות" : "", day: v.day.trim() && !/^\d{1,2}$/.test(v.day.trim()) ? "יום בין 1 ל־31" : "" })}
    submit={(v) => mock.saveCard(cardId, { issuer: v.issuer, last4: v.last4.trim(), day: v.day })} />;
}
