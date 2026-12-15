import { useCallback } from "react";
import { useDialogs } from "./dialogs";
import type { Result } from "./mockServer";

/** A success toast appears only when the store really changed; its undo really reverts. Otherwise the reason is shown. */
export function useAct(): (r: Result, done: string) => boolean {
  const { toast } = useDialogs();
  return useCallback((r: Result, done: string): boolean => {
    if (!r.ok) {
      toast(r.reason, { tone: "warning" });
      return false;
    }
    toast(done, { undo: () => { r.undo(); toast("הפעולה בוטלה.", { tone: "info" }); } });
    return true;
  }, [toast]);
}
