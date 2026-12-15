import type { ReactNode } from "react";
import { Icon } from "../common/Icon";
import { UncertaintyBadge } from "../common/UncertaintyBadge";
import { CertaintyChip, type CertaintyLevel } from "../common/CertaintyChip";
import { certaintyAriaLabel, certaintyValue, type Certainty } from "../../utils/certainty";

interface SummaryCardProps {
  label: string;
  value: string;
  /** UX2 proposals: richer markup for a measured value with the same text (e.g. KnownSumText). The aria-label still reads `value`. */
  display?: ReactNode;
  tone?: "default" | "success" | "danger" | "warning" | "primary";
  sub?: string;
  size?: "default" | "hero";
  /** Visually emphasise this card (used for the "safe to spend today" headline metric). */
  accent?: boolean;
  icon?: string;
  /**
   * How sure we are of `value` (IA §1.2). "scenario" brackets the number and
   * drops its colour; "unknown" replaces it with "—" — never with 0, and never
   * in green/red, because unknown is neither good nor bad.
   */
  certainty?: Certainty;
  /** Turns the card into a button — used by KPIs that apply a filter on click. */
  onClick?: () => void;
  /** Extra line under the value, e.g. "3 חודשים דורשים בדיקה". */
  footnote?: string;
  /**
   * UX2: an explicit CertaintyChip level, shown instead of the scenario/unknown badge.
   * Mapping from `certainty` (Banker condition a; summaryCertaintyLevel in common/certainty.ts):
   * "scenario" → "estimated", "unknown" → "unknown", "measured" → no chip. "measured" is NEVER
   * turned into "verified" automatically — pass level="verified" only for a figure that comes
   * straight from a bank or card statement.
   */
  level?: CertaintyLevel;
}

export function SummaryCard({
  label,
  value,
  tone = "default",
  sub,
  size = "default",
  accent,
  icon,
  certainty = "measured",
  onClick,
  footnote,
  level,
  display,
}: SummaryCardProps) {
  // An uncertain number must not carry a good/bad colour signal.
  const effectiveTone = certainty === "measured" ? tone : "default";
  const shownValue = certaintyValue(certainty, value);

  const classes = [
    "summary-card",
    size === "hero" ? "summary-card-hero" : "",
    accent ? "summary-card-accent" : "",
    certainty === "unknown" ? "state-unknown" : "",
    certainty === "scenario" ? "state-scenario" : "",
    onClick ? "summary-card-clickable" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const body = (
    <>
      <div className="summary-card-label">
        {icon && <Icon name={icon} size={18}/>}
        {label}
      </div>
      <div
        className={`summary-card-value mono tone-${effectiveTone}`}
        aria-label={certaintyAriaLabel(certainty, label, value)}
      >
        {display !== undefined && certainty === "measured" ? display : shownValue}
      </div>
      {level ? <CertaintyChip level={level} /> : certainty !== "measured" && <UncertaintyBadge level={certainty} />}
      {sub && <div className="summary-card-sub">{sub}</div>}
      {footnote && <div className="summary-card-footnote">{footnote}</div>}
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
