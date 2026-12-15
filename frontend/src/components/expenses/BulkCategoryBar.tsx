import { useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useConfirm } from "../../hooks/useConfirm";
import { toastApiError } from "../../services/api";
import { assignCategory, undoAssignBatch, type AssignItem } from "../../services/planning.service";
import { toast } from "../../services/toast";
import type { Category } from "../../types/models";
import { formatCurrency } from "../../utils/format";
import { Button } from "../common/Button";
import { CategoryPicker } from "../common/CategoryPicker";
import { SelectionSlot } from "../common/selectionSlot";
import { AssignCategoryDialog } from "./AssignCategoryDialog";

type Row = { id: number; amount: number | string; source?: string | null; businessName?: string | null };

/**
 * Keeps the bar just below the sticky application header and below any selection bar before it in the same slot (M9.1),
 * measured live: the header and those bars are observed for size, the slot for bars coming and going.
 */
function useStickyTop(el: HTMLElement | null) {
  const [top, setTop] = useState(0);
  useEffect(() => {
    if (!el) return;
    const header = document.querySelector(".layout-topbar");
    let watched: Element[] = [];
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => update());
    function update() {
      const before: Element[] = [];
      for (let s = el!.previousElementSibling; s; s = s.previousElementSibling) if (s.classList.contains("bulk-category-bar")) before.push(s);
      setTop(Math.round((header?.getBoundingClientRect().height ?? 0) + before.reduce((sum, b) => sum + b.getBoundingClientRect().height, 0)));
      const next = header ? [header, ...before] : before;
      for (const w of watched) if (!next.includes(w)) resize?.unobserve(w);
      for (const n of next) if (!watched.includes(n)) resize?.observe(n);
      watched = next;
    }
    update();
    const parent = el.parentElement;
    const mutations = parent && typeof MutationObserver !== "undefined" ? new MutationObserver(update) : null;
    if (parent) mutations?.observe(parent, { childList: true });
    return () => { resize?.disconnect(); mutations?.disconnect(); };
  }, [el]);
  return top;
}

/**
 * The selection bar of a ledger (P0/M6, M7.5b): it stays visible below the header while she picks rows. For expenses it
 * opens the assignment dialog — the chosen rows, their history and future imports, previewed before anything changes —
 * and offers to undo the move it just made. Incomes keep the plain move (rules apply to expenses only).
 * `blocked` explains rows she picked that cannot take a category (financing, card bills, loans, unclassified payments).
 */
export function BulkCategoryBar({ selected, categories, onDone, kind = "expenses", blocked, label = "שיוך הנבחרים לקטגוריה" }:
  { selected: Row[]; categories: Category[]; onDone: () => void; kind?: "expenses" | "incomes"; blocked?: { count: number; reason: string }; label?: string }) {
  const confirm = useConfirm();
  const slot = useContext(SelectionSlot);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const top = useStickyTop(el);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [dialog, setDialog] = useState(false);
  const [last, setLast] = useState<{ batchId: string; assigned: number } | null>(null);
  const incomes = kind === "incomes";
  if (!selected.length && !last && !blocked?.count) return null;
  const sum = selected.reduce((s, r) => s + Number(r.amount), 0);
  const items: AssignItem[] = selected.map((r) => ({ source: incomes ? "income" : r.source === "credit" ? "credit" : "expense", id: r.id }));
  const name = categoryId === null ? "ללא קטגוריה" : categories.find((c) => c.id === categoryId)?.name ?? "הקטגוריה החדשה";

  function applyIncomes() {
    confirm.ask({ title: "שינוי קטגוריה", confirmLabel: "לשייך",
      message: <>{selected.length} תנועות בסך {formatCurrency(sum)} ישויכו ל"{name}". הסכומים, התאריכים והסיווג הפיננסי לא משתנים.</> },
    async () => {
      try { await assignCategory(items, categoryId);onDone(); }
      catch (e) { toastApiError(e); }
    });
  }
  function undo() {
    if (!last) return;
    confirm.ask({ title: "ביטול השיוך האחרון", confirmLabel: "לבטל",
      message: <>הקטגוריות הקודמות של {last.assigned} התנועות יחזרו, וכללים שנוצרו בשיוך יוסרו — חוץ ממה שהשתנה מאז, שיישאר כפי שהוא.</> },
    async () => {
      try {
        const res = await undoAssignBatch(last.batchId);
        setLast(null);
        toast.success(`בוטל: ${res.restored} תנועות שוחזרו${res.kept ? `, ${res.kept} נשארו כי השתנו מאז` : ""}`);
        onDone();
      } catch (e) { toastApiError(e); }
    });
  }

  // In the page's selection slot when there is one (bounded by the page, stacked with the other bars); React context,
  // dialogs and this bar's own selection and undo state are unchanged by the portal.
  // The dialogs render beside the bar, never inside it (UX1b): the bar is sticky and z-indexed, so a dialog in it was
  // painted within the bar's stacking context. The button that opened a dialog stays mounted, so Modal returns focus to it.
  const bar = <div ref={setEl} className="bulk-category-bar" role="region" aria-label={label} style={{ top }}>
    {selected.length > 0 && <span>{selected.length} נבחרו · <span className="mono">{formatCurrency(sum)}</span></span>}
    {blocked && blocked.count > 0 && <span className="bulk-category-note" role="note">{blocked.count} מהנבחרות לא יקבלו קטגוריה: {blocked.reason}</span>}
    {incomes ? <>
      <CategoryPicker label="שיוך לקטגוריה" type="income" categories={categories} value={categoryId} onChange={setCategoryId} />
      <Button onClick={applyIncomes} disabled={!selected.length}>שיוך {selected.length} נבחרים</Button>
    </> : selected.length > 0 && <Button onClick={() => setDialog(true)}>שיוך {selected.length} נבחרים לקטגוריה…</Button>}
    {last && <span className="bulk-category-done" role="status">שויכו {last.assigned} תנועות. <Button size="sm" variant="outline" onClick={undo}>ביטול השיוך</Button></span>}
  </div>;
  return <>
    {slot ? createPortal(bar, slot) : bar}
    {confirm.dialog}
    {!incomes && <AssignCategoryDialog open={dialog} items={items} categories={categories} onClose={() => setDialog(false)}
      onDone={(batchId, assigned) => { setDialog(false);setLast({ batchId, assigned });toast.success(`שויכו ${assigned} תנועות`);onDone(); }} />}
  </>;
}
