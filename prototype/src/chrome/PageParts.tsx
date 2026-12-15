import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import type { TabDef } from "../app/registry";
import { Icon } from "../components/Icon";

export interface JourneyFrom { label: string; path: string }

function readFrom(state: unknown): JourneyFrom | null {
  if (typeof state !== "object" || state === null || !("from" in state)) return null;
  const from = (state as { from: unknown }).from;
  if (typeof from !== "object" || from === null) return null;
  const f = from as { label?: unknown; path?: unknown };
  return typeof f.label === "string" && typeof f.path === "string" ? { label: f.label, path: f.path } : null;
}

export function PageHeader({ title, subtitle, actions, trail }: { title: string; subtitle?: string; actions?: ReactNode; trail?: JourneyFrom[] }) {
  const loc = useLocation();
  const from = readFrom(loc.state);
  const crumbs = trail ?? (from ? [from] : []);
  return (
    <div className="pj-pageheader">
      {crumbs.length > 0 && (
        <nav className="pj-crumbs" aria-label="חזרה">
          {crumbs.map((c) => (
            <Link key={c.path} to={c.path}><Icon name="arrow-right" size={16} />חזרה ל{c.label}</Link>
          ))}
          <span aria-current="page">{title}</span>
        </nav>
      )}
      <div className="pj-pageheader-row">
        <div>
          <h1 className="pj-h1">{title}</h1>
          {subtitle && <p className="pj-sub">{subtitle}</p>}
        </div>
        {actions && <div className="pj-pageheader-actions">{actions}</div>}
      </div>
    </div>
  );
}

/** Route-bound tabs (?tab=), roving tabindex, arrows mirrored for RTL. */
export function Tabs({ tabs, active, onChange, label }: { tabs: TabDef[]; active: string; onChange: (key: string) => void; label: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKey(e: KeyboardEvent<HTMLDivElement>): void {
    const idx = tabs.findIndex((t) => t.key === active);
    let next = idx;
    if (e.key === "ArrowLeft") next = (idx + 1) % tabs.length;
    else if (e.key === "ArrowRight") next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    else return;
    e.preventDefault();
    onChange(tabs[next].key);
    refs.current[next]?.focus();
  }
  return (
    <div className="pj-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
      {tabs.map((t, i) => (
        <button key={t.key} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={`tab-${t.key}`} aria-selected={active === t.key} aria-controls="pj-tabpanel" tabIndex={active === t.key ? 0 : -1}
          className={`pj-tab ${active === t.key ? "pj-tab-active" : ""}`} onClick={() => onChange(t.key)}>
          <Icon name={t.icon} size={17} />
          <span>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

export function useTab(tabs: TabDef[]): [string, (key: string) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const active = tabs.find((t) => t.key === raw)?.key ?? tabs[0].key;
  return [active, (key) => setParams({ tab: key })];
}

export function Hub({ title, subtitle, tabs, actions, children, trail }: { title: string; subtitle?: string; tabs: TabDef[]; actions?: ReactNode; trail?: JourneyFrom[]; children: (tab: string) => ReactNode }) {
  const [active, setActive] = useTab(tabs);
  return (
    <div className="pj-page">
      <PageHeader title={title} subtitle={subtitle} actions={actions} trail={trail} />
      <Tabs tabs={tabs} active={active} onChange={setActive} label={`לשוניות ${title}`} />
      <div id="pj-tabpanel" role="tabpanel" aria-labelledby={`tab-${active}`} className="pj-tabpanel">{children(active)}</div>
    </div>
  );
}
