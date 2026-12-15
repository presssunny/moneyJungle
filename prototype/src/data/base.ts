import type { AccountCoverage, CoverageStates, Agenda, ActivityItem, AlertItem, AssetRec, BankAccount, BudgetEntry, BudgetGroup, CardInfo, CategoryDef, ConnectionRec, Customer, DocItem, Evidence, EvidenceKind, FamilyMember, GoalRec, Loan, PayMethod, PlanRecord, Recurring, ReviewItem, Rule, Subscription } from "./types";

export const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  standing_order: "הוראת קבע",
  loan_schedule: "לוח סילוקין",
  contract: "חוזה או פוליסה",
  user_set: "סימון שלך",
  recurring_confirmed: "חיוב חוזר שאושר",
};

export const BUDGET_GROUPS: { id: BudgetGroup; title: string; note: string }[] = [
  { id: "fixed", title: "קבועות", note: "יש ראיה מאומתת לסכום קבוע: הוראת קבע, חוזה, לוח סילוקין או חיוב חוזר שאישרת." },
  { id: "variable", title: "משתנות", note: "סימנת בעצמך שהסכום משתנה." },
  { id: "periodic", title: "תקופתיות", note: "חיובים שמגיעים פעם בכמה חודשים, עם ראיה מאומתת." },
  { id: "unclassified", title: "לא מסווגות", note: "אין עדיין ראיה מאומתת. חוסר סיווג אינו הוכחה להוצאה משתנה." },
];

const ev = (kind: EvidenceKind, verified: boolean, source: string): Evidence => ({ kind, verified, source });

