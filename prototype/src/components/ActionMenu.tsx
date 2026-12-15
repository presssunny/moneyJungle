import { useEffect, useRef, useState } from "react";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { Icon } from "./Icon";
import { IconButton } from "./ui";

export interface RowAction {
  label: string;
  icon: string;
  onClick: () => void;
  danger?: boolean;
  /** Changes data: hidden (not silently disabled) for the read-only role. */
  mutating?: boolean;
  /** Disabled with a visible reason. */
  reason?: string;
}

export function ActionMenu({ actions, label = "פעולות נוספות" }: { actions: RowAction[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const { toast } = useDialogs();
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent): void => { if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <span className="pj-menuwrap" ref={ref}>
      <IconButton icon="more" label={label} onClick={() => setOpen(!open)} />
      {open && (
        <span className="pj-menu" role="menu">
          {actions.map((a) => (
            <button key={a.label} type="button" role="menuitem" className={`pj-menuitem ${a.danger ? "pj-menuitem-danger" : ""}`} aria-disabled={a.reason ? true : undefined}
              onClick={() => { if (a.reason) { toast(a.reason, { tone: "info" }); return; } setOpen(false); a.onClick(); }}>
              <Icon name={a.icon} size={18} />
              <span>{a.label}{a.reason && <small className="pj-reason">{a.reason}</small>}</span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** Desktop: visible icon buttons. Phone: one always-rendered overflow button. Never hover-only. */
export function RowActions({ actions }: { actions: RowAction[] }) {
  const { readOnly } = useApp();
  const { toast } = useDialogs();
  const shown = actions.filter((a) => !(readOnly && a.mutating));
  if (shown.length === 0) return null;
  return (
    <span className="pj-rowacts">
      <span className="pj-act-desktop">
        {shown.map((a) => (
          <button key={a.label} type="button" className={`pj-iconbtn ${a.danger ? "pj-iconbtn-danger" : ""}`} aria-label={a.label} title={a.reason ?? a.label} aria-disabled={a.reason ? true : undefined}
            onClick={() => (a.reason ? toast(a.reason, { tone: "info" }) : a.onClick())}>
            <Icon name={a.icon} size={19} />
          </button>
        ))}
      </span>
      <span className="pj-act-phone"><ActionMenu actions={shown} /></span>
    </span>
  );
}
