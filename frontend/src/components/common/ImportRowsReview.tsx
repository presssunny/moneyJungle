import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, apiErrorMessage, toastApiError } from "../../services/api";
import type { ImportSession } from "../../services/journey.service";
import type { ImportResolution, ImportRow, ImportRowCandidate, ImportRowExisting, ImportRowPage, ImportRowValue } from "../../types/journey.types";
import { useAsync } from "../../hooks/useAsync";
import { AsyncSection } from "./AsyncSection";
import { Loading } from "./Loading";
import { Table } from "./Table";
import { Button } from "./Button";
import { Input } from "./Input";
import { Modal } from "./Modal";
import { Select } from "./Select";
import { ImportDecisionDialog } from "./ImportDecisionDialog";
import { formatCurrency, formatDate } from "../../utils/format";

type View = { filter?: "review" | "duplicate" | "include"; match?: "exact" | "near" };
type Counts = ImportRowPage["counts"];
const VIEWS: Array<{ key: string; label: string; view: View; count: (c: Counts, all: number) => number | undefined }> = [
  { key: "review", label: "ממתינות", view: { filter: "review" }, count: c => c.pending },
  { key: "exact", label: "התאמה מדויקת", view: { filter: "review", match: "exact" }, count: c => c.pendingExact },
  { key: "near", label: "התאמה חשודה", view: { filter: "review", match: "near" }, count: c => c.pendingNear },
  { key: "duplicate", label: "סומנו כקיימות", view: { filter: "duplicate" }, count: c => c.duplicate },
  { key: "include", label: "יתווספו", view: { filter: "include" }, count: c => c.included },
  { key: "all", label: "הכול", view: {}, count: (_c, all) => all },
];
const STATE_LABEL: Record<string, string> = { duplicate: "כבר קיימת — לא תתווסף", review: "ממתינה להחלטה", include: "תתווסף" };
const IMPORT_STATUS: Record<string, string> = { confirmed: "מאושר", pending: "ממתין לאישור" };

/** The stored row beside the imported one; without the server's evidence (older answers), the stored candidate itself. */
const existingOf = (r: ImportRow): ImportRowExisting | ImportRowCandidate | null => r.existing ?? r.candidates[0] ?? null;
const differs = (a: ImportRowValue, b: { date: string | null; name: string; amount: number }) =>
  ({ date: a.date !== b.date, name: a.name.trim() !== b.name.trim(), amount: Math.round(a.amount * 100) !== Math.round(b.amount * 100) });
function Field({ diff, children }: { diff?: boolean; children: ReactNode }) {
  return <span className={diff ? "dup-diff" : undefined}>{children}{diff && <span className="sr-only"> (שונה)</span>}</span>;
}

/**
 * The source rows that may already be stored, each beside the stored transaction it may repeat. Apart from the bank rule (an identical row on the same account is settled at preview), every decision is hers:
 * one row from its own buttons, or the rows she ticked through a previewed, confirmed decision. Nothing is decided for her,
 * an exact card or expense match included, and any decision can be returned to review until the final import.
 */