// Invented merchants and amounts. Nothing here comes from a real account.
export const CATEGORY_DEFS: CategoryDef[] = [
  { id: "rent", name: "שכר דירה", icon: "🏠", group: "fixed", evidence: ev("standing_order", true, "הוראת קבע לבעל הדירה, ב־1 לחודש"), kind: "expense", base: 4800, histAvg: 4800, histMonths: 6, recommended: 4800 },
  { id: "electricity", name: "חשמל", icon: "⚡", group: "fixed", evidence: ev("recurring_confirmed", false, "זוהה חיוב חוזר בסכום משתנה, עוד לא אושר"), kind: "expense", base: 438, histAvg: 412, histMonths: 6, recommended: 440 },
  { id: "water", name: "מים", icon: "💧", group: "fixed", evidence: ev("recurring_confirmed", false, "זוהה חיוב חוזר, עוד לא אושר"), kind: "expense", base: 120, histAvg: 118, histMonths: 6, recommended: 125 },
  { id: "arnona", name: "ארנונה", icon: "🏛️", group: "fixed", evidence: ev("standing_order", true, "הוראת קבע לעירייה"), kind: "expense", base: 690, histAvg: 690, histMonths: 6, recommended: 690 },
  { id: "comms", name: "תקשורת (סלולר ואינטרנט)", icon: "📶", group: "fixed", evidence: ev("recurring_confirmed", true, "אישרת את החיוב החוזר בנובמבר"), kind: "expense", base: 260, histAvg: 262, histMonths: 6, recommended: 265 },
  { id: "insurance", name: "ביטוחים", icon: "🛡️", group: "fixed", evidence: ev("contract", true, "פוליסת ביטוח רכב שהועלתה"), kind: "expense", base: 520, histAvg: 520, histMonths: 6, recommended: 520 },
  { id: "subs", name: "מנויים", icon: "📺", group: "fixed", evidence: ev("recurring_confirmed", true, "אישרת שלושה מנויים פעילים"), kind: "expense", base: 95, histAvg: 92, histMonths: 3, recommended: 95 },
  { id: "edu", name: "חינוך וחוגים", icon: "🎓", group: "fixed", evidence: ev("contract", true, "הסכם הרשמה לגן ילדים"), kind: "expense", base: 1800, histAvg: 1800, histMonths: 6, recommended: 1800 },
  { id: "interest", name: "ריבית הלוואות", icon: "🏦", group: "fixed", evidence: ev("loan_schedule", true, "לוח סילוקין של הלוואת הרכב"), kind: "expense", financing: true, base: 140, histAvg: 146, histMonths: 6, recommended: null },
  { id: "groceries", name: "מכולת וסופר", icon: "🛒", group: "variable", evidence: ev("user_set", true, "סימנת בעצמך שהקטגוריה משתנה"), kind: "expense", base: 2840, histAvg: 3010, histMonths: 6, recommended: 3100 },
  { id: "fuel", name: "דלק ותחבורה", icon: "⛽", group: "variable", evidence: ev("user_set", true, "סימנת בעצמך שהקטגוריה משתנה"), kind: "expense", base: 1310, histAvg: 1190, histMonths: 6, recommended: 1250 },
  { id: "dining", name: "מסעדות וקפה", icon: "☕", group: "variable", evidence: null, kind: "expense", base: 760, histAvg: 820, histMonths: 6, recommended: 850 },
  { id: "fun", name: "בילויים ופנאי", icon: "🎬", group: "variable", evidence: null, kind: "expense", base: 410, histAvg: 480, histMonths: 6, recommended: 500 },
  { id: "health", name: "בריאות", icon: "🩺", group: "variable", evidence: ev("recurring_confirmed", false, "נראה חוזר, ממתין לאישור שלך"), kind: "expense", base: 230, histAvg: 310, histMonths: 6, recommended: 350 },
  { id: "clothes", name: "ביגוד והנעלה", icon: "👕", group: "variable", evidence: null, kind: "expense", base: 980, histAvg: 620, histMonths: 5, recommended: 700 },
  { id: "home", name: "משק בית", icon: "🧽", group: "variable", evidence: null, kind: "expense", base: 640, histAvg: 590, histMonths: 6, recommended: 600 },
  { id: "gifts", name: "מתנות", icon: "🎁", group: "variable", evidence: null, kind: "expense", base: 120, histAvg: 140, histMonths: 4, recommended: null },
  { id: "carextra", name: "אחזקת רכב", icon: "🔧", group: "variable", evidence: null, kind: "expense", flat: true, base: 1999, histAvg: null, histMonths: 0, recommended: null },
  { id: "therapy", name: "טיפולים פרטיים", icon: "💆", group: "variable", evidence: null, kind: "expense", flat: true, base: 400, histAvg: null, histMonths: 0, recommended: null },
  { id: "repairs", name: "שיפוצים קטנים", icon: "🛠️", group: "variable", evidence: null, kind: "expense", flat: true, since: "2026-12", base: 1000.01, histAvg: null, histMonths: 0, recommended: null },
  { id: "charity", name: "תרומות", icon: "🤝", group: "variable", evidence: null, kind: "expense", base: 0, histAvg: null, histMonths: 0, recommended: null },
  { id: "fines", name: "קנסות ואגרות", icon: "🧾", group: "variable", evidence: null, kind: "expense", base: 0, histAvg: null, histMonths: 0, recommended: null },
  { id: "p_home_ins", name: "ביטוח שנתי לדירה", icon: "🏡", group: "periodic", evidence: ev("contract", true, "פוליסה שנתית שהועלתה"), kind: "expense", base: 0, histAvg: null, histMonths: 12, recommended: null, periodic: { amount: 1450, dueMonth: 3 } },
  { id: "p_vehicle", name: "טסט ואגרת רישוי לרכב", icon: "🚗", group: "periodic", evidence: ev("user_set", true, "הגדרת תזכורת שנתית"), kind: "expense", base: 0, histAvg: null, histMonths: 12, recommended: null, periodic: { amount: 1100, dueMonth: 8 } },
  { id: "p_renewal", name: "חידוש מנוי שנתי", icon: "🔁", group: "periodic", evidence: ev("contract", true, "מנוי שנתי שהועלה"), kind: "expense", base: 0, histAvg: null, histMonths: 12, recommended: null, periodic: { amount: 480, dueMonth: 12 } },
  { id: "salary", name: "משכורת", icon: "💼", group: "fixed", evidence: null, kind: "income", base: 0, histAvg: null, histMonths: 0, recommended: null },
  { id: "other_income", name: "הכנסה אחרת", icon: "➕", group: "variable", evidence: null, kind: "income", base: 0, histAvg: null, histMonths: 0, recommended: null },
];

export const INCOME_CATEGORIES = [{ id: "salary", name: "משכורת" }, { id: "other_income", name: "הכנסה אחרת" }];

