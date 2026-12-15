import type { Certainty as SummaryCertainty } from "../../utils/certainty";

/**
 * How a commitment / event figure is known, as the server sends it
 * (journey EventCertainty: "verified" | "user_reported" | "estimated" | "unknown").
 * The browser never upgrades a level; it only maps the server's word to a display level.
 */
export type CertaintyDisplayLevel = "verified" | "reported" | "estimated" | "unknown";

/** Server certainty → display level. Anything unrecognised (or absent) is "unknown" — never "verified". */
export function certaintyLevel(c?: string | null): CertaintyDisplayLevel {
  switch (c) {
    case "verified":
      return "verified";
    case "user_reported":
      return "reported";
    case "estimated":
      return "estimated";
    default:
      return "unknown";
  }
}

/** The visible Hebrew word for each display level (always shown as text, never color alone). */
export const CERTAINTY_TEXT: Record<CertaintyDisplayLevel, string> = {
  verified: "מאומת",
  reported: "דיווח שלך",
  estimated: "הערכה",
  unknown: "לא ידוע",
};

/**
 * Banker UX2 entry condition (a) — SummaryCard's levels ("measured" | "scenario" | "unknown")
 * mapped to CertaintyChip levels:
 *
 *   "measured" → null       (NO chip). "measured" only means "not a scenario and not missing":
 *                            it covers ledger sums, rule-based figures and recorded entries, so it
 *                            is NEVER mapped to "verified". A caller that knows the figure comes
 *                            straight from a bank or card statement passes SummaryCard
 *                            `level="verified"` explicitly.
 *   "scenario" → "estimated"
 *   "unknown"  → "unknown"
 */
export function summaryCertaintyLevel(c: SummaryCertainty): "estimated" | "unknown" | null {
  if (c === "scenario") return "estimated";
  if (c === "unknown") return "unknown";
  return null;
}
