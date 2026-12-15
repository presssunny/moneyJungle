export type Scenario = "complete" | "partial" | "unknown" | "empty" | "error" | "viewer";
export type Role = "ADMIN" | "USER" | "VIEWER";
export type ThemeId = "dark-luxury" | "forest" | "light" | "neon-purple" | "ocean" | "red-cyan" | "rose-gold" | "sunset";
export interface Month { y: number; m: number }
export type Certainty = "verified" | "partial" | "to_date" | "unknown" | "estimated" | "projected" | "alert";
export type BudgetStatus = "within" | "near" | "full" | "overrun" | "unknown" | "no_budget" | "zero" | "partial";
export type Direction = "income" | "expense" | "transfer";
/** The one vocabulary of budget tones; budgetTone() in components/tone.ts is its only interpreter. */
export type ToneStatus = "ok" | "near" | "full" | "over" | "zero_budget" | "no_budget" | "unknown" | "actual_zero" | "partial";

export const THEMES: { id: ThemeId; label: string }[] = [
  { id: "neon-purple", label: "סגול ניאון" },
  { id: "dark-luxury", label: "כהה יוקרתי" },
  { id: "forest", label: "יער לילה" },
  { id: "light", label: "יום בהיר" },
  { id: "ocean", label: "עומק האוקיינוס" },
  { id: "red-cyan", label: "אדום / ציאן" },
  { id: "rose-gold", label: "ורד־זהב" },
  { id: "sunset", label: "שקיעה" },
];

export const SCENARIOS: { id: Scenario; label: string; hint: string }[] = [
  { id: "complete", label: "מלא", hint: "כל המקורות מאומתים" },
  { id: "partial", label: "חלקי", hint: "חלק מהמקורות חסרים" },
  { id: "unknown", label: "לא ידוע", hint: "אין נתון, לא מוצג אפס" },
  { id: "empty", label: "ריק", hint: "עוד לא הועלה מידע" },
  { id: "error", label: "שגיאה", hint: "הטעינה נכשלה, עם ניסיון נוסף" },
  { id: "viewer", label: "צפייה בלבד", hint: "תפקיד צופה, ללא עריכה" },
];

export const ROLES: { id: Role; label: string }[] = [
  { id: "ADMIN", label: "מנהל/ת" },
  { id: "USER", label: "משתמש/ת" },
  { id: "VIEWER", label: "צפייה בלבד" },
];