export const MERCHANTS: Record<string, string[]> = {
  groceries: ["סופר הפינה", "שוק הכרמל", "מינימרקט שלום"], fuel: ["תחנת דלק צפון", "חניון העיר", "כרטיס רב־קו"], dining: ["קפה רחוב 7", "מסעדת הים", "פיצה בכיכר"],
  fun: ["קולנוע סיטי", "משחקי ילדים"], health: ["מרפאת השרון", "בית מרקחת הדס"], clothes: ["חנות הבגדים של נועה", "נעלי הבית"], home: ["חנות הכלים", "ציוד לבית"], gifts: ["חנות המתנות"],
  electricity: ["חשבון חשמל"], water: ["חשבון מים"], arnona: ["עיריית הדוגמה, ארנונה"], comms: ["חבילת סלולר", "אינטרנט וטלוויזיה"], insurance: ["ביטוח רכב"],
  subs: ["Streamly", "מוזיקה לכולם", "אחסון ענן"], edu: ["גן ילדים, שכר לימוד"], rent: ["שכר דירה"], interest: ["ריבית הלוואת רכב"],
  p_home_ins: ["ביטוח שנתי לדירה"], p_vehicle: ["טסט שנתי לרכב"], p_renewal: ["חידוש מנוי שנתי"],
};
export const BANK_CATEGORIES = new Set(["rent", "electricity", "water", "arnona", "insurance", "edu", "interest", "comms"]);

/** December targets; earlier months start from the same set. */
export const SEED_BUDGET: Record<string, BudgetEntry> = {
  rent: { target: 4800, provenance: "ידני" }, electricity: { target: 450, provenance: "מהמלצה" }, water: { target: 130, provenance: "מהמלצה" }, arnona: { target: 700, provenance: "ידני" },
  comms: { target: 280, provenance: "מהמלצה" }, insurance: { target: 520, provenance: "ידני" }, subs: { target: 100, provenance: "ידני" }, edu: { target: 1800, provenance: "ידני" },
  groceries: { target: 3200, provenance: "ידני" }, fuel: { target: 1200, provenance: "מהמלצה" }, dining: { target: 900, provenance: "ידני" }, fun: { target: 600, provenance: "ידני" },
  health: { target: 500, provenance: "ידני" }, clothes: { target: 700, provenance: "מהמלצה" }, gifts: { target: 0, provenance: "ידני" },
  // Exact-cent edge cases: 1,999 of 2,000 is near (never full), 400 of 400 is full, 1,000.01 of 1,000 is an overrun, zero target without spending.
  carextra: { target: 2000, provenance: "ידני" }, therapy: { target: 400, provenance: "ידני" }, repairs: { target: 1000, provenance: "ידני" },
  charity: { target: 200, provenance: "ידני" }, fines: { target: 0, provenance: "ידני" },
};

export const SEED_RULES: Rule[] = [
  { id: "ru1", match: "contains", pattern: "סופר", categoryId: "groceries", own: true, seq: 1 },
  { id: "ru2", match: "exact", pattern: "תחנת דלק צפון", categoryId: "fuel", own: true, seq: 2 },
  { id: "ru3", match: "contains", pattern: "קפה", categoryId: "dining", own: true, seq: 3 },
  { id: "ru4", match: "contains", pattern: "חשמל", categoryId: "electricity", own: false, seq: 4 },
  { id: "ru5", match: "contains", pattern: "Streamly", categoryId: "subs", own: true, seq: 5 },
  { id: "ru6", match: "contains", pattern: "פארם", categoryId: "health", own: true, seq: 6 },
  { id: "ru7", match: "contains", pattern: "ארנונה", categoryId: "arnona", own: false, seq: 7 },
];

export const SEED_PLANS: PlanRecord[] = [
  { id: "p1", title: "תוכנית מבוססת 6 חודשים", meta: "הוחלה ב־01.12.2026 · 9 קטגוריות", source: "מהמלצה" },
  { id: "p2", title: "יעדים שהועתקו מנובמבר", meta: "הוחלה ב־01.11.2026 · 9 קטגוריות", source: "ידני" },
];
export const SEED_FAMILY: FamilyMember[] = [
  { id: "f1", name: "נועה לביא", relation: "בן/בת זוג", access: "ADMIN" },
  { id: "f2", name: "איתן לביא", relation: "ילד/ה", access: "VIEWER" },
];
export const SEED_METHODS: PayMethod[] = [{ id: "pm1", name: "מזומן", type: "cash" }, { id: "pm2", name: "ויזה 4821", type: "card" }, { id: "pm3", name: "העברה בנקאית", type: "bank" }];
export const SEED_CONNECTIONS: ConnectionRec[] = [{ id: "cn1", name: "בנק הדוגמה", status: "available" }, { id: "cn2", name: "כרטיס הדוגמה", status: "soon" }];

