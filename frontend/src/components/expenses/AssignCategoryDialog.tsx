import { useEffect, useRef, useState } from "react";
import { apiErrorMessage, toastApiError } from "../../services/api";
import { applyAssign, previewAssign, type AssignItem, type AssignPreview, type AssignScope } from "../../services/planning.service";
import type { Category } from "../../types/models";
import { formatCurrency, formatDate } from "../../utils/format";
import { Button } from "../common/Button";
import { CategoryPicker } from "../common/CategoryPicker";
import { Modal } from "../common/Modal";

const SCOPE_OPTIONS: Array<{ value: AssignScope; label: string; hint: string }> = [
  { value: "all", label: "כל התנועות התואמות — מהעבר ומהעתיד", hint: "התנועות שנבחרו, כל התנועות הקודמות של אותו בית עסק בכל החודשים והשנים, וכלל לייבוא עתידי" },
  { value: "historical", label: "כל התנועות התואמות מהעבר", hint: "בלי כלל לעתיד" },
  { value: "future", label: "התנועות שנבחרו ותנועות עתידיות", hint: "כלל לבית העסק בייבוא הבא, בלי לשנות תנועות קודמות" },
  { value: "selected", label: "רק התנועות שנבחרו", hint: "שום תנועה אחרת וכלל לא משתנים" },
];
const SOURCE_LABELS: Record<string, string> = { bank: "בנק", credit: "אשראי" };

/**
 * One category move with the reach she chooses (M7.5b). The preview shows what will change before anything does —
 * counts and amounts by source and year, rows that may hold her own earlier choice (left alone unless she opts in),
 * conflicting rules and other spellings she may approve one by one. Only that exact preview is applied.
 */
