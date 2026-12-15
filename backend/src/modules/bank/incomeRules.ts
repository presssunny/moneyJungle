import { prisma } from "../../config/database";

/**
 * What money coming into a bank account is (M6, CLAUDE.md §5). Generic wording rules only — never a rule for one
 * person's payers. A suggestion is never applied to a row that already has a meaning: she decides.
 */
export const DEPOSIT_CLASSES = ["income", "pending", "loan_drawdown", "interest_refund", "internal_transfer", "reimbursement"] as const;
export type DepositClass = (typeof DEPOSIT_CLASSES)[number];
export { incomeTypes as INCOME_TYPES } from "../incomes/incomes.validation";
export const DECISION_PREFIX = "deposit-class:";
export interface DepositDecision { classification: DepositClass; incomeType: string | null }

export const CLASS_LABELS: Record<DepositClass, string> = {
  income: "הכנסה", pending: "ממתין לסיווג", loan_drawdown: "קבלת הלוואה", interest_refund: "החזר ריבית",
  internal_transfer: "העברה בין חשבונות", reimbursement: "החזר כספי",
};

export interface DepositSuggestion { classification: DepositClass; incomeType?: string; proven: boolean; reason: string }

/** Words that prove the purpose (proven) or only point at it (a suggestion she must confirm). */
export function suggestDeposit(description: string | null): DepositSuggestion {
  const d = (description ?? "").replace(/\s+/g, " ");
  if (/בטול\s*ח?\s*ריב|החזר\s*ריבית|זיכוי\s*ריבית|הטבה.*בריבית/.test(d)) return { classification: "interest_refund", proven: true, reason: "ביטול או החזר של ריבית — מקטין הוצאות מימון" };
  if (/ריבית\s*זכות/.test(d)) return { classification: "income", incomeType: "interest", proven: true, reason: "ריבית זכות על יתרה" };
  if (/הלוואה|קרן/.test(d)) return { classification: "loan_drawdown", proven: false, reason: "התיאור מזכיר הלוואה — כנראה קבלת הלוואה" };
  if (/כרטיסי\s*אשראי|ישראכרט|מקס\s*איט|לאומי\s*קארד|דיינרס/.test(d)) return { classification: "loan_drawdown", proven: false, reason: "כסף מחברת כרטיסי אשראי — לרוב הלוואה, ייתכן זיכוי" };
  if (/העברה\s*מחשבון|לחשבון\s*עו"?ש|בין\s*חשבונות|מחשבון\s*מעוקל/.test(d)) return { classification: "internal_transfer", proven: false, reason: "העברה בין חשבונות — ייתכן שהצד השני לא הועלה" };
  if (/קצב|ביטוח\s*לאומי|בטוח\s*לאומי|מזונות|נכות|אבטלה|הבטחת\s*הכנסה|מענק\s*עבודה/.test(d)) return { classification: "income", incomeType: "allowance", proven: true, reason: "קצבה או מענק" };
  if (/משכורת|שכר|משכ'|שכ"ע/.test(d)) return { classification: "income", incomeType: "salary", proven: true, reason: "משכורת" };
  if (/החזר\s*מס|זיכוי\s*מס/.test(d)) return { classification: "income", incomeType: "refund", proven: true, reason: "החזר מס" };
  if (/מזומן/.test(d)) return { classification: "pending", proven: false, reason: "הפקדת מזומן — המקור לא ידוע" };
  if (/שיק|צ'ק/.test(d)) return { classification: "income", incomeType: "business", proven: false, reason: "הפקדת שיק — ייתכן תשלום על עבודה" };
  return { classification: "pending", proven: false, reason: "התיאור לא מוכיח את מקור הכסף" };
}

/** Her decisions on incoming rows, by bank transaction id. A reverted decision ("auto") is history only. */
export async function loadDepositDecisions(userId: number) {
  const rows = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: DECISION_PREFIX } } });
  const out = new Map<number, DepositDecision>();
  for (const r of rows) {
    if (!(DEPOSIT_CLASSES as readonly string[]).includes(r.decision)) continue;
    out.set(Number(r.eventKey.slice(DECISION_PREFIX.length)), { classification: r.decision as DepositClass, incomeType: r.note.startsWith("type:") ? r.note.slice(5) || null : null });
  }
  return out;
}
