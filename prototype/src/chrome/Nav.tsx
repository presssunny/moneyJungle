import { Link, useLocation } from "react-router-dom";
import { Icon } from "../components/Icon";
import { BOTTOM_NAV, SECONDARY_NAV, SIDEBAR_NAV, type NavItem } from "../app/registry";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";

function useIsActive(): (item: NavItem) => boolean {
  const loc = useLocation();
  return (item) => {
    const [path] = item.path.split("?");
    const tab = new URLSearchParams(loc.search).get("tab");
    const onPath = path === "/" ? loc.pathname === "/" : loc.pathname === path || loc.pathname.startsWith(`${path}/`);
    if (!onPath) return false;
    if (item.tabs) return tab !== null && item.tabs.includes(tab);
    if (item.notTabs) return !(tab !== null && item.notTabs.includes(tab));
    return true;
  };
}

export function Sidebar() {
  const isActive = useIsActive();
  const { role } = useApp();
  return (
    <aside className="pj-sidebar">
      <Link to="/" className="pj-logo" aria-label="MoneyJungle 2.0">
        <span className="pj-logo-mark"><Icon name="leaf" size={22} /></span>
        <span className="pj-logo-text">MoneyJungle 2.0</span>
      </Link>
      <nav className="pj-nav" aria-label="ניווט ראשי">
        {SIDEBAR_NAV.map((item) => (
          <Link key={item.label} to={item.path} className={`pj-navitem ${isActive(item) ? "pj-navitem-active" : ""}`} aria-current={isActive(item) ? "page" : undefined} title={item.label}>
            <Icon name={item.icon} size={20} />
            <span className="pj-navlabel">{item.label}</span>
          </Link>
        ))}
      </nav>
      <nav className="pj-nav pj-nav-secondary" aria-label="ניווט משני">
        <span className="pj-navgroup">ניהול ועוד</span>
        {SECONDARY_NAV.map((item) => (
          <Link key={item.label} to={item.path} className={`pj-navitem ${isActive(item) ? "pj-navitem-active" : ""}`} title={item.label}>
            <Icon name={item.icon} size={20} />
            <span className="pj-navlabel">{item.label}</span>
          </Link>
        ))}
        {role !== "USER" && (
          <Link to="/crm/customers" className="pj-navitem" title="CRM לקוחות"><Icon name="users" size={20} /><span className="pj-navlabel">CRM לקוחות</span></Link>
        )}
      </nav>
    </aside>
  );
}

export function BottomBar() {
  const isActive = useIsActive();
  const { open } = useDialogs();
  return (
    <nav className="pj-bottom-nav" aria-label="ניווט תחתון">
      {BOTTOM_NAV.map((item) => (
        <Link key={item.label} to={item.path} className={`pj-bottom-item ${isActive(item) ? "pj-bottom-active" : ""}`} aria-current={isActive(item) ? "page" : undefined}>
          <Icon name={item.icon} size={22} />
          <span>{item.label}</span>
        </Link>
      ))}
      <button type="button" className="pj-bottom-item" aria-haspopup="dialog" onClick={() => open("moreSheet", null)}>
        <Icon name="more" size={22} />
        <span>עוד</span>
      </button>
    </nav>
  );
}
