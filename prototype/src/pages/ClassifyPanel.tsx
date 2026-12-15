import { useState } from "react";
import { Collapsible, Notice } from "../components/feedback";
import { Button, Card, CertaintyChip, Money, Tag } from "../components/ui";
import { useData } from "../data";
import { useApp } from "../state/AppState";
import { useAct } from "../state/actions";
import { useDialogs } from "../state/dialogs";
import * as mock from "../state/mockServer";

/**
 * Review of bank rows that wait for a classification (outgoing / incoming), with cash allocation for outgoing.
 * Labels only: these rows are separate from the counted month totals in the prototype.
 */
export function ClassifyPanel({ dir }: { dir: "out" | "in" }) {
  const d = useData();
  const ms = mock.useMock();
  const { readOnly } = useApp();
  const { open } = useDialogs();
  const act = useAct();
  const [picked, setPicked] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [cashPick, setCashPick] = useState<number[]>([]);
  const classes = dir === "out" ? mock.OUT_CLASSES : mock.IN_CLASSES;
  const label = (v: string): string => classes.find((c) => c.value === v)?.label ?? v;
  if (!d.summary.hasData) return null;
  const rows = ms.bankRows.filter((r) => r.dir === dir);
  const pendingCount = rows.filter((r) => r.bucket === "pending").length;
  const toggle = (id: string): void => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const selectedRows = rows.filter((r) => picked.includes(r.id));
  const manualCash = d.txns.filter((t) => t.source === "manual" && t.direction === "expense");
  const free = manualCash.filter((t) => !ms.cashTies.some((x) => x.txnId === t.id));
  const withdrawals = rows.filter((r) => r.bucket === "cash_withdrawal");

  function apply(): void {
    open("confirm", {
      title: "אישור סיווג", message: `${selectedRows.length} שורות בסך ${selectedRows.reduce((s, r) => s + r.amount, 0).toLocaleString("en-US")} ₪ יסווגו כ"${label(target)}".`,
      impact: "התנועות בבנק, התאריכים והיתרות לא משתנים. אפשר לבטל מיד.", confirmLabel: "לסווג", tone: "primary",
      run: () => { const r = mock.classifyBankRows(picked, target); if (r.ok) setPicked([]); return r; }, done: "השורות סווגו.",
    });
  }
  function revert(): void {
    open("confirm", {
      title: "ביטול סיווג ידני", message: "הסיווג הידני של השורות שנבחרו יבוטל והן יחזרו ל\"ממתין לסיווג\".", confirmLabel: "לבטל סיווג", tone: "primary",
      run: () => mock.revertBankRows(picked), done: "הסיווג הידני בוטל.",
    });
  }

  return (
    <Collapsible title={dir === "out" ? "כל הכסף שיצא מהבנק: סיווג" : "כל הכסף שנכנס לבנק: סיווג"} count={pendingCount > 0 ? `${pendingCount} ממתינות` : undefined}>
      <Notice tone="info" title="סיווג בלבד">הסיווג כאן שומר תווית על שורות הבנק. הוא לא משנה את סכומי החודש במסכים האחרים באב־טיפוס.</Notice>
      <div className="pj-tablewrap">
        <table className="pj-table pj-table-compact">
          <caption className="pj-sr">{dir === "out" ? "שורות בנק יוצאות" : "שורות בנק נכנסות"}</caption>
          <thead><tr>{!readOnly && <th className="pj-selcol"><span className="pj-sr">בחירה</span></th>}<th>תאריך</th><th>תיאור</th><th className="pj-numcol">סכום</th><th>סיווג</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={picked.includes(r.id) ? "pj-row-on" : ""}>
                {!readOnly && <td className="pj-selcol"><label className="pj-check"><input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} aria-label={`בחירת ${r.desc} ${r.date}`} /></label></td>}
                <td><bdi className="pj-num">{r.date}</bdi></td>
                <td dir="auto">{r.desc}</td>
                <td className="pj-numcol"><Money v={r.amount} dir={dir === "out" ? "expense" : "income"} exact /></td>
                <td>{r.bucket === "pending" ? <CertaintyChip kind="partial" label="ממתין לסיווג" size="sm" inert /> : <Tag tone={r.manual ? "primary" : "neutral"}>{label(r.bucket)}{r.manual ? " · ידני" : ""}</Tag>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="pj-row-gap">
          <label className="pj-field pj-field-inline"><span>לסווג את הנבחרות כ־</span>
            <select value={target} onChange={(e) => setTarget(e.target.value)}><option value="">בחירת סיווג</option>{classes.filter((c) => c.value !== "pending").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
          </label>
          <Button variant="primary" disabled={!target || picked.length === 0} reason={picked.length === 0 ? "יש לבחור שורות" : !target ? "יש לבחור סיווג" : undefined} onClick={apply}>סיווג {picked.length || ""} נבחרות</Button>
          <Button variant="outline" disabled={!selectedRows.some((r) => r.manual)} reason={!selectedRows.some((r) => r.manual) ? "אין סיווג ידני בשורות שנבחרו" : undefined} onClick={revert}>ביטול סיווג ידני</Button>
        </div>
      )}
      {dir === "out" && withdrawals.length > 0 && (
        <Card title="שיוך הוצאות מזומן למשיכה">
          <p className="pj-sub">הוצאה במזומן שנרשמה ידנית אפשר לשייך למשיכה, כדי שהמשיכה לא תיספר שוב במלואה.</p>
          {withdrawals.map((w) => {
            const tied = ms.cashTies.filter((t) => t.withdrawalId === w.id);
            return (
              <div key={w.id} className="pj-stack">
                <strong>משיכה {w.date}: <Money v={w.amount} exact /></strong>
                {free.length === 0 ? <p className="pj-sub">אין הוצאות מזומן פנויות לשיוך.</p> : free.map((t) => <label key={t.id} className="pj-check"><input type="checkbox" checked={cashPick.includes(t.id)} onChange={() => setCashPick(cashPick.includes(t.id) ? cashPick.filter((x) => x !== t.id) : [...cashPick, t.id])} /><span dir="auto">{t.date} {t.desc} · <Money v={t.amount} exact /></span></label>)}
                {!readOnly && <div className="pj-row-gap">
                  <Button disabled={cashPick.length === 0} reason={cashPick.length === 0 ? "יש לבחור הוצאות" : undefined} onClick={() => { if (act(mock.tieCash(w.id, cashPick), "ההוצאות שויכו למשיכה.")) setCashPick([]); }}>שיוך למשיכה</Button>
                  {tied.length > 0 && <Button variant="outline" onClick={() => act(mock.untieCash(w.id), "השיוך בוטל.")}>ביטול שיוך ({tied.length})</Button>}
                </div>}
              </div>
            );
          })}
        </Card>
      )}
    </Collapsible>
  );
}
