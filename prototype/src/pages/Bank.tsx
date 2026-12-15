import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { EmptyState, Notice, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, CertaintyChip, Money, Tag } from "../components/ui";
import { useData } from "../data";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import * as mock from "../state/mockServer";
import { EntityList } from "../templates/EntityList";

export function BankTab() {
  const d = useData();
  const { open } = useDialogs();
  const navigate = useNavigate();
  if (d.banks.length === 0) return <EmptyState title="עוד אין חשבונות בנק" text="אחרי העלאת דף חשבון יופיעו כאן היתרה והתנועות." action={<Button variant="primary" icon="upload" onClick={() => navigate("/imports")}>העלאת דף חשבון</Button>} />;
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      <Card title="חשבונות בנק">
        <Section id="bank-list" title="חשבונות הבנק" minHeight={140}>
          <EntityList label="חשבונות בנק" items={d.banks.map((b) => ({
            id: b.id, title: <>{b.name} <bdi className="pj-num pj-sub">{b.last4}</bdi></>,
            meta: <>יתרה נכון ל־<bdi className="pj-num">{b.asOf}</bdi> {b.stale && <CertaintyChip kind="partial" label="עוגן לא עדכני" size="sm" />}</>,
            trailing: <Money v={b.balance} size="kpi" exact />,
          }))} actions={(it) => [{ label: "איפוס עוגן היתרה", icon: "undo", mutating: true, onClick: () => open("confirm", { title: "איפוס עוגן היתרה", message: `עוגן היתרה של "${d.banks.find((b) => b.id === it.id)?.name}" יימחק והיתרה תחושב מחדש מהדוחות.`, impact: "אפשר לבטל מיד.", confirmLabel: "איפוס", run: () => mock.setMark(`anchor:${it.id}`, "reset", "העוגן כבר אופס. לא שונה דבר."), done: "העוגן אופס." }) }]} />
        </Section>
      </Card>
      <div className="pj-split">
        <Card title="תכנון מימון לחיוב הקרוב">
          <Section id="bank-funding" title="תכנון המימון">
            <p className="pj-sub">יתרה צפויה בעו״ש הראשי אחרי חיוב ויזה 4821 ב־02.01.2027:</p>
            <Money v={d.banks[0].balance === null ? null : 10838} size="kpi" marker="projected" />
          </Section>
        </Card>
        <Card title="ממתין לאישור">
          <Section id="bank-pending" title="הייבואים הממתינים">
            <p>דוח מאסטרקארד 7305 (נובמבר) ממתין לאישור. עד האישור הוא לא נספר.</p>
            <Link className="pj-btn pj-btn-outline pj-btn-sm" to="/imports">לאישור בייבוא</Link>
          </Section>
        </Card>
      </div>
    </div>
  );
}

interface Bucket { id: string; title: string; meta: string; amount: number; state: "matched" | "open" }
const BUCKETS: Bucket[] = [
  { id: "k1", title: "חיוב ויזה 4821", meta: "02.12.2026 · נמצא דוח מתאים (נובמבר)", amount: 3188, state: "matched" },
  { id: "k2", title: "חיוב מאסטרקארד 7305", meta: "10.12.2026 · הדוח ממתין לאישור", amount: 1722, state: "open" },
  { id: "k3", title: "חיוב אמריקן אקספרס 1196", meta: "10.12.2026 · לא נמצא דוח מתאים", amount: 910, state: "open" },
];

export function ReconcileTab() {
  const d = useData();
  const { open, toast } = useDialogs();
  const [sel, setSel] = useState("k2");
  if (!d.summary.hasData) return <EmptyState title="אין מה להתאים" text="ההתאמה בין חיובי הכרטיס בבנק לדוחות האשראי מתחילה אחרי העלאת דף חשבון." />;
  const cur = BUCKETS.find((b) => b.id === sel) ?? BUCKETS[0];
  return (
    <div className="pj-split pj-split-wide">
      <Card title="חיובי כרטיס בדף הבנק">
        <Section id="rec-list" title="רשימת ההתאמות">
          <ul className="pj-entities">
            {BUCKETS.map((b) => (
              <li key={b.id} className={`pj-entity ${b.id === sel ? "pj-row-on" : ""}`}>
                <button type="button" className="pj-entity-main pj-entity-btn" aria-pressed={b.id === sel} onClick={() => setSel(b.id)}>
                  <span className="pj-entity-title">{b.title} {b.state === "matched" ? <CertaintyChip kind="verified" label="הותאם" size="sm" inert /> : <CertaintyChip kind="partial" label="לא הותאם" size="sm" inert />}</span>
                  <span className="pj-entity-meta">{b.meta}</span>
                </button>
                <Money v={b.amount} />
              </li>
            ))}
          </ul>
        </Section>
      </Card>
      <Card title={cur.title}>
        <p className="pj-sub">{cur.meta}</p>
        <Money v={cur.amount} size="kpi" exact />
        <div className="pj-row-gap">
          <ActionsFor id={cur.id} onConfirm={(label) => open("confirm", { title: label, message: `הפעולה תחול על "${cur.title}".`, impact: "שום תנועה לא נמחקת. אפשר לבטל מיד.", confirmLabel: label, tone: "primary", run: () => mock.setMark(`rec:${cur.id}`, label, `${label}: כבר בוצע. לא שונה דבר.`), done: `${label}: בוצע.` })} toast={toast} />
        </div>
        <Notice tone="info" title="פריט שלא טופל נשאר גלוי">עד שתושלם ההתאמה, הפריט מופיע גם בדף "פריטים לבדיקה".</Notice>
        <Tag>{cur.state === "matched" ? "הותאם אוטומטית" : "דורש החלטה"}</Tag>
      </Card>
    </div>
  );
}

function ActionsFor({ id, onConfirm }: { id: string; onConfirm: (label: string) => void; toast: (m: string) => void }) {
  const { readOnly } = useApp();
  if (readOnly) return <p className="pj-sub">מצב צפייה בלבד: אי אפשר לקשר או להחריג.</p>;
  return (
    <>
      <Button variant="primary" onClick={() => onConfirm("קישור לדוח")}>קישור לדוח</Button>
      <Button onClick={() => onConfirm("החרגה מההתאמה")}>החרגה</Button>
      {id === "k1" && <Button variant="ghost" onClick={() => onConfirm("איפוס ההתאמה")}>איפוס</Button>}
    </>
  );
}
