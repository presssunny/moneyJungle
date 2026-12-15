import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../components/Icon";

export function Popover({ icon, label, text, badge, children, wide = false }: { icon: string; label: string; text?: string; badge?: string; children: (close: () => void) => ReactNode; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent): void => { if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <span className="pj-popwrap" ref={ref}>
      <button type="button" className="pj-topbtn" aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>
        <Icon name={icon} size={20} />
        {text && <span className="pj-topbtn-text">{text}</span>}
        {badge && <span className="pj-badge">{badge}</span>}
      </button>
      {open && <div className={`pj-popover ${wide ? "pj-popover-wide" : ""}`} role="dialog" aria-label={label}>{children(() => setOpen(false))}</div>}
    </span>
  );
}
