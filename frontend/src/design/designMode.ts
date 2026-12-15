import { useSyncExternalStore } from "react";

/**
 * UX2 design. Frozen for deployment: "p" (Premium Pro) is the only active design; html[data-design="p"] is set
 * statically in index.html and nothing reads ?design= or storage. The "0" / "a" / "b" members stay in the type only
 * so the old branches still compile (dead code, listed for cleanup).
 */
export type Design = "0" | "a" | "b" | "p";

/** Designs that use the Premium Wallet markup branches. */
export const isB = (d: Design) => d === "b" || d === "p";

/** The active design: always "p". */
export function useDesign(): Design {
  return "p";
}

const PHONE = "(max-width: 600px)";
function subscribePhone(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia(PHONE);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const readPhone = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(PHONE).matches;

/** True on a phone-width screen. Used only to choose a markup order (so focus order follows what she sees), never a figure. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribePhone, readPhone, () => false);
}
