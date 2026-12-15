import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "../chrome/PageParts";
import { EmptyState, Notice, ReadOnlyNote } from "../components/feedback";
import { Button, Card, CertaintyChip, Money, Tag } from "../components/ui";
import { Icon } from "../components/Icon";
import { CARDS } from "../data/base";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { useAct } from "../state/actions";
import * as mock from "../state/mockServer";
import { Wizard } from "../templates/Wizard";

const ROWS: { id: string; desc: string; date: string; amount: number; dup: boolean }[] = [
  { id: "ir1", desc: "סופר הפינה", date: "14.12", amount: 312.4, dup: false },
  { id: "ir2", desc: "תחנת דלק צפון", date: "14.12", amount: 285, dup: false },
  { id: "ir3", desc: "קפה רחוב 7", date: "13.12", amount: 46.5, dup: true },
  { id: "ir4", desc: "Streamly", date: "10.12", amount: 44.9, dup: true },
  { id: "ir5", desc: "מסעדת הים", date: "04.12", amount: 214, dup: false },
];

export function ImportsPage() {
  const { readOnly } = useApp();
  const { toast } = useDialogs();
  const { open } = useDialogs();
  const act = useAct();
  const ms = mock.useMock();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const cardId = params.get("card");
  const session = params.get("session");
  const card = CARDS.find((c) => c.id === cardId) ?? null;
  const [file, setFile] = useState<string | null>(null);
  const [account, setAccount] = useState(card?.id ?? "");
  const [done, setDone] = useState(false);
  const back = card ? { label: "כרטיס אשראי", path: `/accounts?tab=credit&card=${card.id}` } : null;

  if (readOnly) return <div className="pj-page"><PageHeader title="העלאת דוחות" /><ReadOnlyNote /><EmptyState kind="no-permission" title="אין הרשאה להעלות דוחות" text="חשבון צפייה בלבד לא יכול להוסיף מידע." /></div>;

  if (done) {
    return (
      <div className="pj-page">
        <PageHeader title="הייבוא הושלם" />
        <Card title="איפה הנתונים נחתו" tone="hero">
          <ul className="pj-plainlist">
            <li><span>נספרו לפי תאריך הקנייה</span><Tag tone="primary">דצמבר 2026 · {ROWS.filter((r) => !r.dup || ms.importDecisions[r.desc] === "add").length} תנועות</Tag></li>
            <li><span>מועד החיוב בבנק</span><Tag>02.01.2027</Tag></li>
            <li><span>ממתינות לאישור נוסף</span><CertaintyChip kind="partial" label="2 שורות" size="sm" /></li>
            <li><span>כפילויות שנדחו</span><Tag>2</Tag></li>
          </ul>
          <Notice tone="info" title="חודש הקנייה יכול להיות שונה מהחודש שנבחר">הוצאות נספרות לפי תאריך הקנייה, ולכן חלק מהתנועות נראות בחודש אחר.</Notice>
          <div className="pj-row-gap">
            {back && <Link className="pj-btn pj-btn-primary pj-btn-md" to={back.path}><Icon name="arrow-right" size={18} />חזרה לכרטיס</Link>}
            <Link className="pj-btn pj-btn-outline pj-btn-md" to="/">לבית</Link>
            <Link className="pj-btn pj-btn-outline pj-btn-md" to="/transactions?tab=expenses">לתנועות</Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="pj-page">
      <PageHeader title="העלאת דוחות" subtitle="דף חשבון או דוח אשראי: בדיקה ואישור לפני שמוסיפים" trail={back ? [back] : undefined} />
      {session && <Notice tone="info" icon="history" title="ממשיכה מהמקום שעצרת">הסשן {session} נשמר. אפשר להמשיך או לצאת.</Notice>}
      <Card>
        <Wizard id="import" exitText="ביטול הייבוא: שום דבר לא יתווסף." onExit={() => { toast("הייבוא בוטל. שום דבר לא התווסף.", { tone: "info" }); navigate(back?.path ?? "/"); }} finishLabel="אישור והוספה" onFinish={() => { if (act(mock.approveImport(file ?? "", ROWS.filter((r) => !r.dup || ms.importDecisions[r.desc] === "add").map((r) => ({ desc: r.desc, date: r.date, amount: r.amount }))), "הייבוא אושר והתנועות נוספו.")) setDone(true); }}
          steps={[
            { id: "up", label: "העלאה", blockReason: file ? undefined : "יש לבחור קובץ", content: (
              <div className="pj-dropzone">
                <Icon name="upload" size={30} />
                <strong>{file ?? "גררי קובץ לכאן, או בחרי מהמחשב"}</strong>
                <span className="pj-sub">PDF או Excel מהבנק או מחברת האשראי. הקובץ לא יוצא מהמכשיר באב־טיפוס הזה.</span>
                <label className="pj-btn pj-btn-outline pj-btn-md">בחירת קובץ<input className="pj-sr" type="file" accept=".pdf,.xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0]?.name ?? null)} /></label>
                <Button variant="ghost" onClick={() => setFile("ויזה-4821-דצמבר.pdf")}>שימוש בקובץ לדוגמה</Button>
              </div>) },
            { id: "map", label: "זיהוי ושיוך", content: (
              <div className="pj-stack">
                <Notice tone="info" title="זוהה: דוח כרטיס אשראי" children="זוהו 5 שורות. הסכומים והתאריכים נקראו מהקובץ." />
                <label className="pj-field"><span>לאיזה כרטיס לשייך?</span><select value={account} onChange={(e) => setAccount(e.target.value)}><option value="">בחירה...</option>{CARDS.map((c) => <option key={c.id} value={c.id}>{c.issuer} {c.last4}</option>)}</select></label>
              </div>) },
            { id: "rows", label: "בדיקת שורות", content: (
              <div className="pj-tablewrap"><table className="pj-table pj-table-compact"><thead><tr><th>תאריך קנייה</th><th>תיאור</th><th className="pj-numcol">סכום</th><th>מצב</th></tr></thead>
                <tbody>{ROWS.map((r) => <tr key={r.id}><td><bdi className="pj-num">{r.date}</bdi></td><td dir="auto">{r.desc}</td><td className="pj-numcol"><Money v={r.amount} dir="expense" exact /></td><td>{r.dup ? <CertaintyChip kind="partial" label="חשד לכפילות" size="sm" /> : <CertaintyChip kind="verified" label="חדשה" size="sm" />}</td></tr>)}</tbody></table></div>) },
            { id: "dec", label: "החלטות", skippable: true, content: (
              <ul className="pj-entities">{ROWS.filter((r) => r.dup).map((r) => (
                <li key={r.id} className="pj-entity"><div className="pj-entity-main"><div className="pj-entity-title" dir="auto">{r.desc}</div><div className="pj-entity-meta">{ms.importDecisions[r.desc] ? "הוחלט" : "ממתין להחלטה"}</div></div>
                  <Button size="sm" onClick={() => open("importDecision", { row: r.desc })}>החלטה</Button></li>))}</ul>) },
            { id: "ok", label: "אישור", blockReason: account ? undefined : "יש לשייך את הדוח לכרטיס בשלב 2", content: <Notice tone="partial" title="לפני האישור">יתווספו 3 תנועות חדשות. 2 כפילויות לא יתווספו. עד האישור שום דבר לא נספר בסכומים.</Notice> },
          ]} />
      </Card>
    </div>
  );
}
