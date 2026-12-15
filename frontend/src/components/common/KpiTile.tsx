import type { ReactNode } from "react";
import { CertaintyChip, type CertaintyLevel } from "./CertaintyChip";
import { Icon } from "./Icon";

interface KpiTileProps {
  label: ReactNode;
  /** Usually a <MoneyValue/>; any node is accepted. */
  value: ReactNode;
  sub?: ReactNode;
  /** Shown as a CertaintyChip under the value; "unknown" also outlines the tile. */
  certainty?: CertaintyLevel;
  icon?: string;
  /** Makes the whole tile a button (e.g. a KPI that applies a filter). */
  onClick?: () => void;
  className?: string;
}

/**
 * A key figure tile. Same look as SummaryCard (both styled together in
 * design-system.css), built from phrasing elements so it is valid inside a button.
 */
export function KpiTile({ label, value, sub, certainty, icon, onClick, className = "" }: KpiTileProps) {
  const classes = ["kpi-tile", onClick ? "kpi-tile-clickable" : "", certainty === "unknown" ? "kpi-tile-unknown" : "", className]
    .filter(Boolean)
    .join(" ");
  const body = (
    <>
      <span className="kpi-tile-label">
        {icon && <Icon name={icon} size={18} />}
        {label}
      </span>
      <span className="kpi-tile-value">{value}</span>
      {certainty && (
        <span className="kpi-tile-certainty">
          <CertaintyChip level={certainty} />
        </span>
      )}
      {sub && <span className="kpi-tile-sub">{sub}</span>}
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={classes} onClick={onClick}>
        {body}
      </button>
    );
  }
  return <div className={classes}>{body}</div>;
}
