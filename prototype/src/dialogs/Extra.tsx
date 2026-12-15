import { useState } from "react";
import { Notice } from "../components/feedback";
import { Overlay } from "../components/Overlay";
import { Button, ChipView, CertaintyChip, Money, Tag, CERTAINTY } from "../components/ui";
import { insideOf, useData } from "../data";
import { ruleViews } from "../data/rules";
import { CYCLES } from "../data/base";
import type { InsideLine } from "../data/types";
import { sum } from "../lib/format";
import { useApp } from "../state/AppState";
import { useAct } from "../state/actions";
import { useDialogs, type DialogMap } from "../state/dialogs";
import * as mock from "../state/mockServer";

function LineChip({ c }: { c: InsideLine["certainty"] }) {
  if (c === "actual") return <ChipView def={{ ...CERTAINTY.verified, label: "בפועל" }} size="sm" />;
  if (c === "pending") return <ChipView def={{ ...CERTAINTY.partial, label: "ממתין לאישור" }} size="sm" />;
  return <CertaintyChip kind={c === "estimated" ? "estimated" : "unknown"} size="sm" />;
}

export function Lines({ lines, empty }: { lines: InsideLine[]; empty: string }) {
  if (lines.length === 0) return <p className="pj-sub">{empty}</p>;
  return (
    <ul className="pj-plainlist pj-inside-list">
      {lines.map((l) => (
        <li key={l.id}>
          <span><span dir="auto">{l.label}</span>{l.date && <small className="pj-sub"> <bdi className="pj-num">{l.date}</bdi></small>}{l.note && <small className="pj-sub pj-block">{l.note}</small>}</span>
          <span className="pj-inside-amt"><Money v={l.amount} exact /><LineChip c={l.certainty} /></span>
        </li>
      ))}
    </ul>
  );
}

/** Three labelled groups, never one blended total: accounting by purchase month, cash flow by charge date, future commitments. */
export function InsideDrawer({ metric, categoryId, title }: DialogMap["inside"]) {
  const { close } = useDialogs();
  const d = useData();
  const ms = mock.useMock();
  const v = insideOf(d, ms, metric, categoryId ?? null);
  return (
    <Overlay title={`מה בתוך הסכום: ${title}`} variant="drawer" onClose={close} footer={<Button onClick={close} data-autofocus="">סגירה</Button>}>
      <section aria-labelledby="in-acc" className="pj-inside-group" data-testid="inside-accounting">
        <h3 id="in-acc">חשבונאות: לפי חודש הקנייה או הקבלה</h3>
        <Lines lines={v.accounting} empty="אין שורות חשבונאיות בסכום הזה." />
        {v.accountingTotal !== null && <p className="pj-inside-total"><span>סך חשבונאי</span><Money v={v.accountingTotal} exact /></p>}
      </section>
      <section aria-labelledby="in-cash" className="pj-inside-group" data-testid="inside-cashflow">
        <h3 id="in-cash">תזרים: לפי מועד החיוב בבנק</h3>
        <Lines lines={v.cashflow} empty="הסכום הזה לא תלוי במועד חיוב." />
      </section>
      <section aria-labelledby="in-fut" className="pj-inside-group" data-testid="inside-commitments">
        <h3 id="in-fut">התחייבויות עתידיות: תחזית</h3>
        <Lines lines={v.commitments} empty="אין התחייבויות עתידיות שקשורות לסכום הזה." />
        {v.commitments.length > 0 && <p className="pj-sub">התחזית לא נוספת לסכומים שבפועל.</p>}
      </section>
      <section aria-labelledby="in-exc" className="pj-inside-group" data-testid="inside-excluded">
        <h3 id="in-exc">מה לא נספר, ולמה</h3>
        <Lines lines={v.excluded} empty="הכול נספר: אין שורות שהוחרגו." />
      </section>
    </Overlay>
  );
}

