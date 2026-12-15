import { Component, useEffect, useState, type ReactNode } from "react";
import { useApp } from "../state/AppState";
import { monthKey } from "../lib/format";
import { Icon } from "./Icon";
import { Button } from "./ui";

export function EmptyState({ kind = "first-use", title, text, action }: { kind?: "first-use" | "filtered" | "no-permission" | "calm"; title: string; text: string; action?: ReactNode }) {
  const icon = kind === "filtered" ? "search" : kind === "no-permission" ? "lock" : kind === "calm" ? "check-circle" : "folder";
  return (
    <div className={`pj-empty pj-empty-${kind}`}>
      <span className="pj-empty-icon"><Icon name={icon} size={28} /></span>
      <strong>{title}</strong>
      <p>{text}</p>
      {action && <div className="pj-empty-action">{action}</div>}
    </div>
  );
}

export function ErrorMessage({ title, text, onRetry, again }: { title: string; text?: string; onRetry?: () => void; again?: boolean }) {
  return (
    <div className="pj-error" role="alert">
      <Icon name="alert" size={22} />
      <div>
        <strong>{title}</strong>
        <p>{again ? "עדיין לא הצלחנו להתחבר לשרת. שאר העמוד זמין. כדאי לנסות שוב בעוד רגע." : text ?? "לא הצלחנו לטעון את המידע הזה. שאר העמוד לא הושפע."}</p>
      </div>
      {onRetry && <Button size="sm" icon="repeat" onClick={onRetry}>ניסיון נוסף</Button>}
    </div>
  );
}

export function Skeleton({ rows = 3, height = 18 }: { rows?: number; height?: number }) {
  return (
    <div className="pj-skel-stack" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => <span key={i} className="pj-skel" style={{ height, width: i === rows - 1 ? "62%" : "100%" }} />)}
    </div>
  );
}

interface BoundaryProps { children: ReactNode; fallback: ReactNode }
export class Boundary extends Component<BoundaryProps, { failed: boolean }> {
  state: { failed: boolean } = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  render(): ReactNode { return this.state.failed ? this.props.fallback : this.props.children; }
}

/** Per-section loading, error (retry) and isolation: a failing section never takes the page down. */
export function Section({ id, title, children, survive = false, minHeight = 96, className = "" }: { id: string; title: string; children: ReactNode; survive?: boolean; minHeight?: number; className?: string }) {
  const { scenario, month } = useApp();
  const [tries, setTries] = useState(0);
  const [loading, setLoading] = useState(true);
  const stamp = `${scenario}|${monthKey(month)}|${tries}`;
  useEffect(() => {
    setLoading(true);
    const t = window.setTimeout(() => setLoading(false), tries > 0 ? 700 : 220);
    return () => window.clearTimeout(t);
  }, [stamp]);
  const failed = scenario === "error" && !survive;
  return (
    <div className={`pj-section ${className}`.trim()} data-section={id} style={{ minHeight: loading ? minHeight : undefined }}>
      {loading ? (
        <div className="pj-section-skel" role="status" aria-busy="true" aria-label={`טוען: ${title}`}><Skeleton rows={3} /></div>
      ) : failed ? (
        <ErrorMessage title={`${title} לא הוצג.`} onRetry={() => setTries((n) => n + 1)} again={tries > 0} />
      ) : (
        <Boundary fallback={<ErrorMessage title={`${title} לא הוצג.`} />}>{children}</Boundary>
      )}
    </div>
  );
}

export function Notice({ tone = "partial", icon, title, children, action }: { tone?: "partial" | "missing" | "alert" | "info"; icon?: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={`pj-notice pj-notice-${tone}`} role="note">
      <Icon name={icon ?? (tone === "alert" ? "alert" : tone === "missing" ? "help-circle" : "info")} size={20} />
      <div className="pj-notice-body"><strong>{title}</strong>{children && <p>{children}</p>}</div>
      {action && <div className="pj-notice-action">{action}</div>}
    </div>
  );
}

export function Collapsible({ title, defaultOpen = false, count, children }: { title: string; defaultOpen?: boolean; count?: string; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="pj-collapsible">
      <h2>
        <button type="button" className="pj-collapsible-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>{title}</span>
          {count && <span className="pj-collapsible-count">{count}</span>}
          <Icon name={open ? "chevron-up" : "chevron-down"} size={18} />
        </button>
      </h2>
      {open && <div className="pj-collapsible-body">{children}</div>}
    </section>
  );
}

export function ReadOnlyNote() {
  const { readOnly } = useApp();
  if (!readOnly) return null;
  return <Notice tone="info" icon="lock" title="מצב צפייה בלבד">אפשר לעיין בנתונים. הוספה, עריכה ומחיקה מוסתרות לחשבון הזה.</Notice>;
}
