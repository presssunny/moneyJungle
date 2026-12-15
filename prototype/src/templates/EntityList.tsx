import type { ReactNode } from "react";
import { RowActions, type RowAction } from "../components/ActionMenu";

export interface EntityItem { id: string; title: ReactNode; meta?: ReactNode; trailing?: ReactNode; badges?: ReactNode }

/** Actions matrix (02 §O): each entity passes exactly the actions the product supports. */
export function EntityList({ items, actions, label }: { items: EntityItem[]; actions?: (item: EntityItem) => RowAction[]; label: string }) {
  return (
    <ul className="pj-entities" aria-label={label}>
      {items.map((it) => (
        <li key={it.id} className="pj-entity">
          <div className="pj-entity-main">
            <div className="pj-entity-title">{it.title}{it.badges}</div>
            {it.meta && <div className="pj-entity-meta">{it.meta}</div>}
          </div>
          {it.trailing && <div className="pj-entity-trailing">{it.trailing}</div>}
          {actions && <RowActions actions={actions(it)} />}
        </li>
      ))}
    </ul>
  );
}
