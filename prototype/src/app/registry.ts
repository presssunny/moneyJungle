// Mirrors frontend/src/app/App.tsx 1:1 (paths, ?tab= keys, legacy redirects).

export interface NavItem { path: string; label: string; icon: string; /** matches when the route's ?tab is in this set (else any) */ tabs?: string[]; notTabs?: string[] }

export const SIDEBAR_NAV: NavItem[] = [
  { path: "/", label: "בית", icon: "home" },
  { path: "/transactions", label: "תנועות", icon: "transactions" },
  { path: "/budgets", label: "תקציב", icon: "target" },
  { path: "/accounts", label: "חשבונות", icon: "bank", notTabs: ["savings", "assets"] },
  { path: "/commitments", label: "יומן", icon: "calendar" },
  { path: "/reports", label: "דוחות", icon: "chart" },
  { path: "/accounts?tab=savings", label: "יעדים", icon: "flag", tabs: ["savings", "assets"] },
  { path: "/settings", label: "הגדרות", icon: "settings" },
];

export const SECONDARY_NAV: NavItem[] = [
  { path: "/manage", label: "ניהול", icon: "grid" },
  { path: "/assistant", label: "העוזר המשפחתי", icon: "sparkle" },
  { path: "/check-in", label: "בדיקה שבועית", icon: "leaf" },
];

export const BOTTOM_NAV: NavItem[] = SIDEBAR_NAV.slice(0, 4);

export const MORE_SHEET: NavItem[] = [
  { path: "/commitments", label: "יומן", icon: "calendar" },
  { path: "/reports", label: "דוחות", icon: "chart" },
  { path: "/accounts?tab=savings", label: "יעדים", icon: "flag" },
  { path: "/settings", label: "הגדרות", icon: "settings" },
  { path: "/assistant", label: "העוזר המשפחתי", icon: "sparkle" },
  { path: "/data", label: "מידע ומסמכים", icon: "folder" },
  { path: "/alerts", label: "התראות", icon: "bell" },
  { path: "/activity", label: "היסטוריית פעילות", icon: "history" },
  { path: "/review", label: "פריטים לבדיקה", icon: "search" },
  { path: "/check-in", label: "בדיקה שבועית", icon: "leaf" },
  { path: "/imports", label: "העלאת דוחות", icon: "upload" },
  { path: "/manage", label: "ניהול", icon: "grid" },
];

/** The command palette's 22 destinations (canonical screens only; renamed labels per 00 #2/#3). */
export const PALETTE: NavItem[] = [
  { path: "/", label: "בית", icon: "home" },
  { path: "/transactions", label: "תנועות", icon: "transactions" },
  { path: "/budgets", label: "תקציב", icon: "target" },
  { path: "/accounts", label: "חשבונות", icon: "bank" },
  { path: "/reports", label: "דוחות", icon: "chart" },
  { path: "/accounts?tab=bank", label: "בנק ויתרות", icon: "bank" },
  { path: "/accounts?tab=credit", label: "כרטיסי אשראי", icon: "card" },
  { path: "/accounts?tab=loans", label: "הלוואות וחובות", icon: "chart" },
  { path: "/accounts?tab=connections", label: "חשבונות מחוברים", icon: "plug" },
  { path: "/accounts?tab=savings", label: "יעדים וחיסכון", icon: "flag" },
  { path: "/commitments", label: "יומן והתחייבויות", icon: "calendar" },
  { path: "/commitments?tab=calendar", label: "לוח שנה פיננסי", icon: "calendar" },
  { path: "/imports", label: "העלאת דוחות", icon: "upload" },
  { path: "/data", label: "מידע ומסמכים", icon: "folder" },
  { path: "/review", label: "פריטים לבדיקה", icon: "search" },
  { path: "/check-in", label: "בדיקת הכסף השבועית", icon: "leaf" },
  { path: "/assistant", label: "העוזר המשפחתי", icon: "sparkle" },
  { path: "/alerts", label: "התראות", icon: "bell" },
  { path: "/activity", label: "היסטוריית פעילות", icon: "history" },
  { path: "/settings", label: "הגדרות", icon: "settings" },
  { path: "/manage", label: "ניהול", icon: "grid" },
  { path: "/crm/customers", label: "CRM לקוחות", icon: "users" },
];

