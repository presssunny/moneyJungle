import { Link, useNavigate } from "react-router-dom";
import { Icon } from "../components/Icon";
import { monthKey, monthLabel, hasMonthData, shiftMonth } from "../lib/format";
import { useData } from "../data";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { Popover } from "./Popover";
import { DisplayPanel } from "./DisplayPanel";
import { Button, IconButton } from "../components/ui";


function MonthSelector() {
  const { month, setMonth } = useApp();
  const options = Array.from({ length: 16 }, (_, i) => shiftMonth({ y: 2026, m: 1 }, i));
  return (
    <div className="pj-month" role="group" aria-label="בחירת חודש">
      <IconButton icon="chevron-right" label="החודש הקודם" onClick={() => setMonth(shiftMonth(month, -1))} />
      <select aria-label="חודש" value={monthKey(month)} onChange={(e) => { const [y, m] = e.target.value.split("-").map(Number); setMonth({ y, m }); }}>
        {options.map((o) => <option key={monthKey(o)} value={monthKey(o)}>{monthLabel(o)}{hasMonthData(o) ? "" : " (אין נתונים)"}</option>)}
      </select>
      <IconButton icon="chevron-left" label="החודש הבא" onClick={() => setMonth(shiftMonth(month, 1))} />
    </div>
  );
}

function PrivacyToggle() {
  const { hidden, setHidden, dirtyRef } = useApp();
  const { open } = useDialogs();
  function toggle(): void {
    const next = !hidden;
    if (!dirtyRef.current) { setHidden(next); return; }
    open("confirm", {
      title: next ? "הסתרת הסכומים" : "הצגת הסכומים", message: "כדי לעדכן את כל הסכומים, תוכן העמוד ייטען מחדש. נתונים שהוקלדו ועוד לא נשמרו יימחקו.",
      confirmLabel: "המשך", onConfirm: () => { dirtyRef.current = false; setHidden(next); },
    });
  }
  return (
    <button type="button" className="pj-topbtn" aria-pressed={hidden} aria-label={hidden ? "הצגת סכומים" : "הסתרת סכומים"} title={hidden ? "הצגת סכומים" : "הסתרת סכומים"} onClick={toggle}>
      <Icon name={hidden ? "eye-off" : "eye"} size={20} />
      <span className="pj-topbtn-text">{hidden ? "סכומים מוסתרים" : "הסתרת סכומים"}</span>
    </button>
  );
}

export function Topbar() {
  const navigate = useNavigate();
  const { open } = useDialogs();
  const { role, setLoggedIn } = useApp();
  const data = useData();
  const unread = data.alerts.filter((a) => !a.read).length;
  return (
    <header className="pj-topbar">
      <Link to="/" className="pj-brand-mobile" aria-label="MoneyJungle, לבית"><Icon name="leaf" size={22} /></Link>
      <MonthSelector />
      <button type="button" className="pj-search-btn" onClick={() => open("palette", null)} aria-label="חיפוש וקפיצה למסך">
        <Icon name="search" size={19} />
        <span className="pj-search-text">חיפוש או קפיצה למסך</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="pj-top-actions">
        <Link to="/imports" className="pj-btn pj-btn-primary pj-btn-md pj-upload" aria-label="העלאת דוחות"><Icon name="upload" size={18} /><span className="pj-upload-text">העלאת דוחות</span></Link>
        <Link to="/alerts" className="pj-topbtn" aria-label={`התראות, ${unread} חדשות`} title="התראות">
          <Icon name="bell" size={20} />
          {unread > 0 && <span className="pj-badge">{unread}</span>}
        </Link>
        <PrivacyToggle />
        <Popover icon="palette" label="תצוגה: ערכת נושא ותרחיש" text="תצוגה" wide>{() => <DisplayPanel />}</Popover>
        <Popover icon="user" label="תפריט משתמש">
          {(close) => (
            <div className="pj-usermenu">
              <div className="pj-usermenu-id"><strong>משפחת לביא</strong><small>{role === "ADMIN" ? "מנהל/ת" : role === "VIEWER" ? "צפייה בלבד" : "משתמש/ת"}</small></div>
              <Link to="/settings" onClick={close}><Icon name="settings" size={18} />הגדרות</Link>
              {role !== "USER" && <Link to="/crm/customers" onClick={close}><Icon name="users" size={18} />CRM לקוחות</Link>}
              <Button variant="ghost" icon="logout" onClick={() => { close(); open("confirm", { title: "התנתקות", message: "ההתנתקות תחזיר אותך למסך הכניסה.", impact: "שום נתון לא נמחק. אפשר להתחבר שוב בכל רגע.", confirmLabel: "התנתקות", tone: "primary", onConfirm: () => { setLoggedIn(false); navigate("/login"); } }); }}>התנתקות</Button>
            </div>
          )}
        </Popover>
      </div>
    </header>
  );
}