export const CARDS: CardInfo[] = [
  {
    id: "visa4821", issuer: "ויזה", last4: "4821", art: 0, nextAmount: 3412, nextAmountKind: "estimated", chargeDate: "02.01.2027",
    purchasesThrough: "14.12.2026", billingNote: "החיוב בבנק ב־2 לחודש. קניות עד ה־14 נכללות בחיוב הקרוב.",
    statements: [
      { id: "st-v-jan", period: "דצמבר 2026 (לחיוב 02.01)", amount: 3412, source: null, sourceName: null, status: null, landed: "אין פירוט כרטיס לחיוב הזה" },
      { id: "st-v-dec", period: "נובמבר 2026", amount: 3188, source: "file", sourceName: "ויזה-4821-נובמבר.pdf", status: "approved", landed: "נרשם לפי תאריך הקנייה: נובמבר 2026" },
      { id: "st-v-nov", period: "אוקטובר 2026", amount: 2975, source: "connection", sourceName: "חיבור: בנק הדוגמה", status: "approved", landed: "נרשם לפי תאריך הקנייה: אוקטובר 2026" },
    ],
  },
  {
    id: "mc7305", issuer: "מאסטרקארד", last4: "7305", art: 1, nextAmount: 1840, nextAmountKind: "verified", chargeDate: "10.01.2027",
    purchasesThrough: "09.12.2026", billingNote: "החיוב בבנק ב־10 לחודש.",
    statements: [
      { id: "st-m-dec", period: "נובמבר 2026", amount: 1722, source: "file", sourceName: "מאסטרקארד-7305-נובמבר.xlsx", status: "pending", landed: "ממתין לאישור, עוד לא נספר בסכומים" },
      { id: "st-m-nov", period: "אוקטובר 2026", amount: 1655, source: "file", sourceName: "מאסטרקארד-7305-אוקטובר.xlsx", status: "approved", landed: "נרשם לפי תאריך הקנייה: אוקטובר 2026" },
    ],
  },
  {
    id: "ax1196", issuer: "אמריקן אקספרס", last4: "1196", art: 2, nextAmount: 960, nextAmountKind: "partial", chargeDate: null,
    purchasesThrough: "לא ידוע", billingNote: "מועד החיוב עוד לא ידוע. אפשר להוסיף אותו בעריכת הכרטיס.",
    statements: [{ id: "st-a-dec", period: "נובמבר 2026", amount: 910, source: "file", sourceName: "אמקס-1196-נובמבר.pdf", status: "approved", landed: "נרשם לפי תאריך הקנייה: נובמבר 2026" }],
  },
];

export const BANKS: BankAccount[] = [
  { id: "b1", name: "עו״ש ראשי", last4: "5530", balance: 14250, asOf: "15.12.2026", stale: false },
  { id: "b2", name: "עו״ש משני", last4: "0914", balance: 3120, asOf: "02.12.2026", stale: true },
];

export const LOANS: Loan[] = [
  {
    id: "l1", name: "הלוואת רכב", lender: "בנק הדוגמה", remaining: 28400, monthly: 1150, rate: "4.9%", closed: false,
    schedule: [
      { n: 25, date: "05.01.2027", principal: 1010, interest: 140 }, { n: 26, date: "05.02.2027", principal: 1014, interest: 136 },
      { n: 27, date: "05.03.2027", principal: 1018, interest: 132 }, { n: 28, date: "05.04.2027", principal: 1022, interest: 128 },
      { n: 29, date: "05.05.2027", principal: 1026, interest: 124 }, { n: 30, date: "05.06.2027", principal: 1030, interest: 120 },
    ],
  },
  { id: "l2", name: "הלוואה צרכנית", lender: "מוסד אשראי לדוגמה", remaining: null, monthly: null, rate: "6.2%", closed: true, schedule: [] },
];

export const GOALS: GoalRec[] = [
  { id: "g1", name: "חופשה משפחתית", target: 12000, baseSaved: 7200, deposits: [] },
  { id: "g2", name: "רכב חדש", target: 80000, baseSaved: 28000, deposits: [] },
  { id: "g3", name: "קרן חירום", target: 30000, baseSaved: 22500, deposits: [] },
];

export const ASSETS: AssetRec[] = [
  { id: "a1", name: "קרן השתלמות", value: 48300, note: "לפי דוח מ־30.11.2026" },
  { id: "a2", name: "רכב משפחתי", value: 62000, note: "הערכת מחירון" },
  { id: "a3", name: "קרן פנסיה", value: null, note: "לא התקבל דוח עדכני" },
];

