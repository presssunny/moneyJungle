import { useEffect, useMemo, useState } from "react";
import { apiErrorMessage } from "../../services/api";
import { applyImportDecisions, previewImportDecisions, type ImportSession } from "../../services/journey.service";
import type { ImportDecisionPreview, ImportResolution } from "../../types/journey.types";
import { formatCurrency, formatDate } from "../../utils/format";
import { Button } from "./Button";
import { Modal } from "./Modal";

const ACTIONS: Record<ImportResolution, { title: string; consequence: string; confirm: (n: number) => string }> = {
  duplicate: { title: "סימון כתנועות קיימות", consequence: "השורות לא יתווספו. התנועות הקיימות לא משתנות ושומרות על המזהה שלהן.", confirm: n => `לאשר — ${n} שורות לא יתווספו` },
  include: { title: "הוספה כתנועות נפרדות", consequence: "השורות יתווספו כתנועות חדשות בהוספה הסופית, לצד התנועות הקיימות.", confirm: n => `לאשר — ${n} שורות יתווספו` },
  review: { title: "החזרה להחלטה", consequence: "ההחלטה על השורות תבוטל, והן יחזרו לרשימת הממתינות.", confirm: n => `לאשר — ${n} שורות יחזרו להחלטה` },
};
type Problem = { rowNumber: number; reason: string };
function problemsOf(error: unknown): Problem[] {
  const details = (error as { response?: { data?: { error?: { details?: { problems?: unknown } } } } })?.response?.data?.error?.details;
  const list = details?.problems;
  return Array.isArray(list) ? list.filter((p): p is Problem => typeof p?.rowNumber === "number" && typeof p?.reason === "string") : [];
}

/**
 * The decision on the rows she selected, shown before it is made: the server's dry run of exactly these rows. Only its
 * token confirms them, so rows, stored transactions or the session changing in between refuse the whole decision.
 */
export function ImportDecisionDialog({ session, rowNumbers, resolution, onClose, onDone }:
  { session: ImportSession; rowNumbers: number[]; resolution: ImportResolution; onClose: () => void; onDone: (next: ImportSession) => void }) {
  const decisions = useMemo(() => rowNumbers.map(rowNumber => ({ rowNumber, resolution })), [rowNumbers, resolution]);
  const [preview, setPreview] = useState<ImportDecisionPreview | null>(null);
  const [failure, setFailure] = useState<{ message: string; problems: Problem[] } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setPreview(null); setFailure(null);
    previewImportDecisions(session, decisions)
      .then(p => { if (live) setPreview(p); })
      .catch(e => { if (live) setFailure({ message: apiErrorMessage(e), problems: problemsOf(e) }); });
    return () => { live = false; };
  }, [session, decisions]);

  async function apply() {
    if (!preview || busy) return;
    setBusy(true);
    try { onDone(await applyImportDecisions(session, decisions, preview.previewToken)); }
    catch (e) { setPreview(null); setFailure({ message: apiErrorMessage(e), problems: problemsOf(e) }); }
    finally { setBusy(false); }
  }

  const action = ACTIONS[resolution];
  const p = preview?.preview;
  return <Modal open title={action.title} size="wide" onClose={() => { if (!busy) onClose(); }}
    footer={<div className="modal-actions">
      <Button onClick={() => void apply()} disabled={!p || busy}>{p ? action.confirm(p.count) : failure ? "אי אפשר לאשר — יש לסגור ולבדוק שוב" : "מחשב תצוגה מקדימה…"}</Button>
      <Button variant="ghost" disabled={busy} onClick={onClose}>ביטול</Button>
    </div>}>
    {failure && <div role="alert" className="dup-failure"><p>{failure.message}</p>
      {failure.problems.length > 0 && <ul>{failure.problems.slice(0, 10).map(x => <li key={x.rowNumber}>שורה {x.rowNumber}: {x.reason}</li>)}</ul>}</div>}
    {!p && !failure && <p role="status">בודקים בדיוק את השורות שנבחרו…</p>}
    {p && <div className="dup-preview">
      <p role="status"><strong>{p.count} שורות</strong> · <span className="mono">{formatCurrency(p.amount)}</span></p>
      <p>{action.consequence} אפשר לשנות את ההחלטה עד ההוספה הסופית.</p>
      {p.byCard.some(c => c.card) && <ul className="dup-preview-cards">{p.byCard.map(c => <li key={c.card ?? "none"}>{c.label ?? "בלי כרטיס"}: {c.count} · <span className="mono">{formatCurrency(c.amount)}</span></li>)}</ul>}
      <p>התאמה מדויקת: {p.match.exact} · התאמה חשודה: {p.match.near}{p.count - p.match.exact - p.match.near > 0 ? ` · בלי תנועה קיימת: ${p.count - p.match.exact - p.match.near}` : ""}</p>
      {resolution === "duplicate" && p.match.near > 0 && <p className="text-warning" role="note">⚠ {p.match.near} מהשורות דומות בלבד (תאריך וסכום), לא זהות. כדאי לוודא שהן באמת אותה עסקה.</p>}
      {p.unchanged > 0 && <p className="text-muted">{p.unchanged} מהשורות כבר במצב הזה ולא ישתנו.</p>}
      <ul className="dup-preview-rows">{p.rows.map(r => <li key={r.rowNumber}>שורה {r.rowNumber} · {r.date ? formatDate(r.date) : "חסר תאריך"} · {r.name} · <span className="mono">{formatCurrency(r.amount)}</span>{r.existingId ? ` · קיימת #${r.existingId}` : ""}</li>)}</ul>
      {p.count > p.rows.length && <p className="text-muted">ועוד {p.count - p.rows.length} שורות.</p>}
    </div>}
  </Modal>;
}