export function ImportRowsReview({ session, onSaved, onSummary }: { session: ImportSession; onSaved: (s: ImportSession) => void; onSummary: (pending: number, edited: number) => void }) {
  const [page, setPage] = useState(1); const [viewKey, setViewKey] = useState("review"); const [open, setOpen] = useState(false); const [card, setCard] = useState("");
  const [editing, setEditing] = useState<ImportRow | null>(null); const [value, setValue] = useState<ImportRowValue | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set()); const [bulk, setBulk] = useState<ImportResolution | null>(null);
  const bulkRows = useMemo(() => [...selected].sort((a, b) => a - b), [selected]);
  const view = VIEWS.find(v => v.key === viewKey)!.view;
  const resource = useAsync(async () => ({ ...(await api.get<ImportRowPage>(`/imports/sessions/${session.id}/rows`, { params: { page, ...view, ...(card ? { card } : {}) } })).data, sessionVersion: session.version }),
    [session.id, session.version, page, viewKey, card]);
  const summary = resource.data;
  useEffect(() => { if (summary?.sessionVersion === session.version && !resource.loading && !resource.error) onSummary(summary.pendingCount, summary.editedCount ?? 0); }, [summary, session.version, resource.loading, resource.error, onSummary]);
  // A selection belongs to the rows as she saw them: any decision, or another view, starts it again.
  useEffect(() => { setSelected(new Set()); }, [session.version, viewKey, card]);
  useEffect(() => { if (summary && summary.items.length === 0 && page > 1) setPage(p => p - 1); }, [summary, page]);
  const editable = ["ready_for_review", "needs_input"].includes(session.status);
  const moneyEditable = ["expense_sheet", "credit"].includes(session.kind);
  const cards = session.preview.cards ?? [];

  async function decide(row: ImportRow, resolution: ImportResolution, candidate?: ImportRowCandidate, normalized?: ImportRowValue) {
    // One decision at a time: a second click, or a bulk decision, would race this one for the same session version.
    if (busy || bulk) return;
    setBusy(true); setError("");
    try {
      const { data } = await api.patch(`/imports/sessions/${session.id}/rows/${row.rowNumber}`, { version: session.version, resolution, ...(normalized && moneyEditable ? { normalized } : {}), candidateId: candidate?.id, candidateKind: candidate?.kind });
      onSaved(data); setEditing(null);
    } catch (e) { if (editing) setError(apiErrorMessage(e)); else toastApiError(e); }
    finally { setBusy(false); }
  }
  const choose = (key: string) => { setViewKey(key); setPage(1); setOpen(true); };
  const toggle = (n: number) => setSelected(old => { const next = new Set(old); if (next.has(n)) next.delete(n); else next.add(n); return next; });

  return <><AsyncSection resource={resource} errorTitle="לא ניתן לטעון את שורות המקור" skeleton={<Loading />}>{data => {
    const c = data.counts;
    const matched = c?.matched ?? 0;
    const shown = open || (viewKey === "review" && data.pendingCount > 0);
    const selectable = data.items.filter(r => r.candidates.length > 0);
    const pageAll = selectable.length > 0 && selectable.every(r => selected.has(r.rowNumber));
    const filterAll = view.filter === "review" || view.filter === "duplicate" ? data.rowNumbers ?? [] : [];
    return <>
      <p role="status">{c ? `${c.included} תנועות ${["review", "completed"].includes(session.status) ? "נוספו" : session.status === "failed" ? "נקראו" : "להוספה"} · ${c.duplicate} כבר קיימות · ${c.pending} דורשות החלטה` : `${session.preview.count} תנועות · ${data.pendingCount} דורשות החלטה`}</p>
      {matched > 0 && <div className="dup-progress"><progress max={matched} value={matched - c.pending} aria-label="התקדמות ההחלטות על כפילויות" /><span>{matched - c.pending} מתוך {matched} הוחלטו</span></div>}
      {data.pendingCount > 0 && <p>מוצגות כאן התנועות שאולי כבר קיימות. {session.kind === "bank" ? "רק תנועת בנק זהה באותו חשבון מסומנת כקיימת מעצמה; על כל השאר ההחלטה שלך" : "ההחלטה תמיד שלך: גם התאמה מדויקת לא מסומנת אוטומטית"}, ואפשר לשנות כל החלטה עד ההוספה הסופית.</p>}
      {matched > 0 && editable && <div className="dup-views" role="group" aria-label="סינון לפי מצב">
        {VIEWS.map(v => <Button key={v.key} size="sm" variant="outline" aria-pressed={shown && viewKey === v.key} onClick={() => choose(v.key)}>{v.label} ({v.count(c, session.preview.count) ?? 0})</Button>)}
        {cards.length > 1 && <Select aria-label="סינון לפי כרטיס" placeholder="כל הכרטיסים" value={card} options={cards.map(k => ({ value: k.lastFour, label: k.label }))} onChange={e => { setCard(e.target.value); setPage(1); setOpen(true); }} />}
      </div>}
      <Button variant="ghost" aria-expanded={open && viewKey === "all"} onClick={() => { if (open && viewKey === "all") { setOpen(false); setViewKey("review"); } else choose("all"); setPage(1); }}>{open && viewKey === "all" ? "סגירת הפירוט" : `צפייה בכל ${session.preview.count} התנועות`}</Button>
      {shown && <>
        {editable && selectable.length > 0 && <div className="dup-select" role="group" aria-label="בחירת שורות">
          <label className="filter-toggle"><input type="checkbox" disabled={busy} checked={pageAll} onChange={() => setSelected(old => { const next = new Set(old); for (const r of selectable) { if (pageAll) next.delete(r.rowNumber); else next.add(r.rowNumber); } return next; })} />בחירת השורות בעמוד ({selectable.length})</label>
          {filterAll.length > selectable.length && <Button size="sm" variant="outline" onClick={() => setSelected(new Set(filterAll))}>בחירת כל {filterAll.length} השורות בסינון</Button>}
        </div>}
        {editable && selected.size > 0 && <div className="dup-bulk-bar" role="region" aria-label="החלטה על השורות שנבחרו">
          <span>{selected.size} נבחרו</span>
          <Button size="sm" disabled={busy} onClick={() => setBulk("duplicate")}>סימון כקיימות…</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setBulk("include")}>לא כפילויות — להוסיף…</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setBulk("review")}>החזרה להחלטה…</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>ניקוי הבחירה</Button>
        </div>}
        <Table pageSize={0} rows={data.items} rowKey={r => r.id} emptyState={<p className="text-muted">אין שורות במצב הזה.</p>} columns={[
          ...(editable ? [{ key: "pick", header: "", render: (r: ImportRow) => r.candidates.length ? <input type="checkbox" aria-label={`בחירת שורה ${r.rowNumber}`} disabled={busy} checked={selected.has(r.rowNumber)} onChange={() => toggle(r.rowNumber)} /> : null }] : []),
          { key: "row", header: "שורה בקובץ", render: r => r.rowNumber },
          { key: "imported", header: "מהדוח החדש", priority: "primary", render: r => { const e = existingOf(r); const d = e ? differs(r.normalized, e) : null; return <div className="dup-side">
            <div><Field diff={d?.date}>{r.normalized.date ? formatDate(r.normalized.date) : "חסר תאריך"}</Field> · <Field diff={d?.name}>{r.normalized.name}</Field></div>
            <div><Field diff={d?.amount}><span className="mono">{formatCurrency(r.normalized.amount)}</span></Field>{r.normalized.card ? ` · כרטיס ${r.normalized.card}` : ""}{r.normalized.installment ? ` · תשלום ${r.normalized.installment}` : ""}{r.normalized.chargeDate ? ` · חיוב ${formatDate(r.normalized.chargeDate)}` : ""}</div>
          </div>; } },
          { key: "existing", header: "קיימת במערכת", render: r => { const e = existingOf(r); if (!e) return <span className="text-muted">אין תנועה דומה</span>; const x = "importStatus" in e ? e : null; return <div className="dup-side">
            {formatDate(e.date)} · {e.name}
            <div><span className="mono">{formatCurrency(e.amount)}</span>{x?.card ? ` · ${x.card.name}${x.card.lastFour ? ` ${x.card.lastFour}` : ""}` : ""}{e.installment ? ` · תשלום ${e.installment}${x?.paymentCount && x.paymentCount > 1 ? `/${x.paymentCount}` : ""}` : ""}{e.chargeDate ? ` · חיוב ${formatDate(e.chargeDate)}` : ""}</div>
            <div className="text-muted">#{e.id}{x?.importId ? ` · מדוח #${x.importId}` : ""}{x?.importedAt ? ` · יובא ${formatDate(x.importedAt)}` : ""}{x?.importStatus ? ` · ${IMPORT_STATUS[x.importStatus] ?? x.importStatus}` : ""}</div>
          </div>; } },
          { key: "state", header: "מצב", render: r => <span className="dup-state">{r.match && <span className={`badge ${r.match === "exact" ? "badge-match-exact" : "badge-match-near"}`}>{r.match === "exact" ? "התאמה מדויקת" : "התאמה חשודה"}</span>}{STATE_LABEL[r.resolution] ?? r.resolution}</span> },
          { key: "review", header: "החלטה", render: r => editable ? <span className="row-actions dup-actions">
            {r.candidates.length > 0 && r.resolution === "review" && <>
              <Button size="sm" disabled={busy} aria-label={`שורה ${r.rowNumber}: כבר קיימת, לא להוסיף`} onClick={() => void decide(r, "duplicate", r.candidates[0])}>כבר קיימת</Button>
              <Button size="sm" variant="outline" disabled={busy} aria-label={`שורה ${r.rowNumber}: לא כפילות, להוסיף`} onClick={() => void decide(r, "include")}>לא כפילות — להוסיף</Button>
            </>}
            {r.candidates.length > 0 && r.resolution !== "review" && <Button size="sm" variant="ghost" disabled={busy} aria-label={`שורה ${r.rowNumber}: החזרה להחלטה`} onClick={() => void decide(r, "review")}>החזרה להחלטה</Button>}
            <Button size="sm" variant="ghost" onClick={() => { setEditing(r); setValue(r.normalized); setError(""); }}>{r.resolution === "review" ? `בדיקת שורה ${r.rowNumber}` : `פרטי שורה ${r.rowNumber}`}</Button>
          </span> : r.outputRef ? `מקור: ${r.outputRef.kind} #${r.outputRef.id}` : "לא תתווסף" },
        ]} />
        {data.total > data.pageSize && <div className="row-actions"><Button disabled={page === 1} onClick={() => setPage(p => p - 1)}>הקודם</Button><span>עמוד {page}</span><Button disabled={page * data.pageSize >= data.total} onClick={() => setPage(p => p + 1)}>הבא</Button></div>}
      </>}
    </>;
  }}</AsyncSection>
    {bulk && <ImportDecisionDialog session={session} rowNumbers={bulkRows} resolution={bulk} onClose={() => setBulk(null)} onDone={next => { setBulk(null); onSaved(next); }} />}
    {editing && value && <Modal open title={`בדיקת שורת מקור ${editing.rowNumber}`} onClose={() => { if (!busy) setEditing(null); }}>
      <p>במקור: {editing.original.name} · {formatCurrency(editing.original.amount)} · {formatDate(editing.original.date)}</p>
      {moneyEditable ? <><Input label="תיאור" value={value.name} onChange={e => setValue({ ...value, name: e.target.value })} /><Input label="תאריך" type="date" value={value.date ?? ""} onChange={e => setValue({ ...value, date: e.target.value })} /><Input label="סכום (₪)" type="number" step="0.01" value={value.amount} onChange={e => setValue({ ...value, amount: Number(e.target.value) })} />{session.kind === "credit" && <Input label="מועד חיוב" type="date" value={value.chargeDate ?? ""} onChange={e => setValue({ ...value, chargeDate: e.target.value || null })} />}</> : <p>הסכומים והתאריכים נלקחים מהקובץ. כדי לתקן אותם, מעלים קובץ מתוקן.</p>}
      {editing.candidates.map(c => <div key={`${c.kind}:${c.id}`}><p>תנועה קיימת: {c.name} · {formatCurrency(c.amount)} · {formatDate(c.date)} · #{c.id}</p><Button disabled={busy} variant="outline" onClick={() => void decide(editing, "duplicate", c, value)}>זו אותה תנועה — לא להוסיף שוב</Button></div>)}
      {error && <p role="alert">{error}</p>}<Button disabled={busy || !value.name || !value.date} onClick={() => void decide(editing, "include", undefined, value)}>{editing.candidates.length ? "זו תנועה נפרדת — להוסיף אותה" : "שמירת השינויים"}</Button>
    </Modal>}
  </>;
}
