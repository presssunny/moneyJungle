import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Overlay } from "../components/Overlay";
import { Button, Money, ProgressBar, Tag } from "../components/ui";
import { CategoryStatus, EvidenceTag } from "../components/BudgetBits";
import { Notice } from "../components/feedback";
import { useData } from "../data";
import { BUDGET_GROUPS } from "../data/base";
import { daysInMonth, monthKey, pad2, parseAmount } from "../lib/format";
import { useApp } from "../state/AppState";
import { useAct } from "../state/actions";
import { useDialogs, type DialogMap } from "../state/dialogs";
import * as mock from "../state/mockServer";

export function CategoryDrawer({ category }: DialogMap["categoryDrawer"]) {
  const { close, open } = useDialogs();
  const act = useAct();
  const { readOnly, month } = useApp();
  const mk = monthKey(month);
  const parsed = (raw: string): number | null => parseAmount(raw, { allowZero: true });
  const navigate = useNavigate();
  const [target, setTarget] = useState(category.target !== null ? String(category.target) : "");
  const [error, setError] = useState("");
  const dirty = target !== (category.target !== null ? String(category.target) : "");
  const hasPct = category.pct !== null && category.target !== 0;
  return (
    <Overlay title={category.name} variant="drawer" dirty={dirty} onClose={close} footer={
      <>
      <Button icon="info" onClick={() => open("inside", { metric: "category", categoryId: category.id, title: category.name })}>מה בתוך הסכום</Button>
      <Button variant="primary" icon="transactions" data-autofocus="" onClick={() => { close(); navigate(`/transactions?tab=expenses&category=${category.id}`, { state: { from: { label: "תקציב", path: "/budgets?tab=month" } } }); }}>לתנועות בקטגוריה</Button>
      </>
    }>
      <div className="pj-drawer-evidence" data-testid="drawer-evidence" data-verified={category.evidence?.verified === true ? "true" : "false"}>
        <span className="pj-kpi-label"><span className="pj-cat-icon" aria-hidden="true">{category.icon}</span>סיווג: {BUDGET_GROUPS.find((g) => g.id === category.group)?.title}</span>
        <EvidenceTag id={`drawer-${category.id}`} evidence={category.evidence} />
        <p className="pj-sub">{category.evidence ? `מקור הראיה: ${category.evidence.source}.` : `אין הוראת קבע, חוזה, לוח סילוקין או אישור שלך, ולכן הקטגוריה מופיעה כ״לא מסווגת״. חוסר סיווג אינו הוכחה להוצאה משתנה.`}</p>
      </div>
      <div className="pj-detail-grid">
        <div><span className="pj-kpi-label">יעד</span><Money v={category.target} size="kpi" /></div>
        <div><span className="pj-kpi-label">הוצאה בפועל</span><Money v={category.spent} size="kpi" exact={category.spentCents !== null && category.spentCents % 100 !== 0} /></div>
        <div><span className="pj-kpi-label">נשאר</span><Money v={category.remaining} size="kpi" exact={category.remaining !== null && !Number.isInteger(category.remaining)} /></div>
        <div><span className="pj-kpi-label">מצב</span><CategoryStatus c={category} size="md" /></div>
      </div>
      {hasPct && <ProgressBar pct={category.pct} tone={category.excessCents > 0 ? "alert" : "primary"} label={`ניצול היעד ${category.name}`} />}
      {hasPct && <p className="pj-sub">ניצול היעד: <bdi className="pj-num">{category.pctLabel}%</bdi></p>}
      {category.status === "zero" && <p className="pj-sub">יעד אפס מפורש: לא מוצג אחוז, וכל הוצאה נחשבת חריגה.</p>}
      {category.spent === null && (
        <Notice tone="missing" title="ההוצאה בקטגוריה עוד לא ידועה" action={<Button size="sm" onClick={() => open("gapSheet", { what: category.name })}>מה חסר?</Button>}>אין דוחות לחודש הזה, ולכן לא מוצג סכום.</Notice>
      )}
      <p className="pj-sub">מקור היעד: <Tag tone="primary">{category.provenance}</Tag> חודש {pad2(month.m)}.{month.y}</p>
      {!readOnly && (
        <div className="pj-inline-edit">
          <label className="pj-field"><span>עריכת יעד חודשי (₪0 מותר)</span><input type="text" inputMode="decimal" dir="ltr" value={target} aria-invalid={error ? true : undefined} onChange={(e) => { setTarget(e.target.value); setError(""); }} />{error && <small className="pj-field-error" role="alert">{error}</small>}</label>
          <Button variant="primary" disabled={!dirty} reason={!dirty ? "לא שונה דבר" : undefined} onClick={() => { const n = parsed(target); if (n === null) { setError("יעד לא תקין: מספר שאינו שלילי"); return; } if (act(mock.upsertBudget(mk, category.id, n), "היעד נשמר. מקור היעד סומן כ\"ידני\".")) close(); }}>שמירה</Button>
          {category.target !== null && <Button variant="danger" icon="trash" onClick={() => open("confirm", { title: "מחיקת יעד", message: `היעד של "${category.name}" יימחק.`, impact: "ההוצאות בקטגוריה לא נמחקות. אפשר לבטל מיד אחרי המחיקה.", confirmLabel: "מחיקת יעד", run: () => mock.deleteBudget(mk, category.id), done: "היעד נמחק." })}>מחיקת יעד</Button>}
        </div>
      )}
    </Overlay>
  );
}

