import { useEffect, useId, useRef, type ReactNode } from "react";

interface ModalProps {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** "wide" fits content that needs more room, e.g. a file preview. */
  size?: "default" | "wide";
}

/** Elements this module made inert, with how many open dialogs need them inert. */
const inertCounts = new Map<HTMLElement, number>();
const NEVER_INERT = new Set(["SCRIPT", "STYLE", "TEMPLATE", "LINK", "META"]);

/** A live region (e.g. the toast stack) keeps announcing while a dialog is open. */
function isLiveRegion(el: HTMLElement): boolean {
  const role = el.getAttribute("role");
  return el.hasAttribute("aria-live") || role === "status" || role === "alert";
}

/**
 * Makes everything outside `node` inert: every sibling of `node` and of each of its
 * ancestors up to <body>. The dialog renders in place (no portal), so this is what
 * takes the page behind it out of the tab order, pointer reach and the accessibility
 * tree. Reference-counted, so a confirm stacked over a dialog releases only what it
 * added, and an element inert for another reason is never touched.
 */
export function inertOutside(node: HTMLElement): HTMLElement[] {
  const touched: HTMLElement[] = [];
  let current: HTMLElement = node;
  while (current !== document.body && current.parentElement) {
    const parent: HTMLElement = current.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === current || !(sibling instanceof HTMLElement)) continue;
      if (NEVER_INERT.has(sibling.tagName) || isLiveRegion(sibling)) continue;
      const count = inertCounts.get(sibling);
      if (count === undefined) {
        if (sibling.hasAttribute("inert")) continue;
        sibling.setAttribute("inert", "");
        inertCounts.set(sibling, 1);
      } else {
        inertCounts.set(sibling, count + 1);
      }
      touched.push(sibling);
    }
    current = parent;
  }
  return touched;
}

export function releaseInert(touched: HTMLElement[]) {
  for (const el of touched) {
    const count = inertCounts.get(el);
    if (count === undefined) continue;
    if (count <= 1) {
      inertCounts.delete(el);
      el.removeAttribute("inert");
    } else {
      inertCounts.set(el, count - 1);
    }
  }
}

/** The last modal dialog in the page owns the keyboard (a confirm opened over a dialog). */
function isTopDialog(dialog: HTMLElement | null): boolean {
  if (!dialog) return false;
  const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  return dialogs[dialogs.length - 1] === dialog;
}

const FOCUSABLE =
  "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

export function Modal({ title, open, onClose, children, footer, size = "default" }: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!open) return;

    // Remember what had focus, lock background scroll
    previouslyFocused.current = document.activeElement as HTMLElement;
    document.body.classList.add("modal-open");

    // Take the page behind the dialog out of reach (keyboard, pointer, screen reader).
    const inerted = overlayRef.current ? inertOutside(overlayRef.current) : [];

    // Move focus into the dialog: a field marked data-autofocus, else the first control, else the dialog itself
    const focusTarget =
      dialogRef.current?.querySelector<HTMLElement>("[data-autofocus]") ??
      dialogRef.current?.querySelector<HTMLElement>(
        "input, select, textarea, button, [tabindex]:not([tabindex='-1'])"
      ) ?? dialogRef.current;
    focusTarget?.focus();

    function onKey(e: KeyboardEvent) {
      // A confirm opened over this dialog owns the keyboard; Escape there must not close both.
      if (!isTopDialog(dialogRef.current)) return;
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      // Simple focus trap on Tab
      if (e.key === "Tab" && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    // Focus that lands outside by other means (a script, a click, a browser without
    // `inert`) is brought back into the topmost dialog.
    function onFocusIn(e: FocusEvent) {
      const dialog = dialogRef.current;
      if (!dialog || !isTopDialog(dialog)) return;
      const target = e.target;
      if (target instanceof Node && dialog.contains(target)) return;
      (dialog.querySelector<HTMLElement>(FOCUSABLE) ?? dialog).focus();
    }

    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      // Release before restoring focus: an inert element cannot take focus.
      releaseInert(inerted);
      if (!document.querySelector('[role="dialog"][aria-modal="true"]')) document.body.classList.remove("modal-open");
      previouslyFocused.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="modal-overlay" ref={overlayRef} onClick={onClose}>
      <div
        className={`modal ${size === "wide" ? "modal-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={dialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title" id={titleId}>
            {title}
          </h2>
          <button className="modal-close" onClick={onClose} aria-label="סגירה">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
