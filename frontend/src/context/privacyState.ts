import { createContext, useContext } from "react";

/** Privacy mode ("הסתרת סכומים"): when `hidden`, every amount on screen is masked. */
export interface PrivacyContextValue {
  hidden: boolean;
  /** Asks to flip the mode; may first confirm when the page has unsaved input. */
  toggle: () => void;
}

/** Outside a provider (CRM, login, tests) amounts are shown and toggling is a no-op. */
const OUTSIDE_PROVIDER: PrivacyContextValue = { hidden: false, toggle: () => {} };

export const PrivacyContext = createContext<PrivacyContextValue>(OUTSIDE_PROVIDER);

export function usePrivacy(): PrivacyContextValue {
  return useContext(PrivacyContext);
}

const PRIVACY_KEY = "mj_privacy_hidden";

/** Storage can throw (private mode, blocked site data): fall back to "shown". */
export function readStoredPrivacy(): boolean {
  try {
    return localStorage.getItem(PRIVACY_KEY) === "1";
  } catch {
    return false;
  }
}

export function storePrivacy(hidden: boolean): void {
  try {
    if (hidden) localStorage.setItem(PRIVACY_KEY, "1");
    else localStorage.removeItem(PRIVACY_KEY);
  } catch {
    // Not persisted; the mode still applies for this session.
  }
}
