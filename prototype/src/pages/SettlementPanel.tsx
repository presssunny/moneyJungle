import { Notice } from "../components/feedback";
import { Button, Card, CertaintyChip, Money, Tag } from "../components/ui";
import { useData } from "../data";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import * as mock from "../state/mockServer";

/**
 * Structure of the product's CardSettlementPanel. The product feature flag is OFF, so decisions are disabled by default and
 * the synthetic explanation mode must be switched on explicitly; nothing here changes any month total.
 */
export function SettlementPanel() {
  const d = useData();
  const ms = mock.useMock();
  const { readOnly } = useApp();
  const { open } = useDialogs();
  const sandbox = ms.marks["settle-sandbox"] === "on";
  if (!d.summary.hasData) return null;
  const cands = mock.settleCandidates(ms, d.mk);
  const STATUS: Record<string, string> = { approved: "מאושרת (הדגמה)", rejected: "נדחתה", revoked: "בוטלה" };
  return (
    <Card title="התאמת חיובי כרטיס בבנק לפירוט הכרטיס" actions={<CertaintyChip kind="unknown" label="הפיצ׳ר כבוי" size="sm" />}>
      <p className="pj-sub">חיוב כרטיס בבנק שנספר כהוצאה אחת יכול להיות אותו כסף שמפורט בסבב החיוב של הכרטיס. רק את מאשרת התאמה, ואז החיוב לא נספר פעמיים. כל השורות המקוריות נשמרות, ואפשר לבטל.</p>
      <Notice tone="info" icon="lock" title="הפיצ׳ר כבוי כרגע במוצר">אפשר לעיין ולראות הסבר. אישור ודחייה זמינים רק במצב הסבר סינתטי, שמסומן בבירור ולא משנה אף סכום במסכים האחרים.</Notice>
      {!readOnly && <div className="pj-row-gap"><Button variant={sandbox ? "primary" : "outline"} aria-pressed={sandbox} onClick={() => mock.setMark("settle-sandbox", sandbox ? "off" : "on", "")}>{sandbox ? "מצב הסבר סינתטי פעיל: כיבוי" : "הפעלת מצב הסבר סינתטי"}</Button></div>}
      {sandbox && <Notice tone="partial" title="מצב הסבר סינתטי">הנתונים כאן מדומים והחלטות נשמרות רק להדגמה.</Notice>}
      {cands.length === 0 ? <p className="pj-sub">אין חיובי כרטיס בבנק שנספרים כהוצאה ללא פירוט בחודש הזה.</p> : (
        <ul className="pj-plainlist" aria-label="חיובי כרטיס בבנק">
          {cands.map((c) => (
            <li key={c.id}>
              <span><strong dir="auto">{c.bankDesc}</strong> <bdi className="pj-num pj-sub">{c.bankDate}</bdi>
                <small className="pj-sub pj-block">מול סבב {c.cardName}, חיוב <bdi className="pj-num">{c.chargeDate}</bdi> · {c.difference === 0 ? "סכום זהה" : <>הפרש לא מוסבר: <Money v={Math.abs(c.difference)} exact /></>}</small></span>
              <span className="pj-inside-amt"><Money v={c.amount} exact />
                {c.status !== "open" && <Tag>{STATUS[c.status]}</Tag>}
                {c.status === "open" && <Button size="sm" disabled={!sandbox || readOnly} reason={readOnly ? "מצב צפייה בלבד" : !sandbox ? "הפיצ׳ר כבוי" : undefined} onClick={() => open("settlement", { candidateId: c.id })}>{c.difference === 0 ? "תצוגה מקדימה" : "בחירת שורות להסבר"}</Button>}
                {c.status === "approved" && !readOnly && <Button size="sm" variant="ghost" onClick={() => open("confirm", { title: "ביטול התאמה", message: "ההתאמה (בהדגמה) תבוטל והחיוב בבנק יחזור להיספר בנפרד.", impact: "ההתאמה נשמרת בהיסטוריה.", confirmLabel: "ביטול התאמה", run: () => mock.settleRevoke(c.id), done: "ההתאמה בוטלה." })}>ביטול התאמה</Button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