export function AssignCategoryDialog({ open, items, categories, initialCategoryId = null, onClose, onDone }:
  { open: boolean; items: AssignItem[]; categories: Category[]; initialCategoryId?: number | null; onClose: () => void; onDone: (batchId: string, assigned: number) => void }) {
  const [categoryId, setCategoryId] = useState<number | null>(initialCategoryId);
  const [scope, setScope] = useState<AssignScope>("all");
  const [aliases, setAliases] = useState<string[]>([]);
  const [overrideManual, setOverrideManual] = useState(false);
  // The preview is kept with the exact request it answers; it counts only while that request is still the current one.
  const [answered, setAnswered] = useState<{ sig: string; data: AssignPreview } | null>(null);
  // Other spellings ever suggested in this dialog, with the last count seen — an approved one leaves the server's
  // suggestion list (it is now part of the merchant), but stays here, checked, so she can still take it back (M8).
  const [known, setKnown] = useState<Array<{ name: string; count: number }>>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const key = JSON.stringify(items);
  // A rule needs a category; "no category" reaches only the chosen rows or their history.
  const effectiveScope: AssignScope = categoryId === null && (scope === "all" || scope === "future") ? (scope === "all" ? "historical" : "selected") : scope;
  // Approved spellings join only a move that reaches history; in any other scope they are not sent (nothing hidden acts).
  const historyScope = effectiveScope === "historical" || effectiveScope === "all";
  const sentAliases = historyScope ? [...aliases].sort() : [];
  const sig = JSON.stringify([key, categoryId, effectiveScope, sentAliases, overrideManual]);
  const preview = answered && answered.sig === sig ? answered.data : null; // a stale or loading preview is never shown or applied

  useEffect(() => { if (open) { setCategoryId(initialCategoryId);setScope("all");setAliases([]);setKnown([]);setOverrideManual(false);setAnswered(null);setError(""); } }, [open, key, initialCategoryId]);
  useEffect(() => {
    if (!open || !items.length) return;
    const id = ++seq.current; // only the latest request may answer
    setError("");
    previewAssign(items, categoryId, { scope: effectiveScope, aliases: sentAliases, overrideManual })
      .then((p) => {
        if (id !== seq.current) return;
        setAnswered({ sig, data: p });
        setKnown((list) => { const next = [...list];
          for (const s of p.aliasSuggestions) { const i = next.findIndex((k) => k.name === s.name);if (i >= 0) next[i] = { name: s.name, count: s.count };else next.push({ name: s.name, count: s.count }); }
          return next; });
      })
      .catch((e) => { if (id === seq.current) setError(apiErrorMessage(e)); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sig]);
  const aliasOptions = [...known, ...aliases.filter((a) => !known.some((k) => k.name === a)).map((name) => ({ name, count: null as number | null }))];

  async function apply() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      const res = await applyAssign(items, categoryId, { scope: effectiveScope, aliases: sentAliases, overrideManual }, preview.fingerprint);
      onDone(res.batchId, res.assigned);
    } catch (e) { toastApiError(e); }
    finally { setBusy(false); }
  }

  const nothing = preview !== null && preview.applies.count === 0 && !preview.rules.create.length && !preview.rules.update.length;
  return <Modal title="שיוך לקטגוריה" open={open} onClose={onClose} size="wide"
    footer={<div className="modal-actions">
      <Button onClick={() => void apply()} disabled={!preview || busy || nothing}>{preview ? `לאשר ולשייך ${preview.applies.count} תנועות` : "מחשב תצוגה מקדימה…"}</Button>
      <Button variant="ghost" onClick={onClose}>ביטול</Button>
    </div>}>
    <div className="assign-dialog">
      <CategoryPicker label="קטגוריה" categories={categories} value={categoryId} onChange={setCategoryId} />
      <fieldset className="assign-scope">
        <legend>על אילו תנועות להחיל</legend>
        {SCOPE_OPTIONS.map((o) => <label key={o.value} className="assign-scope-option">
          <input type="radio" name="assign-scope" value={o.value} checked={scope === o.value} onChange={() => setScope(o.value)} disabled={categoryId === null && (o.value === "all" || o.value === "future")} />
          <span><strong>{o.label}</strong><span className="text-muted"> — {o.hint}</span></span>
        </label>)}
      </fieldset>
      {error && <p role="alert" className="error-message">{error}</p>}
      {!preview && !error && <p className="text-muted" role="status">מחשב תצוגה מקדימה…</p>}
      {preview && <section aria-label="תצוגה מקדימה" className="assign-preview">
        <p role="status"><strong>{preview.applies.count}</strong> תנועות בסך <span className="mono">{formatCurrency(preview.applies.amount)}</span> יעברו ל"{preview.categoryName}".
          {" "}הסכומים, התאריכים, התיאורים והסיווג הפיננסי לא משתנים, ואפשר לבטל את השיוך.</p>
        {preview.ineligible.length > 0 && <p className="confirm-consequence" role="note">
          {preview.ineligible.length} מהנבחרות לא ישויכו: {preview.ineligible[0]!.reason}.</p>}
        {(effectiveScope === "historical" || effectiveScope === "all") && <div>
          <p>תנועות קודמות של {preview.merchants.map((m) => `"${m.name}"`).join(", ") || "אותו בית עסק"}: <strong>{preview.historical.count}</strong> בסך <span className="mono">{formatCurrency(preview.historical.amount)}</span>
            {preview.unchanged ? ` · ${preview.unchanged} כבר בקטגוריה הזו` : ""}</p>
          {preview.historical.count > 0 && <ul className="assign-breakdown">
            {Object.entries(preview.historical.bySource).map(([k, v]) => <li key={k}>{SOURCE_LABELS[k] ?? k}: {v.count} · <span className="mono">{formatCurrency(v.amount)}</span></li>)}
            {Object.entries(preview.historical.byYear).sort().map(([y, v]) => <li key={y}>{y}: {v.count} · <span className="mono">{formatCurrency(v.amount)}</span></li>)}
          </ul>}
          {preview.manual.count > 0 && <div className="assign-manual">
            <p>{preview.manual.count} תנועות ({formatCurrency(preview.manual.amount)}) כבר בקטגוריה אחרת שאולי בחרת בעצמך — הן <strong>{overrideManual ? "ישתנו" : "לא ישתנו"}</strong>.</p>
            <ul className="assign-breakdown">{preview.manual.rows.slice(0, 5).map((r, i) => <li key={i}>{formatDate(r.date)} · {r.name} · <span className="mono">{formatCurrency(r.amount)}</span></li>)}</ul>
            <label className="filter-toggle"><input type="checkbox" checked={overrideManual} onChange={(e) => setOverrideManual(e.target.checked)} />לשנות גם אותן</label>
          </div>}
        </div>}
        {(preview.rules.create.length > 0 || preview.rules.update.length > 0) && <p>כלל לתנועות עתידיות (שם בית עסק זהה): {[...preview.rules.create.map((r) => `"${r.keyword}" — חדש`), ...preview.rules.update.map((r) => `"${r.keyword}" — יעודכן`)].join(", ")}.</p>}
        {preview.rules.conflicts.length > 0 && <p className="text-warning">כללים קיימים שמסווגים את בית העסק אחרת: {preview.rules.conflicts.map((c) => `"${c.keyword}"${c.own ? "" : " (ברירת מחדל)"}`).join(", ")}. כלל בית העסק המדויק שלך יקדים אותם.</p>}
        {nothing && <p className="text-muted">אין מה לשייך.</p>}
      </section>}
      {/* Outside the preview, so a refresh never unmounts them: every spelling suggested so far plus every one she approved, once each. */}
      {historyScope && aliasOptions.length > 0 && <fieldset className="assign-aliases">
        <legend>כתיבים אחרים שאולי שייכים לאותו בית עסק — רק מה שתסמני יצורף</legend>
        {aliasOptions.map((s) => <label key={s.name} className="filter-toggle"><input type="checkbox" checked={aliases.includes(s.name)}
          onChange={(e) => setAliases((list) => e.target.checked ? [...list.filter((x) => x !== s.name), s.name] : list.filter((x) => x !== s.name))} />{s.name}{s.count !== null ? ` (${s.count})` : ""}</label>)}
      </fieldset>}
    </div>
  </Modal>;
}
