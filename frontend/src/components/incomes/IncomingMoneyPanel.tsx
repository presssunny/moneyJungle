import { useMemo, useState } from "react";
import { AsyncSection } from "../common/AsyncSection";
import { Button } from "../common/Button";
import { Card } from "../common/Card";
import { Select } from "../common/Select";
import { SkeletonRows } from "../common/Skeleton";
import { Table, type Column } from "../common/Table";
import { useConfirm } from "../../hooks/useConfirm";
import { useAsync } from "../../hooks/useAsync";
import { useMonth } from "../../context/MonthContext";
import { toastApiError } from "../../services/api";
import { BUCKET_LABELS, CLASS_OPTIONS, classifyIncoming, getIncoming, revertIncoming, type DepositClass, type IncomingBucket, type IncomingRow } from "../../services/incoming.service";
import { formatCurrency, formatDate } from "../../utils/format";

const INCOME_TYPE_OPTIONS = [
  { value: "salary", label: "משכורת" }, { value: "business", label: "עבודה / לקוחות" }, { value: "allowance", label: "קצבה / מענק" },
  { value: "interest", label: "ריבית זכות" }, { value: "extra", label: "הכנסה אחרת" },
];
const CARDS: Array<["incomeVerified" | "incomeUnconfirmed" | "pending" | "financing" | "loan" | "transfer" | "reimbursement", string]> = [
  ["incomeVerified", "הכנסה מאומתת"], ["incomeUnconfirmed", "הכנסה — טרם אושרה"], ["pending", "ממתין לסיווג"], ["financing", "החזרי ריבית (מימון)"],
  ["loan", "הלוואות שהתקבלו"], ["transfer", "העברות בין חשבונות"], ["reimbursement", "החזרים כספיים"],
];

/**
 * Every shekel that came into her bank accounts, what it counts as, and why (M6). Only income counts as income; a
 * deposit whose purpose is not proven waits for her. Nothing is classified without her explicit confirmation.
 */