export const RECURRING: Recurring[] = [
  { id: "r1", name: "שכר דירה", amount: 4800, day: 1, account: "עו״ש ראשי" },
  { id: "r2", name: "ביטוח רכב", amount: 520, day: 5, account: "עו״ש ראשי" },
  { id: "r3", name: "חוג שחייה", amount: 380, day: 12, account: "ויזה 4821" },
  { id: "r4", name: "ארנונה", amount: 690, day: 15, account: "עו״ש ראשי" },
];

export const SUBS: Subscription[] = [
  { id: "s1", name: "Streamly", amount: 44.9, status: "active", since: "03.2025" },
  { id: "s2", name: "מוזיקה לכולם", amount: 19.9, status: "active", since: "11.2024" },
  { id: "s3", name: "אחסון ענן", amount: 9.9, status: "active", since: "06.2026" },
  { id: "s4", name: "מועדון כושר", amount: 129, status: "candidate", since: "זוהה ב־3 חודשים" },
  { id: "s5", name: "Newsly", amount: 29, status: "candidate", since: "זוהה ב־2 חודשים" },
];

export const ALERTS: AlertItem[] = [
  { id: "al2", title: "דוח כרטיס ממתין לאישור", text: "מאסטרקארד 7305, נובמבר. עד שיאושר הוא לא נספר.", when: "אתמול", tone: "partial", read: false },
  { id: "al3", title: "חיוב חוזר שזוהה", text: "זוהה חיוב קבוע חדש בסך דומה כבר 3 חודשים.", when: "13.12.2026", tone: "partial", read: true },
  { id: "al4", title: "הייבוא האחרון הושלם", text: "27 תנועות נוספו, 3 כפילויות נדחו.", when: "10.12.2026", tone: "verified", read: true },
];

export const ACTIVITY: ActivityItem[] = [
  { id: "ac1", when: "15.12.2026 08:40", who: "את", what: "אישרת ייבוא של דוח ויזה 4821" },
  { id: "ac2", when: "14.12.2026 21:05", who: "את", what: "שינית את יעד הדלק והתחבורה" },
  { id: "ac3", when: "13.12.2026 18:22", who: "המערכת", what: "זוהה חיוב קבוע חדש" },
  { id: "ac4", when: "12.12.2026 10:11", who: "את", what: "סיווגת 6 תנועות לקטגוריית מכולת" },
  { id: "ac5", when: "10.12.2026 19:30", who: "את", what: "הוספת תזכורת: תשלום ארנונה" },
  { id: "ac6", when: "09.12.2026 07:55", who: "המערכת", what: "נדחו 3 כפילויות בייבוא" },
  { id: "ac7", when: "05.12.2026 20:14", who: "את", what: "הוספת בן משפחה" },
  { id: "ac8", when: "01.12.2026 08:00", who: "את", what: "העתקת תקציב מנובמבר" },
];

export const DOCS: DocItem[] = [
  { id: "d1", name: "ויזה-4821-נובמבר.pdf", kind: "דוח כרטיס", added: "05.12.2026", rows: 64, landed: "נובמבר 2026" },
  { id: "d2", name: "עוש-5530-נובמבר.xlsx", kind: "דף חשבון", added: "04.12.2026", rows: 118, landed: "נובמבר 2026" },
  { id: "d3", name: "מאסטרקארד-7305-נובמבר.xlsx", kind: "דוח כרטיס", added: "11.12.2026", rows: 41, landed: "ממתין לאישור" },
  { id: "d4", name: "אמקס-1196-נובמבר.pdf", kind: "דוח כרטיס", added: "06.12.2026", rows: 22, landed: "נובמבר 2026" },
  { id: "d5", name: "עוש-5530-אוקטובר.xlsx", kind: "דף חשבון", added: "03.11.2026", rows: 109, landed: "אוקטובר 2026" },
];

export const REVIEW: ReviewItem[] = [
  { id: "rv1", title: "דוח מאסטרקארד 7305 ממתין לאישור", why: "עד האישור התנועות לא נספרות בסכומי ההוצאה.", blocking: true, to: "/imports" },
  { id: "rv2", title: "2 תנועות ללא קטגוריה", why: "הן נספרות בסך ההוצאות אך לא בקטגוריה.", blocking: false, to: "/transactions?tab=expenses&view=uncategorized" },
  { id: "rv3", title: "מועד חיוב חסר לכרטיס אמריקן אקספרס", why: "החיוב הקרוב לא יופיע ביומן.", blocking: false, to: "/accounts?tab=credit&card=ax1196" },
];

