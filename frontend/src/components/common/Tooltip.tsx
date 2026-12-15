import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FINANCE_TERMS } from "./financeTerms";

/** Time the pointer has to cross the gap between the trigger and the bubble. */
const HOVER_CLOSE_DELAY_MS = 150;

/**
 * An explanation attached to a term, without leaving the screen.
 *
 * Deliberately not the `title` attribute: that never appears on touch, cannot be
 * reached from the keyboard, and is invisible to a screen reader in practice.
 * Here the trigger is a real button with `aria-describedby`, so the text is
 * announced, tabbable, and works on a phone.
 *
 * WCAG 1.4.13: Escape dismisses the bubble without moving focus or pointer, and the
 * bubble itself can be hovered (the hover handlers sit on the wrapper, with a short
 * grace period to cross the gap) so the pointer can rest on the text it opened.
 */
export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const wrapperRef = useRef<HTMLSpanElement>(null);

  function cancelClose() {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }

  function scheduleClose() {
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, HOVER_CLOSE_DELAY_MS);
  }

  useEffect(() => {
    const timer = closeTimer;
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = closeTimer;
    // Capture phase on the document: the Escape that dismisses the bubble must not
    // also close a dialog the term sits in.
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      const active = document.activeElement;
      if (active && active !== document.body && !wrapperRef.current?.contains(active) && active.closest('[role="dialog"]')) { setOpen(false); return; }
      e.stopPropagation();
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
      setOpen(false);
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open]);

  return (
    <span
      ref={wrapperRef}
      className="tip"
      onMouseEnter={() => {
        cancelClose();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        className="tip-trigger"
        aria-label={`הסבר: ${label}`}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => {
          cancelClose();
          setOpen((v) => !v);
        }}
        onFocus={() => {
          cancelClose();
          setOpen(true);
        }}
        onBlur={() => {
          cancelClose();
          setOpen(false);
        }}
      >
        <span aria-hidden>?</span>
      </button>
      {open && (
        <span className="tip-bubble" id={id} role="tooltip">
          {children}
        </span>
      )}
    </span>
  );
}

/** A term with its explanation attached. */
export function Term({ name }: { name: keyof typeof FINANCE_TERMS | string }) {
  const explanation = FINANCE_TERMS[name];
  if (!explanation) return <>{name}</>;
  return (
    <>
      {name}
      <Tooltip label={String(name)}>{explanation}</Tooltip>
    </>
  );
}