export function IncomingMoneyPanel() {
  const { monthKey, setMonthKey } = useMonth();
  const [view, setView] = useState<"month" | "year">("month");
  const [bucket, setBucket] = useState<"" | IncomingBucket>("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState<DepositClass | "">("");
  const [incomeType, setIncomeType] = useState("salary");
  const confirm = useConfirm();
  const scope = view === "month" ? { month: monthKey } : { year: Number(monthKey.slice(0, 4)) };
  const res = useAsync(() => getIncoming(scope), [view, monthKey], "לא הצלחנו לטעון את התקבולים בבנק");
  const rows = useMemo(() => (res.data?.rows ?? []).filter((r) => !bucket || r.bucket === bucket), [res.data, bucket]);
  const chosen = rows.filter((r) => selected.has(r.id));
  const toggle = (id: number) => setSelected((old) => { const next = new Set(old);if (next.has(id)) next.delete(id);else next.add(id);return next; });

  function apply() {
    if (!target || !chosen.length) return;
    const label = CLASS_OPTIONS.find((o) => o.value === target)!.label;
    const sum = chosen.reduce((s, r) => s + r.amount, 0);
    confirm.ask({ title: "אישור סיווג", confirmLabel: "לסווג",
      message: <>{chosen.length} תקבולים בסך {formatCurrency(sum)} יסווגו כ"{label}"{target === "income" ? ` (${INCOME_TYPE_OPTIONS.find((o) => o.value === incomeType)?.label})` : ""}. התנועות בבנק, התאריכים והיתרות לא משתנים, ואפשר לבטל את הסיווג בכל עת.</> },
    async () => { try { await classifyIncoming(chosen.map((r) => r.id), target, incomeType);setSelected(new Set());res.reload(); } catch (e) { toastApiError(e); } });
  }
  function revert() {
    const decided = chosen.filter((r) => r.decision);
    if (!decided.length) return;
    confirm.ask({ title: "ביטול סיווג ידני", confirmLabel: "לבטל", message: <>הסיווג הידני של {decided.length} תקבולים יבוטל, והם יחזרו למצבם לפני ההחלטה. ההיסטוריה נשמרת.</> },
      async () => { try { await revertIncoming(decided.map((r) => r.id));setSelected(new Set());res.reload(); } catch (e) { toastApiError(e); } });
  }

  const columns: Column<IncomingRow>[] = [
    { key: "pick", header: "", render: (r) => <input type="checkbox" aria-label={`בחירת ${r.description} ${r.date}`} checked={selected.has(r.id)} onChange={() => toggle(r.id)} /> },
    { key: "date", header: "תאריך", render: (r) => formatDate(r.date) },
    { key: "description", header: "תיאור בבנק", render: (r) => <span dir="auto">{r.description || "—"}</span> },
    { key: "account", header: "חשבון", render: (r) => r.account },
    { key: "amount", header: "סכום", align: "left", render: (r) => <span className="mono">{formatCurrency(r.amount)}</span> },
    { key: "bucket", header: "נספר כ־", render: (r) => <>{BUCKET_LABELS[r.bucket]}{r.decision ? " · החלטה שלך" : ""}</> },
    { key: "suggestion", header: "הצעה", render: (r) => r.decision ? "—" : <span className="text-muted">{r.suggestion.label} — {r.suggestion.reason}</span> },
  ];

  return (
    <Card title="כל הכסף שנכנס לבנק">
      {confirm.dialog}
      <div className="incoming-toolbar">
        <Select label="תצוגה" value={view} options={[{ value: "month", label: "חודשית" }, { value: "year", label: "שנתית" }]} onChange={(e) => setView(e.target.value as "month" | "year")} />
        <Select label="סינון" value={bucket} placeholder="הכול" options={Object.entries(BUCKET_LABELS).map(([value, label]) => ({ value, label }))} onChange={(e) => setBucket(e.target.value as IncomingBucket | "")} />
      </div>
      <AsyncSection resource={res} errorTitle="לא הצלחנו לטעון את התקבולים בבנק" skeleton={<SkeletonRows rows={4} />}>
        {(data) => (<>
          <nav className="incoming-months" aria-label="חודשים עם תקבולים או הכנסות">
            {data.availability.months.map((m) => <button key={m} type="button" className={m === monthKey ? "chip active" : "chip"} aria-current={m === monthKey ? "true" : undefined} onClick={() => setMonthKey(m)}>{m}</button>)}
          </nav>
          {!data.rows.length && <p className="text-muted">אין תקבולים {view === "month" ? "בחודש הזה" : "בשנה הזו"}. החודשים שיש בהם נתונים מסומנים למעלה.</p>}
          <div className="incoming-totals">{CARDS.filter(([k]) => data.totals[k].count).map(([k, label]) => <div key={k}><span className="text-muted">{label}</span> <strong className="mono">{formatCurrency(data.totals[k].amount)}</strong> <span className="text-muted">({data.totals[k].count})</span></div>)}</div>
          {!data.completeness.complete && <p role="status" className="incoming-completeness">
            התמונה עדיין לא שלמה: {data.completeness.pending.count} תקבולים ({formatCurrency(data.completeness.pending.amount)}) ממתינים לסיווג ואינם נספרים כהכנסה
            {data.completeness.unconfirmed.count ? <>, ו־{data.completeness.unconfirmed.count} ({formatCurrency(data.completeness.unconfirmed.amount)}) נספרים כהכנסה בלי שאושרו</> : null}.</p>}
          {view === "year" && data.monthly.length > 0 && <Table rowKey={(m) => m.month} rows={data.monthly} columns={[
            { key: "m", header: "חודש", render: (m) => m.month }, { key: "i", header: "הכנסה", align: "left", render: (m) => formatCurrency((m.incomeVerified ?? 0) + (m.incomeUnconfirmed ?? 0)) },
            { key: "p", header: "ממתין", align: "left", render: (m) => formatCurrency(m.pending ?? 0) }, { key: "o", header: "לא הכנסה", align: "left", render: (m) => formatCurrency((m.financing ?? 0) + (m.loan ?? 0) + (m.transfer ?? 0) + (m.reimbursement ?? 0)) },
          ]} />}
          <div className="incoming-actions">
            <Select label="לסווג את הנבחרים כ־" value={target} placeholder="בחירת סיווג" options={CLASS_OPTIONS} onChange={(e) => setTarget(e.target.value as DepositClass)} />
            {target === "income" && <Select label="סוג ההכנסה" value={incomeType} options={INCOME_TYPE_OPTIONS} onChange={(e) => setIncomeType(e.target.value)} />}
            <Button disabled={!target || !chosen.length} onClick={apply}>סיווג {chosen.length || ""} נבחרים</Button>
            <Button variant="outline" disabled={!chosen.some((r) => r.decision)} onClick={revert}>ביטול סיווג ידני</Button>
          </div>
          <Table rowKey={(r) => r.id} rows={rows} columns={columns} pageSize={50} />
        </>)}
      </AsyncSection>
    </Card>
  );
}
