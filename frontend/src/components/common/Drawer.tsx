import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { inertOutside, releaseInert } from "./Modal";

interface DrawerProps {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Which inline edge it opens from; "end" (default) is the left edge in RTL. */
  side?: "start" | "end";
}

const FOCUSABLE =
  "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * Side drawer on desktop, bottom sheet at ≤860px. A modal dialog: labelled by its
 * title, Escape closes, Tab is trapped, focus returns to the opener on close.
 * Portalled to <body> so a sticky/transformed ancestor can never clip or trap it.
 */
export function Drawer({ title, open, onClose, children, footer, side = "end" }: DrawerProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.classList.add("modal-open");
    // Same as Modal: the page behind is out of reach, and stray focus is brought back (QA UX1).
    const overlay = panelRef.current?.parentElement;
    const inerted = overlay ? inertOutside(overlay) : [];
    function onFocusIn(e: FocusEvent) {
      const p = panelRef.current;
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (!p || dialogs[dialogs.length - 1] !== p) return;
      if (e.target instanceof Node && p.contains(e.target)) return;
      (p.querySelector<HTMLElement>(FOCUSABLE) ?? p).focus();
    }
    document.addEventListener("focusin", onFocusIn);

    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>("[data-autofocus]") ?? panel?.querySelector<HTMLElement>(FOCUSABLE) ?? panel;
    first?.focus();

    function onKey(e: KeyboardEvent) {
      // Only the topmost dialog handles keys, so Escape closes one layer at a time.
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (dialogs[dialogs.length - 1] !== panelRef.current) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab" && panelRef.current) {
        const items = panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE);
        if (items.length === 0) {
          e.preventDefault();
          return;
        }
        const firstItem = items[0];
        const lastItem = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === firstItem || active === panelRef.current)) {
          e.preventDefault();
          lastItem.focus();
        } else if (!e.shiftKey && active === lastItem) {
          e.preventDefault();
          firstItem.focus();
        }
      }
    }

    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      releaseInert(inerted);
      if (!document.querySelector('[role="dialog"][aria-modal="true"]')) document.body.classList.remove("modal-open");
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className={`ui-drawer-overlay ${side === "start" ? "ui-drawer-overlay-start" : ""}`} onClick={onClose}>
      <div
        className="ui-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={panelRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ui-drawer-header">
          <h2 className="ui-drawer-title" id={titleId}>
            {title}
          </h2>
          <button type="button" className="ui-drawer-close" onClick={onClose} aria-label="סגירה">
            ✕
          </button>
        </div>
        <div className="ui-drawer-body">{children}</div>
        {footer && <div className="ui-drawer-footer">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}
