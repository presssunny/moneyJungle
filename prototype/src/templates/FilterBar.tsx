import { useState, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import { Overlay } from "../components/Overlay";
import { Button } from "../components/ui";

export interface FilterChip { label: string; onRemove: () => void }

/** Desktop: inline controls. Phone: search plus a "מסננים (N)" button that opens a sheet. Active filters stay visible as removable chips. */
export function FilterBar({ search, onSearch, chips, onClear, children }: { search: string; onSearch: (v: string) => void; chips: FilterChip[]; onClear: () => void; children: ReactNode }) {
  const [sheet, setSheet] = useState(false);
  return (
    <div className="pj-filterbar">
      <div className="pj-filter-row">
        <label className="pj-search">
          <Icon name="search" size={18} />
          <input type="search" value={search} placeholder="חיפוש תנועה, בית עסק או קטגוריה" aria-label="חיפוש תנועות" onChange={(e) => onSearch(e.target.value)} />
        </label>
        <div className="pj-filter-inline">{children}</div>
        <Button className="pj-filter-phone" icon="filter" onClick={() => setSheet(true)}>מסננים{chips.length > 0 ? ` (${chips.length})` : ""}</Button>
      </div>
      {chips.length > 0 && (
        <div className="pj-chiprow" aria-label="מסננים פעילים">
          {chips.map((c) => (
            <button key={c.label} type="button" className="pj-filterchip" onClick={c.onRemove} aria-label={`הסרת מסנן: ${c.label}`}>{c.label}<Icon name="close" size={14} /></button>
          ))}
          <button type="button" className="pj-linkbtn" onClick={onClear}>ניקוי מסננים</button>
        </div>
      )}
      {sheet && <Overlay title="מסננים" variant="sheet" onClose={() => setSheet(false)} footer={<Button variant="primary" onClick={() => setSheet(false)}>הצגת התוצאות</Button>}><div className="pj-form">{children}</div></Overlay>}
    </div>
  );
}