export function RuleMatches({ ruleId }: DialogMap["ruleMatches"]) {
  const { close, open } = useDialogs();
  const { readOnly } = useApp();
  const ms = mock.useMock();
  const view = ruleViews(ms).find((x) => x.rule.id === ruleId);
  return (
    <Overlay title={view ? `תנועות שהחוק "${view.rule.pattern}" תופס` : "חוק"} variant="drawer" onClose={close} footer={
      <>
        <Button onClick={close} data-autofocus="">סגירה</Button>
        {view && view.rule.own && !readOnly && <Button variant="danger" icon="trash" onClick={() => open("confirm", { title: "מחיקת חוק סיווג", message: `החוק על "${view.rule.pattern}" יימחק.`, impact: "תנועות שכבר סווגו לפיו שומרות על הקטגוריה. רק סיווג עתידי ייפסק. אפשר לבטל מיד.", confirmLabel: "מחיקה", run: () => mock.deleteRule(ruleId), done: "החוק נמחק." })}>מחיקת החוק</Button>}
      </>
    }>
      {!view ? <p className="pj-sub">החוק לא נמצא.</p> : (
        <>
          <p className="pj-sub">{view.rule.match === "exact" ? "שם בית עסק זהה" : "מכיל את המילה"} · {view.categoryName} · <bdi className="pj-num">{view.matches.length}</bdi> תנועות תואמות</p>
          {view.conflictWith.length > 0 && <Notice tone="partial" title="התנגשות עם חוק אחר">בית העסק {view.conflictWith.map((m) => `"${m}"`).join(", ")} מתאים ליותר מחוק אחד. יגבר חוק אישי לפני חוק ברירת מחדל, התאמה מדויקת לפני "מכיל", מילה ארוכה יותר, ואז החוק הוותיק.</Notice>}
          {view.matches.length === 0 ? <p className="pj-sub">אין תנועות תואמות עדיין.</p> : (
            <ul className="pj-plainlist">
              {view.matches.map((t) => (
                <li key={t.id}>
                  <span dir="auto">{t.desc}<small className="pj-sub pj-block"><bdi className="pj-num">{t.date}.{t.mk.slice(0, 4)}</bdi> · {ms.categories.find((c) => c.id === t.category)?.name ?? "ללא קטגוריה"}</small></span>
                  <span className="pj-inside-amt"><Money v={t.amount} exact /><Tag tone={t.assign === "ידני" ? "primary" : "neutral"}>{t.assign}</Tag></span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Overlay>
  );
}

export function SettlementDialog({ candidateId }: DialogMap["settlement"]) {
  const { close } = useDialogs();
  const act = useAct();
  const ms = mock.useMock();
  const c = mock.settleCandidates(ms, "2026-12").find((x) => x.id === candidateId);
  const [picked, setPicked] = useState<string[]>([]);
  const [token, setToken] = useState<number | null>(null);
  const [consent, setConsent] = useState(false);
  const options = c ? CYCLES[c.cardId]?.options ?? [] : [];
  const explained = sum(options.filter((o) => picked.includes(o.id)).map((o) => o.amount));
  const stale = token !== null && token !== ms.settleRev;
  const unexplained = c ? Math.round((c.difference - explained) * 100) / 100 : 0;
  const hint = token === null ? "צריך תצוגה מקדימה תקפה." : stale ? "התצוגה המקדימה לא בתוקף." : unexplained !== 0 ? "ההפרש עדיין לא מוסבר." : !consent ? "צריך לסמן את האישור המפורש." : undefined;
  return (
    <Overlay title="התאמת חיוב בבנק לסבב חיוב (הדגמה סינתטית)" wide onClose={close} footer={
      <>
        <Button onClick={close}>סגירה</Button>
        <Button disabled={token === null || stale} onClick={() => { if (token !== null && act(mock.settleDecide(candidateId, "rejected", picked, token), "הדחייה נרשמה. ההתאמה לא תוצע שוב כל עוד הנתונים זהים.")) close(); }}>זו לא אותה התאמה: דחייה</Button>
        <Button variant="primary" disabled={!!hint} reason={hint} onClick={() => { if (token !== null && act(mock.settleDecide(candidateId, "approved", picked, token), "ההתאמה אושרה (בסביבת ההדגמה). אפשר לבטל בכל עת.")) close(); }}>אישור ההתאמה</Button>
      </>
    }>
      <Notice tone="info" icon="lock" title="הפיצ׳ר כבוי במוצר. כאן מצב הסבר סינתטי">האישור כאן משנה רק את רשימת ההחלטות בהדגמה. הוא לא משנה אף סכום במסכים האחרים.</Notice>
      {!c ? <p className="pj-sub">ההתאמה לא נמצאה.</p> : (
        <>
          <div className="pj-split">
            <div><strong>חיוב בבנק</strong><p><bdi className="pj-num">{c.bankDate}</bdi> · <Money v={c.amount} exact /></p><p dir="auto" className="pj-sub">{c.bankDesc}</p></div>
            <div><strong>סבב החיוב</strong><p>{c.cardName} · חיוב <bdi className="pj-num">{c.chargeDate}</bdi> · <Money v={c.cycleTotal} exact /></p></div>
          </div>
          {c.difference !== 0 ? (
            <fieldset className="pj-fieldset">
              <legend>הסבר ההפרש של <Money v={Math.abs(c.difference)} exact /></legend>
              <p className="pj-sub">רק שורות של הכרטיס בלי מועד חיוב יכולות להסביר הפרש. שום שורה לא נבחרת בשבילך.</p>
              {options.map((o) => <label key={o.id} className="pj-check"><input type="checkbox" checked={picked.includes(o.id)} onChange={() => { setPicked(picked.includes(o.id) ? picked.filter((x) => x !== o.id) : [...picked, o.id]); setToken(null); setConsent(false); }} /><span dir="auto">{o.desc} · <Money v={o.amount} exact /></span></label>)}
              <p className="pj-sub">הוסבר: <Money v={explained} exact /> · נותר לא מוסבר: <Money v={unexplained} exact /></p>
            </fieldset>
          ) : <Tag tone="primary">סכום זהה</Tag>}
          <div className="pj-row-gap">
            <Button icon="search" onClick={() => { setToken(ms.settleRev); setConsent(false); }}>הכנת תצוגה מקדימה</Button>
            {token !== null && !stale && <Button variant="ghost" onClick={() => { mock.settleSimulateChange(); }}>הדמיה: הנתונים השתנו אחרי התצוגה</Button>}
          </div>
          {token !== null && !stale && <div className="pj-preview"><strong>תצוגה מקדימה</strong><p>אחרי האישור החיוב בבנק <Money v={c.amount} exact /> לא יספר פעמיים. ההתאמה נשמרת בהיסטוריה וניתנת לביטול.</p></div>}
          {stale && <Notice tone="alert" title="הנתונים השתנו מאז התצוגה המקדימה">האישור חסום. יש להכין תצוגה מקדימה מחדש. לא בוצע שינוי.</Notice>}
          <label className="pj-check"><input type="checkbox" checked={consent} disabled={token === null || stale} onChange={(e) => setConsent(e.target.checked)} /><span>אני מאשרת במפורש את ההתאמה כפי שהוצגה.</span></label>
        </>
      )}
    </Overlay>
  );
}
