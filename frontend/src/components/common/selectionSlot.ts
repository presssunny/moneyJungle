import { createContext } from "react";

/**
 * The page's place for selection bars (M9.1). PageShell renders it as a box-less element (display: contents) directly in
 * the page, so a sticky bar placed there is bounded by the whole page — not by the card or panel that owns the selection —
 * and several bars stack there instead of overlapping. null outside a PageShell: the bar then renders in place.
 */
export const SelectionSlot = createContext<HTMLElement | null>(null);
