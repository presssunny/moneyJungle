import { useSearchParams } from "react-router-dom";
export function useTransactionFilters() {
  const [params, setParams] = useSearchParams();
  // One navigation per change: the router's updater starts from the rendered params, so two calls in a row keep only the last.
  const update = (patch: Record<string, string>) => setParams(previous => {
    const next = new URLSearchParams(previous);
    for (const [key, value] of Object.entries(patch)) { if (value) next.set(key, value); else next.delete(key); }
    return next;
  });
  const set = (key: string, value: string) => update({ [key]: value });
  const clear = () => setParams(previous => {
    const next = new URLSearchParams(previous);
    for (const key of ["q", "category", "uncat", "recurring", "type", "period", "from", "to"]) next.delete(key);
    return next;
  });
  return { params, set, update, clear };
}
