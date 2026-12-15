import type { ReactNode } from "react";
import { RowActions, type RowAction } from "../components/ActionMenu";

export interface Column<T> { key: string; header: string; render: (row: T) => ReactNode; num?: boolean; /** hidden on tablet (<1200) */ wide?: boolean }

interface Props<T> {
  rows: T[];
  rowKey: (row: T) => string | number;
  columns: Column<T>[];
  /** Phone card: title, meta line and trailing amount. */
  card: (row: T) => { title: ReactNode; meta: ReactNode; amount: ReactNode };
  actions?: (row: T) => RowAction[];
  onOpen?: (row: T) => void;
  openLabel?: string;
  selection?: { isOn: (row: T) => boolean; toggle: (row: T) => void; allOn: boolean; toggleAll: () => void };
  caption: string;
}

/** Desktop/tablet: dense table with numeric cells on the shared --num-align. Phone: row-cards with one overflow menu. */
export function DataTable<T>({ rows, rowKey, columns, card, actions, onOpen, openLabel = "פתיחה", selection, caption }: Props<T>) {
  return (
    <>
      <div className="pj-dt">
        <table className="pj-table">
          <caption className="pj-sr">{caption}</caption>
          <thead>
            <tr>
              {selection && <th className="pj-selcol"><label className="pj-check"><input type="checkbox" checked={selection.allOn} onChange={selection.toggleAll} aria-label="בחירת כל השורות" /></label></th>}
              {columns.map((c) => <th key={c.key} className={`${c.num ? "pj-numcol" : ""} ${c.wide ? "pj-wide-only" : ""}`}>{c.header}</th>)}
              {(actions || onOpen) && <th className="pj-actcol"><span className="pj-sr">פעולות</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)} className={selection?.isOn(r) ? "pj-row-on" : ""}>
                {selection && <td className="pj-selcol"><label className="pj-check"><input type="checkbox" checked={selection.isOn(r)} onChange={() => selection.toggle(r)} aria-label="בחירת שורה" /></label></td>}
                {columns.map((c) => <td key={c.key} className={`${c.num ? "pj-numcol" : ""} ${c.wide ? "pj-wide-only" : ""}`}>{c.render(r)}</td>)}
                {(actions || onOpen) && (
                  <td className="pj-actcol">
                    {onOpen && <button type="button" className="pj-linkbtn" onClick={() => onOpen(r)}>{openLabel}</button>}
                    {actions && <RowActions actions={actions(r)} />}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="pj-rowcards">
        {rows.map((r) => {
          const c = card(r);
          return (
            <li key={rowKey(r)} className={`pj-rowcard ${selection?.isOn(r) ? "pj-row-on" : ""}`}>
              {selection && <label className="pj-check"><input type="checkbox" checked={selection.isOn(r)} onChange={() => selection.toggle(r)} aria-label="בחירת שורה" /></label>}
              <div className="pj-rowcard-main">
                <div className="pj-rowcard-title">{c.title}</div>
                <div className="pj-rowcard-meta">{c.meta}</div>
                {onOpen && <button type="button" className="pj-linkbtn" onClick={() => onOpen(r)}>{openLabel}</button>}
              </div>
              <div className="pj-rowcard-amount">{c.amount}</div>
              {actions && <RowActions actions={actions(r)} />}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function Pager({ from, to, total }: { from: number; to: number; total: number | null }) {
  return (
    <div className="pj-pager" role="navigation" aria-label="דפדוף">
      <span>{from}-{to} מתוך {total === null ? "לא ידוע" : total}</span>
      <span className="pj-pager-btns">
        <button type="button" className="pj-btn pj-btn-outline pj-btn-sm" disabled aria-disabled="true">הקודם</button>
        <button type="button" className="pj-btn pj-btn-outline pj-btn-sm" disabled aria-disabled="true">הבא</button>
      </span>
    </div>
  );
}
