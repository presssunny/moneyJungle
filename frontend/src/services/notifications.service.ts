import { api } from "./api";

export type NotificationCertainty = "verified" | "user_reported" | "estimated" | "unknown";
export type NotificationState = "active" | "snoozed" | "dismissed" | "resolved";
export interface NotificationItem {
  id: number; type: string; title: string; message: string; severity: "info" | "warning" | "critical"; isRead: boolean; createdAt: string; evidenceKey: string | null;
  amount: number | null; certainty: NotificationCertainty | null; link: string | null; state: NotificationState; snoozedUntil: string | null;
}
export interface NotificationPreferences { version: 1; leadDays: number[]; paymentDay: boolean; minAmount: number; types: Partial<Record<string, boolean>> }
export interface NotificationCenter {
  asOf: string; alerts: NotificationItem[]; preferences: NotificationPreferences;
  counts: { total: number; unread: number; critical: number; warning: number; info: number };
}

export const TYPE_LABELS: Record<string, string> = {
  card_debit_upcoming: "חיוב כרטיס קרוב", fixed_repayment_upcoming: "החזר קבוע קרוב", loan_installment_upcoming: "תשלום הלוואה קרוב", loan_installment_unverified: "תשלום הלוואה לא אומת",
  card_repayment_unmatched: "תשלום כרטיס לא משויך", loan_repayment_unmatched: "תשלום הלוואה לא משויך", payment_reminder: "תזכורת תשלום", bank_pending_review: "ממתין לסיווג",
  card_billing_unknown: "מודל חיוב לא ידוע", card_billing_outdated: "נתוני חיוב ישנים", card_identity_ambiguous: "זהות כרטיס לא ברורה", card_high_utilization: "ניצול מסגרת גבוה",
  card_financing_increase: "עלות מימון עלתה", balance_insufficient: "יתרה לא מספיקה", budget_overrun: "חריגת תקציב", high_credit_charge: "חיוב גבוה", duplicate_transaction: "כפילות אפשרית", upcoming_payment: "יום עמוס",
  balance_drop: "הוצאות מעל הכנסות", uncategorized_expense: "ללא קטגוריה", expensive_loan: "הלוואה יקרה",
};
export const STATE_LABELS: Record<NotificationState, string> = { active: "פעילה", snoozed: "נדחתה", dismissed: "הוסתרה", resolved: "נפתרה" };

export async function getNotifications(params: { includeHidden?: boolean } = {}): Promise<NotificationCenter> {
  return (await api.get<NotificationCenter>("/alerts", { params: params.includeHidden ? { includeHidden: "1" } : {} })).data;
}
export async function setRead(id: number, read: boolean) { await api.post("/alerts/read", { id, read }); }
export async function readAll() { await api.patch("/alerts/read-all"); }
export async function dismiss(id: number) { await api.post("/alerts/dismiss", { id, confirm: true }); }
export async function snooze(id: number, until: string) { await api.post("/alerts/snooze", { id, until, confirm: true }); }
export async function savePreferences(prefs: NotificationPreferences) { return (await api.put<NotificationPreferences>("/alerts/preferences", prefs)).data; }
