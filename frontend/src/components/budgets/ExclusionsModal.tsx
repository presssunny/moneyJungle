import { useEffect, useState } from "react";
import { apiErrorMessage } from "../../services/api";
import { listExpenseLedger } from "../../services/finance.service";
import type { Expense, ExcludedRow } from "../../types/models";
import { formatCurrency, formatDate } from "../../utils/format";
import { Button } from "../common/Button";
import { ErrorMessage } from "../common/ErrorMessage";
import { Modal } from "../common/Modal";
import { excludedKey, monthEnd } from "./smartBudgetText";

export interface ExcludedInfo extends ExcludedRow {
  label: string;
  amount: number;
  date: string;
  categoryId: number;
}

const refOf = (e: Expense): ExcludedRow => ({ kind: e.source === "credit" ? "credit" : "expense", id: e.id });

interface Props {
  open: boolean;
  category: { id: number; name: string } | null;
  basisFrom: string;
  basisTo: string;
  excluded: ExcludedInfo[];
  onClose: () => void;
  onSave: (categoryId: number, rows: ExcludedInfo[]) => void;
}

/**
 * The category's transactions in the basis period, from the same ledger the expenses tab reads. She picks the
 * one-off ones to leave out of the history; the server recomputes the advice without them. Nothing is changed or
 * deleted — the transactions stay exactly as they are everywhere else.
 */
export function ExclusionsModal({ open, category, basisFrom, basisTo, excluded, onClose, onSave }: Props) {
  const [items, setItems] = useState<Expense[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open || !category) return;
    setItems([]);
    setPage(1);
    setChosen(new Set(excluded.filter((r) => r.categoryId === category.id).map(excludedKey)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, category?.id]);

  useEffect(() => {
    if (!open || !category) return;
    let alive = true;
    setLoading(true);
    setError("");
    listExpenseLedger(`${basisTo}`, { category: String(category.id), from: `${basisFrom}-01`, to: monthEnd(basisTo), pageSize: "100" }, page)
      .then((res) => {
        if (!alive) return;
        setItems((prev) => (page === 1 ? res.items : [...prev, ...res.items]));
        setHasMore(res.page * res.pageSize < res.filteredCount);
      })
      .catch((err: unknown) => alive && setError(apiErrorMessage(err, "לא הצלחנו לטעון את התנועות")))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [open, category, basisFrom, basisTo, page]);

  function toggle(e: Expense) {
    const key = excludedKey(refOf(e));
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function save() {
    if (!category) return;
    const known = new Map(excluded.map((r) => [excludedKey(r), r]));
    const rows: ExcludedInfo[] = [];
    for (const key of chosen) {
      const e = items.find((x) => excludedKey(refOf(x)) === key);
      if (e) rows.push({ ...refOf(e), label: e.businessName ?? e.description ?? "ללא תיאור", amount: Number(e.amount), date: e.expenseDate, categoryId: category.id });
      else {
        const prior = known.get(key);
        if (prior) rows.push(prior);
      }
    }
    onSave(category.id, rows);
  }

  return (
    <Modal
      title={category ? `החרגת תנועות · ${category.name}` : "החרגת תנועות"}
      open={open}
      onClose={onClose}
      size="wide"
      footer={
        <div className="modal-actions">
          <Button onClick={save} disabled={!category}>שמירה וחישוב מחדש</Button>
          <Button variant="ghost" onClick={onClose}>ביטול</Button>
        </div>
      }
    >
      <p className="text-muted sb-modal-lead">
        סמני תנועות חד-פעמיות שלא צריכות להשפיע על ההמלצה. ההחרגה חלה רק על החישוב כאן — התנועות עצמן לא משתנות.
      </p>
      {error && <ErrorMessage message={error} />}
      {items.length === 0 && !loading && !error && <p className="text-muted">אין תנועות בקטגוריה הזו בתקופת הבסיס.</p>}
      {items.length > 0 && (
        <ul className="sb-exclude-list" aria-label="תנועות בתקופת הבסיס">
          {items.map((e) => {
            const key = excludedKey(refOf(e));
            const id = `sb-ex-${key}`;
            return (
              <li key={key} className={chosen.has(key) ? "is-excluded" : ""}>
                <input id={id} type="checkbox" checked={chosen.has(key)} onChange={() => toggle(e)} />
                <label htmlFor={id}>
                  <span className="sb-exclude-name">{e.businessName ?? e.description ?? "ללא תיאור"}</span>
                  <span className="text-muted">{formatDate(e.expenseDate)}{e.source === "credit" ? " · אשראי" : ""}</span>
                </label>
                <span className="mono">{formatCurrency(Number(e.amount), { exact: true })}</span>
              </li>
            );
          })}
        </ul>
      )}
      {loading && <p className="text-muted" role="status">טוען תנועות…</p>}
      {hasMore && !loading && (
        <Button variant="outline" size="sm" onClick={() => setPage((p) => p + 1)}>
          הצגת תנועות נוספות
        </Button>
      )}
      <p className="text-muted" role="status">{chosen.size > 0 ? `${chosen.size} תנועות יוחרגו מהחישוב` : "לא נבחרו תנועות להחרגה"}</p>
    </Modal>
  );
}
