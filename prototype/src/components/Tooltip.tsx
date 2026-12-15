import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

interface Tip { text: string; x: number; y: number; above: boolean }

const TARGETS = "button[aria-label], a[aria-label], button[title], a[title], button[data-tip-title], a[data-tip-title]";

/** True when the control shows no words of its own (an icon, optionally a count badge). */
function iconOnly(el: HTMLElement): boolean {
  const own = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
  const words = Array.from(el.querySelectorAll<HTMLElement>("span, small")).some((n) => !n.closest(".pj-badge, .pj-sr") && !n.querySelector("svg") && (n.textContent ?? "").trim() !== "");
  return !own && !words;
}

/** One visible tooltip for every icon-only control, on hover and on keyboard focus. The native title is parked while it shows so the label never appears twice. */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    let active: HTMLElement | null = null;
    const hide = (): void => {
      if (active && active.dataset.tipTitle !== undefined) {
        active.setAttribute("title", active.dataset.tipTitle);
        delete active.dataset.tipTitle;
      }
      active = null;
      setTip(null);
    };
    const show = (el: HTMLElement): void => {
      const text = el.getAttribute("title") ?? el.dataset.tipTitle ?? el.getAttribute("aria-label") ?? "";
      if (text.trim() === "" || (!el.hasAttribute("title") && !iconOnly(el))) return;
      if (el.hasAttribute("title")) { el.dataset.tipTitle = text; el.removeAttribute("title"); }
      const r = el.getBoundingClientRect();
      const above = r.bottom + 48 > window.innerHeight;
      active = el;
      setTip({ text, x: Math.min(Math.max(r.left + r.width / 2, 90), window.innerWidth - 90), y: above ? r.top - 8 : r.bottom + 8, above });
    };
    const find = (t: EventTarget | null): HTMLElement | null => (t instanceof Element ? t.closest<HTMLElement>(TARGETS) : null);
    const enter = (e: Event): void => {
      const el = find(e.target);
      if (el === active) return;
      hide();
      if (el) show(el);
    };
    const leave = (e: MouseEvent): void => {
      if (active && !(e.relatedTarget instanceof Node && active.contains(e.relatedTarget))) hide();
    };
    const key = (e: KeyboardEvent): void => { if (e.key === "Escape") hide(); };
    document.addEventListener("mouseover", enter);
    document.addEventListener("focusin", enter);
    document.addEventListener("mouseout", leave);
    document.addEventListener("focusout", hide);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("mouseover", enter);
      document.removeEventListener("focusin", enter);
      document.removeEventListener("mouseout", leave);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);
  if (!tip) return null;
  return createPortal(<div role="tooltip" className={`pj-tooltip ${tip.above ? "pj-tooltip-above" : ""}`} style={{ left: tip.x, top: tip.y }}>{tip.text}</div>, document.body);
}
