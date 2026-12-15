import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, IconButton } from "./ui";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
let locks = 0;

interface OverlayProps {
  title: string;
  onClose: () => void;
  /** modal: centered (bottom sheet on phone); drawer: side panel (bottom sheet on phone); sheet: always bottom. */
  variant?: "modal" | "drawer" | "sheet";
  dirty?: boolean;
  wide?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

export function Overlay({ title, onClose, variant = "modal", dirty = false, wide = false, children, footer }: OverlayProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    locks += 1;
    document.body.classList.add("pj-lock");
    const root = ref.current;
    const target = root?.querySelector<HTMLElement>("[data-autofocus]") ?? root?.querySelector<HTMLElement>(FOCUSABLE) ?? root;
    target?.focus();
    return () => {
      locks -= 1;
      if (locks <= 0) document.body.classList.remove("pj-lock");
      previous?.focus();
    };
  }, []);

  const request = useCallback((): void => {
    if (dirty && !asking) setAsking(true);
    else onClose();
  }, [dirty, asking, onClose]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    if (e.key === "Escape") {
      e.stopPropagation();
      request();
      return;
    }
    if (e.key !== "Tab" || !ref.current) return;
    const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) { e.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  return (
    <div className={`pj-overlay pj-overlay-${variant}`} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) request(); }}>
      <div ref={ref} className={`pj-dialog ${wide ? "pj-dialog-wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <span className="pj-handle" aria-hidden="true" />
        <header className="pj-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <IconButton icon="close" label="סגירה" onClick={request} />
        </header>
        {asking && (
          <div className="pj-guard" role="alert">
            <span>יש שינויים שלא נשמרו. לסגור בלי לשמור?</span>
            <Button size="sm" onClick={() => setAsking(false)}>להמשיך לערוך</Button>
            <Button size="sm" variant="danger" onClick={onClose}>סגירה בלי לשמור</Button>
          </div>
        )}
        <div className="pj-dialog-body">{children}</div>
        {footer && <footer className="pj-dialog-foot">{footer}</footer>}
      </div>
    </div>
  );
}
