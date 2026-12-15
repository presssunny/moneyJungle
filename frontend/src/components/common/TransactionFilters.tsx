import { useState } from "react";
import { useTransactionFilters } from "../../hooks/useTransactionFilters";
import type { LedgerRange } from "../../types/models";
import { formatCurrency, formatDate } from "../../utils/format";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Input } from "./Input";
import { Select, type SelectOption } from "./Select";

const UNCATEGORIZED = "none";
const withUncategorized = (list: SelectOption[]): SelectOption[] => [{ value: UNCATEGORIZED, label: "ללא קטגוריה" }, ...list];
const PERIODS = [{ value: "month", label: "החודש הנבחר" }, { value: "year", label: "כל השנה" }, { value: "all", label: "כל התקופות" }, { value: "range", label: "טווח תאריכים…" }];

/** What the server actually read: the effective period, how many rows matched and their sum — never a hidden month. */
export function PeriodSummary({ range, count, total }: { range: LedgerRange; count: number; total: number }) {
  const span = !range.from && !range.to ? "כל התקופות" : !range.to ? `מ־${formatDate(range.from!)} ואילך`
    : !range.from ? `עד ${formatDate(range.to)}` : `${formatDate(range.from)} – ${formatDate(range.to)}`;
  return <p className="ledger-count" role="status"><span className="text-muted">תקופה: {span}</span> · {count} תנועות · <strong className="mono">{formatCurrency(total)}</strong></p>;
}

/** URL-backed filters: the active selection remains visible when details close. */
export function TransactionFilters({ options, kind = "expenses", categories }: { options: SelectOption[]; kind?: "expenses" | "incomes"; categories?: SelectOption[] }) {
  const { params, set, update, clear } = useTransactionFilters();
  const key = kind === "expenses" ? "category" : "type";
  const uncat = params.get("uncat") === "1";
  const [advancedOpen, setAdvancedOpen] = useState(() => ["from", "to", "recurring"].some(k => params.has(k)));
  // "ללא קטגוריה" and a chosen category exclude each other; an old link carrying both is shown as the server reads it (uncat wins).
  const categoryValue = uncat ? UNCATEGORIZED : params.get("category") ?? "";
  const chooseCategory = (value: string) => update(value === UNCATEGORIZED ? { uncat: "1", category: "" } : { uncat: "", category: value });
  const toggleUncategorized = () => update(uncat ? { uncat: "" } : { uncat: "1", category: "" });
  const labels: Record<string, string> = {
    q: `חיפוש: ${params.get("q") ?? ""}`,
    [key]: String(options.find(o => String(o.value) === params.get(key))?.label ?? "סוג"),
    from: params.get("from") ? `מ־${formatDate(params.get("from")!)}` : "",
    to: params.get("to") ? `עד ${formatDate(params.get("to")!)}` : "",
    uncat: "לא מסווגות", recurring: "תשלומים קבועים",
    ...(kind === "incomes" ? { category: String(categories?.find(o => String(o.value) === params.get("category"))?.label ?? "קטגוריה") } : {}),
    period: params.get("period") === "year" ? "כל השנה" : params.get("period") === "all" ? "כל התקופות" : "",
  };
  const period = params.get("from") || params.get("to") ? "range" : params.get("period") ?? "month";
  const choosePeriod = (value: string) => {
    if (value === "range") { setAdvancedOpen(true); return; }
    update({ from: "", to: "", period: value === "month" ? "" : value });
  };
  const active = Object.keys(labels).filter(k => params.get(k) && !(uncat && k === "category"));
  return <div className="transaction-filters">
    <div className="transaction-filter-main">
      <Input placeholder="חיפוש בתנועות…" aria-label="חיפוש חופשי" value={params.get("q") ?? ""} onChange={e => set("q", e.target.value)}/>
      <Select aria-label="תקופה" value={period} options={PERIODS} onChange={e => choosePeriod(e.target.value)}/>
      {kind === "expenses"
        ? <Select options={withUncategorized(options)} placeholder="כל הקטגוריות" aria-label="סינון לפי קטגוריה" value={categoryValue} onChange={e => chooseCategory(e.target.value)}/>
        : <Select options={options} placeholder="כל הסוגים" aria-label="סינון לפי סוג הכנסה" value={params.get(key) ?? ""} onChange={e => set(key, e.target.value)}/>}
      {kind === "incomes" && categories && <Select options={withUncategorized(categories)} placeholder="כל הקטגוריות" aria-label="סינון לפי קטגוריית הכנסה" value={categoryValue} onChange={e => chooseCategory(e.target.value)}/>}
      <Button variant="outline" aria-pressed={uncat} onClick={toggleUncategorized}>{uncat && <span aria-hidden="true">✓</span>}לא מסווגות</Button>
      <Button variant="outline" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen(open => !open)}><Icon name="filter" size={18}/>עוד מסננים</Button>
    </div>
    {advancedOpen && <div className="transaction-filter-advanced">
      <Input label="מתאריך" aria-label="מתאריך" type="date" value={params.get("from") ?? ""} onChange={e => set("from",e.target.value)}/>
      <Input label="עד תאריך" aria-label="עד תאריך" type="date" value={params.get("to") ?? ""} onChange={e => set("to",e.target.value)}/>
      {kind === "expenses" && <>
        <label className="filter-toggle"><input type="checkbox" checked={params.get("recurring") === "1"} onChange={e => set("recurring",e.target.checked ? "1" : "")}/>רק תשלומים קבועים</label>
      </>}
    </div>}
    {active.length > 0 && <div className="applied-filters" aria-label="מסננים פעילים">
      {active.map(k => <button key={k} className="filter-chip" onClick={() => set(k, "")} aria-label={`הסרת מסנן ${labels[k]}`}>{labels[k]}<span aria-hidden="true">×</span></button>)}
      <Button size="sm" variant="ghost" onClick={clear}>{kind === "expenses" ? "ניקוי מסננים ✕" : "ניקוי הסינון"}</Button>
    </div>}
  </div>;
}