export interface TabDef { key: string; label: string; icon: string }
export const TABS: Record<string, TabDef[]> = {
  transactions: [{ key: "expenses", label: "הוצאות", icon: "arrow-up-right" }, { key: "incomes", label: "הכנסות", icon: "arrow-down-left" }],
  budgets: [{ key: "month", label: "התקציב החודשי", icon: "target" }, { key: "plan", label: "תכנון מההיסטוריה", icon: "trend-up" }, { key: "history", label: "היסטוריית תוכניות", icon: "history" }],
  accounts: [{ key: "credit", label: "כרטיסי אשראי", icon: "card" }, { key: "bank", label: "חשבונות בנק", icon: "bank" }, { key: "reconcile", label: "התאמת בנק", icon: "link" }, { key: "connections", label: "חיבורים", icon: "plug" }, { key: "loans", label: "הלוואות", icon: "chart" }],
  goals: [{ key: "savings", label: "יעדי חיסכון", icon: "flag" }, { key: "assets", label: "נכסים ושווי נטו", icon: "gem" }],
  reports: [{ key: "monthly", label: "דוח חודשי", icon: "chart" }, { key: "comparison", label: "השוואת חודשים", icon: "arrows-horizontal" }, { key: "forecast", label: "מבט קדימה", icon: "trend-up" }],
  commitments: [{ key: "agenda", label: "תשלומים ובדיקה", icon: "list" }, { key: "calendar", label: "לוח שנה", icon: "calendar" }, { key: "recurring", label: "הוראות קבע ותשלומים", icon: "repeat" }, { key: "subscriptions", label: "מנויים", icon: "card" }],
  settings: [{ key: "preferences", label: "העדפות", icon: "settings" }, { key: "categories", label: "קטגוריות וחוקים", icon: "tag" }, { key: "payment-methods", label: "אמצעי תשלום", icon: "wallet" }, { key: "family", label: "משפחה", icon: "users" }],
};

export const LEGACY: Record<string, string> = {
  "/incomes": "/transactions?tab=incomes", "/expenses": "/transactions?tab=expenses",
  "/credit": "/accounts?tab=credit", "/bank": "/accounts?tab=bank", "/recurring": "/commitments?tab=recurring",
  "/subscriptions": "/commitments?tab=subscriptions", "/loans": "/accounts?tab=loans", "/savings": "/accounts?tab=savings",
  "/calendar": "/commitments?tab=calendar", "/comparison": "/reports?tab=comparison",
  "/categories": "/settings?tab=categories", "/payment-methods": "/settings?tab=payment-methods", "/family": "/settings?tab=family",
};

export const ROUTE_TITLES: Record<string, string> = {
  "/": "בית", "/transactions": "תנועות", "/budgets": "תקציב", "/accounts": "חשבונות", "/commitments": "יומן והתחייבויות", "/reports": "דוחות",
  "/settings": "הגדרות", "/manage": "ניהול", "/imports": "העלאת דוחות", "/data": "מידע ומסמכים", "/documents": "מרכז המסמכים", "/review": "פריטים לבדיקה",
  "/check-in": "בדיקת הכסף השבועית", "/assistant": "העוזר המשפחתי", "/alerts": "התראות", "/activity": "היסטוריית פעילות", "/onboarding": "ברוכה הבאה",
};

/** Every URL the verify script visits (mirrors App.tsx). */
export const ALL_ROUTES: string[] = [
  "/", "/login", "/gate", "/onboarding",
  ...Object.keys(TABS).filter((k) => k !== "goals").flatMap((hub) => TABS[hub].map((t) => `/${hub}?tab=${t.key}`)),
  "/accounts?tab=savings", "/accounts?tab=assets",
  "/imports", "/data", "/documents", "/review", "/check-in", "/assistant", "/alerts", "/activity", "/manage",
  ...Object.keys(LEGACY), "/crm", "/crm/customers", "/crm/customers/1", "/no-such-route",
];
