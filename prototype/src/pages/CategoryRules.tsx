import { Notice, ReadOnlyNote } from "../components/feedback";
import { Button, Card, Tag } from "../components/ui";
import { ruleConflicts, ruleViews } from "../data/rules";
import type { AssignSource, RuleView } from "../data/types";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import * as mock from "../state/mockServer";
import { DataTable } from "../templates/DataTable";
import { EntityList } from "../templates/EntityList";

const SOURCES: AssignSource[] = ["ידני", "חוק", "ייבוא", "ללא"];

export function CategoriesAndRules() {
  const ms = mock.useMock();
  const { readOnly } = useApp();
  const { open } = useDialogs();
  const views = ruleViews(ms);
  const conflicts = ruleConflicts(ms);
  const moves = mock.reapplyMoves(ms);
  const manualKept = ms.txns.filter((t) => t.assign === "ידני" && mock.winningRule(ms.rules, t.desc) !== null && mock.winningRule(ms.rules, t.desc)?.categoryId !== t.category).length;
  const counts = SOURCES.map((s) => ({ s, n: ms.txns.filter((t) => t.assign === s && t.direction !== "transfer" && !t.exclude).length }));
  const batches = ms.batches;

  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      <Card title="מקור השיוך של התנועות">
        <p className="pj-sub">כל תנועה מסווגת באחד מארבעה אופנים. שיוך ידני גובר על חוק ולא נדרס בהחלה מחדש.</p>
        <ul className="pj-row-gap" aria-label="ספירה לפי מקור שיוך">{counts.map((c) => <li key={c.s}><Tag tone={c.s === "ידני" ? "primary" : "neutral"}>{c.s}: <bdi className="pj-num">{c.n}</bdi></Tag></li>)}</ul>
      </Card>
      <Card title="חוקי סיווג" actions={!readOnly ? <>
        <Button size="sm" icon="plus" variant="primary" onClick={() => open("ruleForm", null)}>חוק חדש</Button>
        <Button size="sm" icon="repeat" disabled={moves.length === 0} reason={moves.length === 0 ? "אין תנועות שישתנו" : undefined}
          onClick={() => open("confirm", { title: "החלה מחדש על תנועות קיימות", message: `החוקים יופעלו על ${moves.length} תנועות, ויעדכנו את הקטגוריה שלהן.`, impact: `${manualKept} תנועות עם שיוך ידני לא ישתנו. אפשר לבטל מיד, וגם דרך היסטוריית השיוכים.`, confirmLabel: `החלה על ${moves.length} תנועות`, tone: "primary", run: mock.reapplyRules, done: `החוקים הוחלו על ${moves.length} תנועות.` })}>החלה מחדש</Button>
      </> : undefined}>
        {conflicts.length > 0 && <Notice tone="partial" title={`${conflicts.length} התנגשויות בין חוקים`}>{conflicts.map((c) => `"${c.merchant}" מתאים לכמה חוקים. יגבר "${c.winner.pattern}".`).join(" ")} סדר ההכרעה: חוק אישי לפני ברירת מחדל, התאמה מדויקת לפני "מכיל", מילה ארוכה יותר, ואז הוותיק.</Notice>}
        <DataTable<RuleView> caption="חוקי סיווג" rows={views} rowKey={(v) => v.rule.id} onOpen={(v) => open("ruleMatches", { ruleId: v.rule.id })} openLabel="תנועות תואמות"
          actions={(v) => [{ label: "מחיקת חוק", icon: "trash", danger: true, mutating: true, reason: v.rule.own ? undefined : "חוק ברירת מחדל אי אפשר למחוק.", onClick: () => open("confirm", { title: "מחיקת חוק סיווג", message: `החוק על "${v.rule.pattern}" יימחק.`, impact: "תנועות שכבר סווגו לפיו שומרות על הקטגוריה. רק סיווג עתידי ייפסק. אפשר לבטל מיד.", confirmLabel: "מחיקה", run: () => mock.deleteRule(v.rule.id), done: "החוק נמחק." }) }]}
          columns={[
            { key: "p", header: "מילת מפתח", render: (v) => <strong dir="auto">{v.rule.pattern}</strong> },
            { key: "m", header: "התאמה", render: (v) => (v.rule.match === "exact" ? "שם בית עסק זהה" : "מכיל את המילה") },
            { key: "mer", header: "בתי עסק שנתפסו", wide: true, render: (v) => (v.merchants.length === 0 ? <span className="pj-sub">אין</span> : <span dir="auto">{v.merchants.slice(0, 2).join(", ")}{v.merchants.length > 2 ? ` ועוד ${v.merchants.length - 2}` : ""}</span>) },
            { key: "c", header: "קטגוריה", render: (v) => <Tag tone="primary">{v.categoryName}</Tag> },
            { key: "s", header: "מקור החוק", wide: true, render: (v) => <Tag>{v.rule.own ? "שלי" : "ברירת מחדל"}</Tag> },
            { key: "n", header: "תנועות", num: true, render: (v) => <bdi className="pj-num">{v.matches.length}</bdi> },
            { key: "x", header: "התנגשות", wide: true, render: (v) => (v.conflictWith.length > 0 ? <Tag>יש התנגשות</Tag> : <span className="pj-sub">אין</span>) },
          ]}
          card={(v) => ({ title: <span dir="auto">{v.rule.pattern}</span>, meta: <>{v.rule.match === "exact" ? "זהה" : "מכיל"} · {v.categoryName} · {v.rule.own ? "שלי" : "ברירת מחדל"}</>, amount: <bdi className="pj-num">{v.matches.length}</bdi> })} />
      </Card>
      <Card title="קטגוריות" actions={!readOnly ? <Button size="sm" icon="plus" onClick={() => open("categoryForm", null)}>קטגוריה חדשה</Button> : undefined}>
        <EntityList label="קטגוריות" items={ms.categories.map((c) => ({ id: c.id, title: c.name, meta: c.kind === "income" ? "קטגוריית הכנסה" : "קטגוריית הוצאה", badges: <> <Tag>{ms.rules.filter((r) => r.categoryId === c.id).length} חוקים</Tag></> }))}
          actions={(it) => [{ label: "מחיקת קטגוריה", icon: "trash", danger: true, mutating: true, onClick: () => open("confirm", { title: "מחיקת קטגוריה", message: `הקטגוריה "${ms.categories.find((c) => c.id === it.id)?.name}" תימחק, יחד עם החוקים והיעדים שלה.`, impact: "תנועות שסווגו אליה יישארו וחוזרות להיות ללא קטגוריה. אפשר לבטל מיד.", confirmLabel: "מחיקה", run: () => mock.deleteCategory(it.id), done: "הקטגוריה נמחקה." }) }]} />
      </Card>
      <Card title="היסטוריית שיוכים">
        {batches.length === 0 ? <p className="pj-sub">עוד לא בוצעו שיוכים מהמסכים. שיוכים והחלות מחדש יירשמו כאן עם אפשרות ביטול.</p> : (
          <ul className="pj-plainlist" aria-label="שיוכים אחרונים">
            {batches.map((b) => (
              <li key={b.id}>
                <span dir="auto">{b.summary}<small className="pj-sub pj-block">{b.at} · {b.scope === "reapply" ? "החלה מחדש" : b.scope === "selected_future" ? "נבחרות ועתיד" : "רק הנבחרות"} · {b.status === "undone" ? "בוטל" : "בתוקף"}</small></span>
                {!readOnly && b.status === "applied" && <Button size="sm" variant="outline" onClick={() => open("confirm", { title: "ביטול שיוך", message: `השיוך "${b.summary}" יבוטל: הקטגוריות הקודמות יחזרו וחוקים שנוצרו בו יוסרו.`, impact: "תנועות שהשתנו מאז יישארו כפי שהן.", confirmLabel: "לבטל", tone: "primary", run: () => mock.undoBatch(b.id), done: "השיוך בוטל." })}>ביטול</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