export const CUSTOMERS: Customer[] = [
  { id: 1, name: "משפחת לביא", email: "lavi@example.test", role: "USER", status: "active", records: 412, net: 6690, last: "15.12.2026" },
  { id: 2, name: "אריאל וגיל בן־עמי", email: "benami@example.test", role: "USER", status: "active", records: 268, net: 2310, last: "14.12.2026" },
  { id: 3, name: "משק בית כרמל", email: "carmel@example.test", role: "USER", status: "active", records: 97, net: null, last: "02.12.2026" },
  { id: 4, name: "דנה מזרחי", email: "mizrahi@example.test", role: "USER", status: "inactive", records: 12, net: 480, last: "11.08.2026" },
  { id: 5, name: "צוות תמיכה", email: "support@example.test", role: "ADMIN", status: "active", records: 0, net: null, last: null },
  { id: 6, name: "בודק צפייה", email: "viewer@example.test", role: "VIEWER", status: "active", records: 3, net: 120, last: "30.11.2026" },
];

export const INSIGHTS = [
  "הוצאות המכולת נמוכות מהיעד זה החודש השני ברציפות.",
  "חיוב הכרטיס הקרוב גבוה מהממוצע של השלושה חודשים האחרונים.",
];
export const ACHIEVEMENTS = [
  { id: "ach1", title: "שלושה חודשים ברצף בתוך התקציב הכללי", icon: "star" },
  { id: "ach2", title: "קרן החירום הגיעה ל־75%", icon: "flag" },
];

export const SEED_AGENDA: Agenda[] = [
  { id: "ag1", date: "01.01.2027", name: "שכר דירה", amount: 4800, kind: "verified", decided: false },
  { id: "ag2", date: "02.01.2027", name: "חיוב ויזה 4821", amount: 3412, kind: "estimated", decided: false },
  { id: "ag3", date: "05.01.2027", name: "ביטוח רכב", amount: 520, kind: "verified", decided: false },
  { id: "ag4", date: "10.01.2027", name: "חיוב מאסטרקארד 7305", amount: 1840, kind: "verified", decided: false },
  { id: "ag5", date: "12.12.2026", name: "חוג שחייה", amount: 380, kind: "verified", decided: true, decision: "שולם" },
  { id: "ag6", date: "05.12.2026", name: "ארנונה", amount: 690, kind: "verified", decided: true, decision: "נדחה לחודש הבא" },
];

/** Card cycles the synthetic bank debits are compared with in the (feature-gated) settlement preview. */
export const CYCLES: Record<string, { cardName: string; chargeDate: string; total: number; options: { id: string; desc: string; amount: number }[] }> = {
  "4821": { cardName: "ויזה 4821", chargeDate: "02.12.2026", total: 3188, options: [] },
  "7305": { cardName: "מאסטרקארד 7305", chargeDate: "10.12.2026", total: 1655, options: [
    { id: "ex1", desc: "תשלום ללא מועד חיוב: חנות הרהיטים", amount: 40 },
    { id: "ex2", desc: "תשלום ללא מועד חיוב: מכון הכושר", amount: 27 },
    { id: "ex3", desc: "תשלום ללא מועד חיוב: חנות הספרים", amount: 15 },
  ] },
};

/** Synthetic fixture: the three coverage facts are independent. 2026-12 and 2026-10 deliberately show them together. */
export const MONTH_COVERAGE: Record<string, CoverageStates> = {
  "2026-06": { approved: true, pending: 0, calendar: "complete" },
  "2026-07": { approved: true, pending: 0, calendar: "complete" },
  "2026-08": { approved: true, pending: 0, calendar: "complete" },
  "2026-09": { approved: true, pending: 0, calendar: "complete" },
  "2026-10": { approved: false, pending: 2, calendar: "partial" },
  "2026-11": { approved: true, pending: 0, calendar: "complete" },
  "2026-12": { approved: true, pending: 1, calendar: "to_date" },
};
export const ACCOUNT_COVERAGE: AccountCoverage[] = [
  { id: "b1", label: "עו״ש ראשי 5530", approved: true, pending: 0, calendar: "to_date" },
  { id: "visa4821", label: "ויזה 4821", approved: true, pending: 0, calendar: "to_date" },
  { id: "mc7305", label: "מאסטרקארד 7305", approved: true, pending: 1, calendar: "partial" },
  { id: "ax1196", label: "אמריקן אקספרס 1196", approved: true, pending: 0, calendar: "unknown" },
];
