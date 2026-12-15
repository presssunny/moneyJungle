import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { setAmountsMasked } from "../utils/format";
import { PrivacyContext, readStoredPrivacy, storePrivacy, type PrivacyContextValue } from "./privacyState";

export { usePrivacy } from "./privacyState";

interface PrivacyProviderProps {
  children: ReactNode;
  /**
   * Toggling re-formats every amount by remounting the routed content (see
   * AppLayout), which drops in-page state. When this returns true the user is
   * asked first, so unsaved input is never lost silently.
   */
  hasUnsavedWork?: () => boolean;
}

/**
 * Holds privacy mode, persists it (localStorage, failure-tolerant) and mirrors it
 * into the module flag read by formatCurrency. MoneyValue reads the context
 * directly; plain formatCurrency strings are refreshed by the remount.
 */
export function PrivacyProvider({ children, hasUnsavedWork }: PrivacyProviderProps) {
  const [hidden, setHidden] = useState<boolean>(readStoredPrivacy);
  const [pending, setPending] = useState<boolean | null>(null);

  // Set before the children render, so the very first paint is already masked.
  setAmountsMasked(hidden);
  useEffect(() => {
    setAmountsMasked(hidden);
    // Leaving the app shell (logout, CRM) must never leave amounts masked with no toggle.
    return () => setAmountsMasked(false);
  }, [hidden]);

  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const guardRef = useRef(hasUnsavedWork);
  guardRef.current = hasUnsavedWork;

  const apply = useCallback((next: boolean) => {
    setAmountsMasked(next);
    storePrivacy(next);
    setHidden(next);
    setPending(null);
  }, []);

  const toggle = useCallback(() => {
    const next = !hiddenRef.current;
    if (guardRef.current?.()) setPending(next);
    else apply(next);
  }, [apply]);

  const value = useMemo<PrivacyContextValue>(() => ({ hidden, toggle }), [hidden, toggle]);

  return (
    <PrivacyContext.Provider value={value}>
      {children}
      <ConfirmDialog
        open={pending !== null}
        title={pending ? "הסתרת הסכומים" : "הצגת הסכומים"}
        message="כדי לעדכן את כל הסכומים, תוכן העמוד ייטען מחדש. נתונים שהוקלדו ועוד לא נשמרו יימחקו."
        confirmLabel="המשך"
        cancelLabel="ביטול"
        onConfirm={() => apply(pending === true)}
        onCancel={() => setPending(null)}
      />
    </PrivacyContext.Provider>
  );
}
