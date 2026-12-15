import { TABS } from "../app/registry";
import { Hub } from "../chrome/PageParts";
import { EmptyState, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, Tag } from "../components/ui";
import { Icon } from "../components/Icon";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { THEMES } from "../types";
import { EntityList } from "../templates/EntityList";
import { SettingsTiles, type TileDef } from "../templates/SettingsTiles";
import { useData } from "../data";
import { CategoriesAndRules } from "./CategoryRules";
import * as mock from "../state/mockServer";
import { StatusLegend } from "./StatusLegend";

export const MANAGE_TILES: TileDef[] = [
  { icon: "sparkle", title: "העוזר המשפחתי", text: "בדיקת רישומים דומים והצעדים הבאים", to: "/assistant" },
  { icon: "leaf", title: "בדיקת הכסף השבועית", text: "סקירה קצרה של השבוע", to: "/check-in" },
  { icon: "folder", title: "מידע ומסמכים", text: "דוחות שהועלו ומה שחסר", to: "/data" },
  { icon: "search", title: "פריטים לבדיקה", text: "מה חוסם סיכום מלא", to: "/review" },
  { icon: "upload", title: "העלאת דוחות", text: "דף חשבון או דוח אשראי", to: "/imports" },
  { icon: "bell", title: "התראות", text: "אירועים שדורשים תשומת לב", to: "/alerts" },
  { icon: "history", title: "היסטוריית פעילות", text: "מה השתנה בחשבון ומתי", to: "/activity" },
];

function Preferences() {
  const { theme, setTheme, hidden, setHidden } = useApp();
  const tiles: TileDef[] = [
    { icon: "tag", title: "קטגוריות וחוקים", text: "סיווג אוטומטי של תנועות", to: "/settings?tab=categories" },
    { icon: "wallet", title: "אמצעי תשלום", text: "מזומן, כרטיסים והעברות", to: "/settings?tab=payment-methods" },
    { icon: "users", title: "משפחה", text: "בני בית והרשאות", to: "/settings?tab=family" },
    { icon: "repeat", title: "תשלומים קבועים", text: "הוראות קבע וחיובים חוזרים", to: "/commitments?tab=recurring" },
  ];
  return (
    <div className="pj-stack">
      <SettingsTiles tiles={tiles} label="הגדרות" />
      <Card title="ערכת נושא">
        <div className="pj-swatches" role="radiogroup" aria-label="ערכת נושא">
          {THEMES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={theme === t.id} className="pj-swatch" onClick={() => setTheme(t.id)}>
              <span className="pj-swatch-dot" data-theme={t.id} aria-hidden="true" /><span>{t.label}</span>{theme === t.id && <Icon name="check" size={14} />}
            </button>
          ))}
        </div>
      </Card>
      <Card title="פרטיות">
        <label className="pj-check"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /><span>הסתרת סכומים במסך (כמו כפתור העין בסרגל העליון)</span></label>
      </Card>
      <Card title="ניהול"><SettingsTiles tiles={MANAGE_TILES} label="ניהול" /></Card>
      <StatusLegend />
    </div>
  );
}

function PaymentMethods() {
  const { open } = useDialogs();
  const { readOnly } = useApp();
  const ms = mock.useMock();
  const TYPE: Record<string, string> = { cash: "מזומן", card: "כרטיס אשראי", bank: "העברה בנקאית" };
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      {!readOnly && <div className="pj-row-gap"><Button variant="primary" icon="plus" onClick={() => open("paymentMethodForm", { id: null })}>אמצעי תשלום חדש</Button></div>}
      <EntityList label="אמצעי תשלום" items={ms.methods.map((m) => ({ id: m.id, title: m.name, meta: TYPE[m.type] }))}
        actions={(it) => [{ label: "עריכה", icon: "edit", mutating: true, onClick: () => open("paymentMethodForm", { id: it.id }) }, { label: "מחיקה", icon: "trash", danger: true, mutating: true, onClick: () => open("confirm", { title: "מחיקת אמצעי תשלום", message: "אמצעי התשלום יוסר מהרשימה.", impact: "תנועות קיימות לא נמחקות. אפשר לבטל מיד.", confirmLabel: "מחיקה", run: () => mock.deleteMethod(it.id), done: "אמצעי התשלום נמחק." }) }]} />
    </div>
  );
}

function Family() {
  const { open } = useDialogs();
  const { readOnly } = useApp();
  const d = useData();
  const ms = mock.useMock();
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      {!readOnly && <div className="pj-row-gap"><Button variant="primary" icon="plus" onClick={() => open("familyWizard", null)}>בן/בת משפחה חדש/ה</Button></div>}
      <Section id="family" title="בני המשפחה" minHeight={120}>
        {!d.summary.hasData || ms.family.length === 0 ? <EmptyState title="עוד לא נוספו בני משפחה" text="אפשר להוסיף בני בית כדי לשייך אליהם הוצאות." /> : (
          <EntityList label="בני משפחה" items={ms.family.map((f) => ({ id: f.id, title: f.name, meta: f.relation, badges: <> <Tag>{f.access === "ADMIN" ? "מנהל/ת" : f.access === "USER" ? "משתמש/ת" : "צפייה בלבד"}</Tag></> }))}
            actions={(it) => [{ label: "הסרה", icon: "trash", danger: true, mutating: true, onClick: () => open("confirm", { title: "הסרת בן משפחה", message: `${ms.family.find((f) => f.id === it.id)?.name ?? "בן/בת המשפחה"} יוסר/תוסר מהרשימה.`, impact: "הוצאות ששויכו אליו/אליה נשארות. אפשר לבטל מיד.", confirmLabel: "הסרה", run: () => mock.removeFamily(it.id), done: "בן/בת המשפחה הוסר/ה." }) }]} />
        )}
      </Section>
    </div>
  );
}

export function SettingsPage() {
  return (
    <Hub title="הגדרות" subtitle="העדפות, קטגוריות, אמצעי תשלום ומשפחה" tabs={TABS.settings}>
      {(tab) => (tab === "categories" ? <CategoriesAndRules /> : tab === "payment-methods" ? <PaymentMethods /> : tab === "family" ? <Family /> : <Preferences />)}
    </Hub>
  );
}
