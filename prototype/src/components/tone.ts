import type { BudgetStatus, ToneStatus } from "../types";

export interface Tone {
  id: ToneStatus;
  label: string;
  icon: string;
  /** Chip colour family (the certainty tokens the --status-* variables alias). */
  cls: "verified" | "partial" | "alert" | "missing";
  /** Only "ok" and "actual_zero" may read as confirmed success; partial coverage never produces them. */
  success: boolean;
}

const TONES: Record<ToneStatus, Omit<Tone, "id">> = {
  ok: { label: "בתוך התקציב", icon: "check-circle", cls: "verified", success: true },
  near: { label: "קרוב למגבלה", icon: "alert", cls: "partial", success: false },
  full: { label: "מנוצל במלואו", icon: "target", cls: "partial", success: false },
  over: { label: "חריגה", icon: "alert", cls: "alert", success: false },
  zero_budget: { label: "תקציב אפס, אין הוצאה", icon: "info", cls: "missing", success: false },
  no_budget: { label: "אין תקציב", icon: "info", cls: "missing", success: false },
  unknown: { label: "לא ידוע", icon: "help-circle", cls: "missing", success: false },
  actual_zero: { label: "הוצאה בפועל ₪0", icon: "check-circle", cls: "verified", success: true },
  partial: { label: "חלקי: עד כה", icon: "circle-half", cls: "partial", success: false },
};

/** The single interpreter of a tone: colours come from the --status-* tokens through the [data-tone] attribute. */
export function budgetTone(status: ToneStatus): Tone {
  return { id: status, ...TONES[status] };
}

/** Category or whole-budget status plus its exact spending -> tone. An actual zero is a fact, so it keeps its own tone. */
export function toneStatusOf(c: { status: BudgetStatus; spentCents: number | null }): ToneStatus {
  switch (c.status) {
    case "within": return c.spentCents === 0 ? "actual_zero" : "ok";
    case "near": return "near";
    case "full": return "full";
    case "overrun": return "over";
    case "zero": return (c.spentCents ?? 0) > 0 ? "over" : "zero_budget";
    case "no_budget": return "no_budget";
    case "unknown": return "unknown";
    case "partial": return "partial";
  }
}
