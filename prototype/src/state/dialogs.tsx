import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { InsideMetric } from "../data";
import type { CategoryRow, Txn } from "../data/types";
import type { Result } from "./mockServer";

export interface ConfirmSpec {
  title: string;
  message: string;
  /** What exactly is affected, and whether undo exists. */
  impact?: string;
  confirmLabel: string;
  tone?: "danger" | "primary";
  /** A store mutation: the success toast (with a real undo) appears only if the state actually changed. */
  run?: () => Result;
  done?: string;
  /** Non-store side effects (navigation, display preferences). */
  onConfirm?: () => void;
}

export interface PlanPreviewRow { id: string; name: string; before: number | null; after: number | null; provenance: "ידני" | "מהמלצה" }

export interface DialogMap {
  confirm: ConfirmSpec;
  expenseEditor: { txn: Txn | null; kind: "expense" | "income" };
  assignCategory: { ids: number[] };
  categoryPicker: { txnId: number; current: string | null };
  reminder: { name?: string };
  commitmentDecision: { item: string; id: string | null };
  planPreview: { mk: string; monthLabel: string; rows: PlanPreviewRow[]; rev: number };
  importDecision: { row: string };
  earlyRepayment: { loan: string; loanId: string };
  quote: { loanId: string };
  closeLoan: { loan: string; loanId: string };
  loanCelebration: { loan: string };
  connect: { provider: string };
  documentPreview: { name: string; docId: string | null };
  dayDrawer: { day: number };
  loanSchedule: { loanId: string };
  metric: { metric: string };
  inside: { metric: InsideMetric; categoryId?: string; title: string };
  familyWizard: null;
  quickAdd: null;
  cardForm: { cardId: string | null };
  categoryDrawer: { category: CategoryRow };
  budgetForm: { category: CategoryRow | null };
  moreSheet: null;
  palette: null;
  gapSheet: { what: string };
  customerForm: { id: number | null };
  alertDetail: { id: string };
  goalForm: { goalId: string | null };
  depositForm: { goalId: string };
  assetForm: { id: string | null };
  recurringForm: { id: string | null };
  ruleForm: null;
  ruleMatches: { ruleId: string };
  categoryForm: null;
  paymentMethodForm: { id: string | null };
  settlement: { candidateId: string };
}
export type DialogKind = keyof DialogMap;
export type DialogEntry = { [K in DialogKind]: { id: number; kind: K; props: DialogMap[K] } }[DialogKind];

export type ToastTone = "success" | "info" | "warning" | "error";
export interface ToastItem { id: number; tone: ToastTone; message: string; undo?: () => void }

interface DialogsApi {
  stack: DialogEntry[];
  toasts: ToastItem[];
  open: <K extends DialogKind>(kind: K, props: DialogMap[K]) => void;
  close: () => void;
  toast: (message: string, opts?: { tone?: ToastTone; undo?: () => void }) => void;
  dismissToast: (id: number) => void;
}

const Ctx = createContext<DialogsApi | null>(null);

export function useDialogs(): DialogsApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("DialogsProvider is missing");
  return v;
}

function historyState(): Record<string, unknown> {
  const st: unknown = window.history.state;
  return typeof st === "object" && st !== null ? { ...st } : {};
}
function topOverlayId(): number | null {
  const id = historyState().pjOverlay;
  return typeof id === "number" ? id : null;
}

export function DialogsProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<DialogEntry[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seq = useRef(1);
  const stackRef = useRef<DialogEntry[]>([]);
  const ignorePops = useRef(0);
  stackRef.current = stack;

  const open = useCallback(<K extends DialogKind>(kind: K, props: DialogMap[K]): void => {
    const entry = { id: seq.current++, kind, props } as unknown as DialogEntry;
    window.history.pushState({ ...historyState(), pjOverlay: entry.id }, "");
    setStack((s) => [...s, entry]);
  }, []);

  // The browser or hardware back button closes the topmost overlay first; routing is untouched because the entry keeps the same URL.
  const close = useCallback((): void => {
    const top = stackRef.current[stackRef.current.length - 1];
    setStack((s) => s.slice(0, -1));
    if (!top) return;
    // Deferred: a navigation right after close() pushes its own entry, and then the overlay entry is no longer on top.
    window.setTimeout(() => {
      if (topOverlayId() === top.id) {
        ignorePops.current += 1;
        window.history.back();
      }
    }, 0);
  }, []);

  useEffect(() => {
    const onPop = (): void => {
      if (ignorePops.current > 0) { ignorePops.current -= 1; return; }
      setStack((s) => (s.length > 0 ? s.slice(0, -1) : s));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const dismissToast = useCallback((id: number): void => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((message: string, opts?: { tone?: ToastTone; undo?: () => void }): void => {
    const id = seq.current++;
    const item: ToastItem = { id, tone: opts?.tone ?? "success", message, undo: opts?.undo };
    setToasts((t) => [...t.slice(-2), item]);
    window.setTimeout(() => dismissToast(id), opts?.undo ? 10000 : 8000);
  }, [dismissToast]);

  const value = useMemo<DialogsApi>(() => ({ stack, toasts, open, close, toast, dismissToast }), [stack, toasts, open, close, toast, dismissToast]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