export function DayDrawer({ day }: DialogMap["dayDrawer"]) {
  const { close, open } = useDialogs();
  const { month, readOnly } = useApp();
  const data = useData();
  const info = data.days.find((d) => d.day === day);
  return (
    <Overlay title={`${pad2(day)}.${pad2(month.m)}.${month.y}`} variant="drawer" onClose={close} footer={!readOnly ? <Button icon="plus" onClick={() => open("reminder", {})}>הוספת תזכורת ליום</Button> : undefined}>
      {!info ? <p className="pj-sub">אין תשלומים או חיובים צפויים ביום הזה.</p> : (
        <>
          <div className="pj-detail-grid"><div><span className="pj-kpi-label">סך היום (לפי השרת)</span><Money v={info.total} size="kpi" /></div></div>
          <ul className="pj-plainlist">{info.items.map((it) => <li key={it.name}><span>{it.name}</span><Money v={it.amount} /></li>)}</ul>
        </>
      )}
      <p className="pj-sub">ימים בחודש: <bdi className="pj-num">{daysInMonth(month)}</bdi></p>
    </Overlay>
  );
}

export function LoanSchedule({ loanId }: DialogMap["loanSchedule"]) {
  const { close } = useDialogs();
  const loan = mock.useMock().loans.find((l) => l.id === loanId);
  return (
    <Overlay title={`לוח סילוקין: ${loan?.name ?? ""}`} variant="drawer" onClose={close} footer={<Button onClick={close}>סגירה</Button>}>
      <p className="pj-sub">קרן וריבית מוצגות בנפרד. ריבית היא הוצאה מימונית, לא הוצאה שוטפת.</p>
      <div className="pj-tablewrap"><table className="pj-table pj-table-compact">
        <thead><tr><th>#</th><th>מועד</th><th className="pj-numcol">קרן</th><th className="pj-numcol">ריבית</th></tr></thead>
        <tbody>{loan?.schedule.map((r) => <tr key={r.n}><td><bdi className="pj-num">{r.n}</bdi></td><td><bdi className="pj-num">{r.date}</bdi></td><td className="pj-numcol"><Money v={r.principal} /></td><td className="pj-numcol"><Money v={r.interest} /></td></tr>)}</tbody>
      </table></div>
    </Overlay>
  );
}

const METRICS: Record<string, { title: string; text: string }> = {
  left: { title: "מה זה \"נשאר\"?", text: "ההכנסות פחות ההוצאות של החודש שנבחר, כולל אשראי מאושר. הנתון מחושב בשרת. אם חסר מקור, הוא מסומן כחלקי או כלא ידוע." },
  income: { title: "מה נספר כהכנסה?", text: "רק תנועות זכות בדף החשבון. התיאור לא קובע אם תנועה היא הכנסה." },
  spent: { title: "מה נספר כהוצאה?", text: "תנועות חובה, ואשראי מאושר לפי תאריך הקנייה. אשראי מתגלגל לא נספר." },
};
export function MetricExplanation({ metric }: DialogMap["metric"]) {
  const { close } = useDialogs();
  const m = METRICS[metric] ?? METRICS.left;
  return (
    <Overlay title={m.title} variant="drawer" onClose={close} footer={<Button onClick={close} data-autofocus="">הבנתי</Button>}>
      <p>{m.text}</p>
    </Overlay>
  );
}

export function GapSheet({ what }: DialogMap["gapSheet"]) {
  const { close } = useDialogs();
  const navigate = useNavigate();
  return (
    <Overlay title="מה חסר?" variant="sheet" onClose={close} footer={<Button variant="primary" icon="upload" data-autofocus="" onClick={() => { close(); navigate("/imports"); }}>העלאת דוחות</Button>}>
      <Notice tone="missing" title={`אין עדיין נתונים עבור ${what}`}>כדי להציג סכום צריך דוח כרטיס או דף חשבון שמכסים את החודש. עד אז הערך נשאר "לא ידוע" ולא מוצג כאפס.</Notice>
    </Overlay>
  );
}

export function AlertDetail({ id }: DialogMap["alertDetail"]) {
  const { close } = useDialogs();
  const act = useAct();
  const { readOnly } = useApp();
  const data = useData();
  const a = data.alerts.find((x) => x.id === id);
  return (
    <Overlay title={a?.title ?? "התראה"} variant="drawer" onClose={close} footer={!readOnly && a ? (
      <>
        {!a.read && <Button onClick={() => act(mock.markAlertsRead([id]), "ההתראה סומנה כנקראה.")}>סימון כנקראה</Button>}
        <Button variant="danger" onClick={() => { close(); act(mock.dismissAlert(id), "ההתראה נסגרה."); }}>סגירת ההתראה</Button>
      </>
    ) : undefined}>
      <p>{a?.text}</p>
      <p className="pj-sub">{a?.when}</p>
    </Overlay>
  );
}
