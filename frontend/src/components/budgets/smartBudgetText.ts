import type { BudgetRecommendation, ChargeMatchKind, ExcludedRow, MonthQualityReason, MonthQualityState, PlanAction, SuggestionGroup } from "../../types/models";

/** Hebrew wording for the smart budget. Labels only — every number comes from the server. */

export const MONTH_STATE_LABEL: Record<MonthQualityState, string> = {
  complete: "שלם",
  provisional: "חלקי",
  unknown: "לא ידוע",
};

export const REASON_LABEL: Record<MonthQualityReason, string> = {
  no_statement: "אין דף בנק לחודש",
  account_partial: "דף הבנק מכסה רק חלק מהחודש",
  account_untracked: "יש חשבון בנק בלי דף לחודש הזה",
  card_partial: "פירוט הכרטיס מכסה רק חלק מהחודש",
  card_untracked: "כרטיס אשראי בלי פירוט לחודש הזה",
  pending_outgoing: "תנועות יוצאות שממתינות לסיווג",
  pending_income: "הכנסות שממתינות לסיווג",
  unitemized_card: "חיובי אשראי בבנק בלי פירוט",
  suspected_duplicate_card: "חשד לספירה כפולה של חיוב אשראי",
  ssot_mismatch: "אי-התאמה בין מקורות הנתונים",
};

export const GROUP_LABEL: Record<SuggestionGroup, string> = {
  spending: "הוצאה שוטפת",
  financing: "מימון",
  savings: "חיסכון",
  loan_interest: "ריבית הלוואות",
  unitemized_card: "חיובי אשראי ללא פירוט",
  uncategorized: "ללא קטגוריה",
};

/** Why a group is shown but never budgeted. */
export const UNBUDGETED_HINT: Partial<Record<SuggestionGroup, string>> = {
  unitemized_card: "חיובי כרטיס שהבנק רשם בלי פירוט: הסכום ידוע, הקטגוריות לא. ייבוא פירוט הכרטיס יחלק אותם לקטגוריות.",
  uncategorized: "הוצאות בלי קטגוריה. אחרי סיווג הן ייכנסו להמלצה של הקטגוריה שלהן.",
  loan_interest: "ריבית בתוך תשלומי ההלוואות. היא כבר חלק מהתחייבויות ההלוואות ולכן לא מתוקצבת שוב.",
};

export const ACTION_LABEL: Record<PlanAction, string> = {
  create: "תקציב חדש",
  update: "עדכון",
  unchanged: "ללא שינוי",
  keep_manual: "ידני — נשמר",
  overwrite_manual: "מחליף תקציב ידני",
  locked: "נעול",
};

export const MATCH_LABEL: Record<ChargeMatchKind, string> = {
  exact: "התאמה מדויקת",
  partial: "התאמה חלקית",
  ambiguous: "עמום — לבדיקה ידנית",
  unmatched: "ללא התאמה",
};

export function trendLabel(r: BudgetRecommendation): string {
  const pct = r.trendPct === null ? "" : ` ${Math.abs(Math.round(r.trendPct))}%`;
  if (r.trend === "up") return `↑ עלייה${pct}`;
  if (r.trend === "down") return `↓ ירידה${pct}`;
  if (r.trend === "stable") return "יציב";
  return "אין מגמה";
}

/** Stable key of an excluded history row (`expense:12`), as the suggestions API expects it. */
export const excludedKey = (r: ExcludedRow) => `${r.kind}:${r.id}`;

/** `YYYY-MM` + n months, for the month pickers only. */
export function addMonths(monthKey: string, n: number): string {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Last calendar day of a `YYYY-MM`, for ledger ranges. */
export function monthEnd(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
