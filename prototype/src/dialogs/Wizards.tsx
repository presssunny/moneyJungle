import { useState } from "react";
import { Overlay } from "../components/Overlay";
import { Button, Money } from "../components/ui";
import { Notice } from "../components/feedback";
import { Wizard } from "../templates/Wizard";
import { useApp } from "../state/AppState";
import { useAct } from "../state/actions";
import { useDialogs } from "../state/dialogs";
import * as mock from "../state/mockServer";

export function FamilyMemberWizard() {
  const { close } = useDialogs();
  const act = useAct();
  const [name, setName] = useState("");
  const [rel, setRel] = useState("");
  const relLabel = rel === "spouse" ? "בן/בת זוג" : rel === "child" ? "ילד/ה" : rel === "parent" ? "הורה" : "";
  return (
    <Overlay title="בן/בת משפחה חדש/ה" wide dirty={name !== ""} onClose={close}>
      <Wizard id="family" exitText="האשף ייסגר ושום בן משפחה לא יתווסף." onExit={close} finishLabel="הוספה" onFinish={() => { if (act(mock.addFamily({ name, relation: relLabel }), "בן/בת המשפחה נוספ/ה.")) close(); }}
        steps={[
          { id: "n", label: "פרטים", blockReason: name.trim() ? undefined : "יש להזין שם", content: <label className="pj-field"><span>שם</span><input type="text" value={name} onChange={(e) => setName(e.target.value)} data-autofocus="" /></label> },
          { id: "r", label: "קרבה", skippable: true, content: <label className="pj-field"><span>קרבה</span><select value={rel} onChange={(e) => setRel(e.target.value)}><option value="">ללא</option><option value="spouse">בן/בת זוג</option><option value="child">ילד/ה</option><option value="parent">הורה</option></select></label> },
          { id: "c", label: "אישור", content: <Notice tone="info" title="לפני האישור">יתווסף/תתווסף "{name || "..."}"{relLabel ? ` (${relLabel})` : ""} לרשימת המשפחה. אפשר לערוך או להסיר בכל עת.</Notice> },
        ]} />
    </Overlay>
  );
}

const TODAY_TEXT = "15.12.2026";
const YESTERDAY_TEXT = "14.12.2026";

/** Sentence quick-add: the sentence becomes a preview she confirms before anything is saved. */
export function QuickAdd() {
  const { close } = useDialogs();
  const act = useAct();
  const { readOnly } = useApp();
  const ms = mock.useMock();
  const [text, setText] = useState("");
  const amountMatch = /(\d+(?:\.\d+)?)/.exec(text);
  const amount = amountMatch ? Number(amountMatch[1]) : null;
  const desc = text.replace(/(\d+(?:\.\d+)?)/, "").replace(/(היום|אתמול)/, "").trim();
  const date = text.includes("אתמול") ? YESTERDAY_TEXT : TODAY_TEXT;
  const hit = desc ? mock.winningRule(ms.rules, desc) : null;
  const catName = hit ? ms.categories.find((c) => c.id === hit.categoryId)?.name : null;
  return (
    <Overlay title="הוספה מהירה" variant="sheet" dirty={text !== ""} onClose={close} footer={
      <>
        <Button onClick={close}>ביטול</Button>
        <Button variant="primary" icon="check" disabled={readOnly || amount === null || amount <= 0 || !desc} reason={readOnly ? "מצב צפייה בלבד" : amount === null || amount <= 0 || !desc ? "כתבי תיאור וסכום, למשל: קפה 18 היום" : undefined}
          onClick={() => { if (amount !== null && act(mock.addTxn({ desc, amount, date, category: null, direction: "expense" }), "ההוצאה נוספה.")) close(); }}>אישור והוספה</Button>
      </>
    }>
      <label className="pj-field"><span>משפט חופשי</span><input type="text" value={text} placeholder="למשל: קפה 18 היום" onChange={(e) => setText(e.target.value)} data-autofocus="" /></label>
      <div className="pj-preview" aria-live="polite">
        <strong>תצוגה מקדימה</strong>
        {amount === null ? <p className="pj-sub">עוד לא זוהה סכום.</p> : <p>{desc || "ללא תיאור"}: <Money v={amount} dir="expense" exact /> · <bdi className="pj-num">{date}</bdi> · {catName ? `קטגוריה לפי חוק: ${catName}` : "ללא קטגוריה"}</p>}
      </div>
    </Overlay>
  );
}
