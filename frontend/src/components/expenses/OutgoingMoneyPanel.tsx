import { useMemo, useState } from "react";
import { AsyncSection } from "../common/AsyncSection";
import { Button } from "../common/Button";
import { Card } from "../common/Card";
import { Select } from "../common/Select";
import { SkeletonRows } from "../common/Skeleton";
import { Table, type Column } from "../common/Table";
import { BulkCategoryBar } from "./BulkCategoryBar";
import { useConfirm } from "../../hooks/useConfirm";
import { useAsync } from "../../hooks/useAsync";
import { useLookups } from "../../hooks/useLookups";
import { useMonth } from "../../context/MonthContext";
import { toastApiError } from "../../services/api";
import { OUT_BUCKET_LABELS, WITHDRAWAL_OPTIONS, allocateCash, classifyOutgoing, getOutgoing, revertOutgoing, unallocateCash, type OutgoingBucket, type OutgoingRow, type WithdrawalClass } from "../../services/outgoing.service";
import { formatCurrency, formatDate } from "../../utils/format";

const CARDS: OutgoingBucket[] = ["spending", "cash", "transfer", "pending", "savings", "loan", "financing", "card", "internal"];
const SPENDING = new Set(["expense", "cash_withdrawal", "transfer_out", "gift"]);

/**
 * Every shekel that left her bank accounts, what it counts as, and why (M7.3). Money out whose purpose is not proven
 * waits for her; cash she itemized by hand lowers a withdrawal only through an association she confirms. Nothing is
 * classified, tied or reverted without her explicit confirmation, and the bank rows themselves never change.
 */
export function OutgoingMoneyPanel() {
  const { monthKey } = useMonth();
  const { expenseCategories } = useLookups();
  const [view, setView] = useState<"month" | "year">("month");
  const [accountId, setAccountId] = useState("");
  const [bucket, setBucket] = useState<"" | OutgoingBucket>("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState<WithdrawalClass | "">("");
  const [cashPick, setCashPick] = useState<Set<number>>(new Set());
  const confirm = useConfirm();
  const scope = { ...(view === "month" ? { month: monthKey } : { year: Number(monthKey.slice(0, 4)) }), ...(accountId ? { accountId: Number(accountId) } : {}) };
  const res = useAsync(() => getOutgoing(scope), [view, monthKey, accountId], "לא הצלחנו לטעון את התשלומים מהבנק");
  const rows = useMemo(() => (res.data?.rows ?? []).filter((r) => !bucket || r.bucket === bucket), [res.data, bucket]);
  const chosen = rows.filter((r) => selected.has(r.id));
  const toggle = (set: typeof setSelected, id: number) => set((old) => { const next = new Set(old);if (next.has(id)) next.delete(id);else next.add(id);return next; });
  const done = () => { setSelected(new Set());setCashPick(new Set());res.reload(); };
  const run = (fn: () => Promise<unknown>) => async () => { try { await fn();done(); } catch (e) { toastApiError(e); } };
  const sumOf = (list: Array<{ amount: number }>) => list.reduce((s, r) => s + r.amount, 0);

  function apply() {
    if (!target || !chosen.length) return;
    const label = WITHDRAWAL_OPTIONS.find((o) => o.value === target)!.label;
    confirm.ask({ title: "אישור סיווג", confirmLabel: "לסווג",
      message: <>{chosen.length} תשלומים בסך {formatCurrency(sumOf(chosen))} יסווגו כ"{label}". התנועות בבנק, התאריכים והיתרות לא משתנים, ואפשר לבטל את הסיווג בכל עת.</> },
    run(() => classifyOutgoing(chosen.map((r) => r.id), target)));
  }
  function revert() {
    const decided = chosen.filter((r) => r.decision);
    if (!decided.length) return;
    confirm.ask({ title: "ביטול סיווג ידני", confirmLabel: "לבטל", message: <>הסיווג הידני של {decided.length} תשלומים יבוטל, והם יחזרו למצבם לפני ההחלטה. ההיסטוריה נשמרת.</> },
      run(() => revertOutgoing(decided.map((r) => r.id))));
  }
  const withdrawal = chosen.length === 1 && chosen[0]!.resolution === "cash_withdrawal" ? chosen[0]! : null;
  function tieCash(manual: Array<{ id: number; amount: number }>) {
    if (!withdrawal || !manual.length) return;
    confirm.ask({ title: "שיוך הוצאות מזומן למשיכה", confirmLabel: "לשייך",
      message: <>{manual.length} הוצאות מזומן בסך {formatCurrency(sumOf(manual))} ישויכו למשיכה מ־{formatDate(withdrawal.date)} ({formatCurrency(withdrawal.amount)}). המשיכה תיספר רק ביתרה שלא פורטה, כך שאף שקל לא נספר פעמיים. אפשר לבטל את השיוך.</> },
    run(() => allocateCash(withdrawal.id, manual.map((e) => e.id))));
  }
  function untieCash(expenseIds: number[]) {
    confirm.ask({ title: "ביטול שיוך מזומן", confirmLabel: "לבטל", message: <>השיוך של {expenseIds.length} הוצאות מזומן יבוטל, והמשיכה תיספר שוב במלואה.</> },
      run(() => unallocateCash(expenseIds)));
  }

  const columns: Column<OutgoingRow>[] = [
    { key: "pick", header: "", render: (r) => r.classifiable ? <input type="checkbox" aria-label={`בחירת ${r.description} ${r.date}`} checked={selected.has(r.id)} onChange={() => toggle(setSelected, r.id)} /> : null },
    { key: "date", header: "תאריך", render: (r) => formatDate(r.date) },
    { key: "description", header: "תיאור בבנק", render: (r) => <span dir="auto">{r.description || "—"}</span> },
    { key: "account", header: "חשבון", render: (r) => r.account },
    { key: "amount", header: "סכום", align: "left", render: (r) => <span className="mono">{formatCurrency(r.amount)}</span> },
    { key: "bucket", header: "נספר כ־", render: (r) => <>{OUT_BUCKET_LABELS[r.bucket]}{r.decision ? " · החלטה שלך" : ""}{r.cash ? ` · ${formatCurrency(r.cash.total)} פורטו` : ""}</> },
    { key: "suggestion", header: "הצעה", render: (r) => !r.classifiable ? <span className="text-muted">מסווג במסך ההתאמה</span> : r.decision ? "—" : <span className="text-muted">{r.suggestion.label} — {r.suggestion.reason}</span> },
  ];

  return (
    <Card title="כל הכסף שיצא מהבנק">
      {confirm.dialog}
      <div className="incoming-toolbar">
        <Select label="תצוגה" value={view} options={[{ value: "month", label: "חודשית" }, { value: "year", label: "שנתית" }]} onChange={(e) => setView(e.target.value as "month" | "year")} />
        <Select label="חשבון" value={accountId} placeholder="כל החשבונות" options={(res.data?.availability.accounts ?? []).map((a) => ({ value: String(a.id), label: a.name }))} onChange={(e) => setAccountId(e.target.value)} />
        <Select label="סינון סיווג" value={bucket} placeholder="הכול" options={Object.entries(OUT_BUCKET_LABELS).map(([value, label]) => ({ value, label }))} onChange={(e) => setBucket(e.target.value as OutgoingBucket | "")} />
      </div>
      <AsyncSection resource={res} errorTitle="לא הצלחנו לטעון את התשלומים מהבנק" skeleton={<SkeletonRows rows={4} />}>
        {(data) => {
          const free = data.manualExpenses.filter((e) => !e.tied);
          const tiedHere = withdrawal?.cash?.expenseIds ?? [];
          return (<>
            {!data.rows.length && <p className="text-muted">אין תשלומים מהבנק {view === "month" ? "בחודש הזה" : "בשנה הזו"}.</p>}
            <div className="incoming-totals">{CARDS.filter((k) => data.totals[k].count).map((k) => <div key={k}><span className="text-muted">{OUT_BUCKET_LABELS[k]}</span> <strong className="mono">{formatCurrency(data.totals[k].amount)}</strong> <span className="text-muted">({data.totals[k].count})</span></div>)}</div>
            {data.totals.pending.count > 0 && <p role="status" className="incoming-completeness">
              {data.totals.pending.count} תשלומים ({formatCurrency(data.totals.pending.amount)}) ממתינים לסיווג ואינם נספרים כהוצאה עד שתחליטי מה הם.</p>}
            <div className="incoming-actions">
              <Select label="לסווג את הנבחרים כ־" value={target} placeholder="בחירת סיווג" options={WITHDRAWAL_OPTIONS} onChange={(e) => setTarget(e.target.value as WithdrawalClass)} />
              <Button disabled={!target || !chosen.length} onClick={apply}>סיווג {chosen.length || ""} נבחרים</Button>
              <Button variant="outline" disabled={!chosen.some((r) => r.decision)} onClick={revert}>ביטול סיווג ידני</Button>
            </div>
            {/* A category applies to what counts as spending; the row's own expense record carries it. Anything else she picked
                is named, not silently dropped (M7.5b). */}
            <BulkCategoryBar selected={chosen.filter((r) => r.expenseId && SPENDING.has(r.resolution ?? "")).map((r) => ({ id: r.expenseId!, amount: r.amount, source: "bank_import", businessName: r.description }))}
              blocked={{ count: chosen.filter((r) => !(r.expenseId && SPENDING.has(r.resolution ?? ""))).length,
                reason: "קטגוריה ניתנת רק לתשלום שסווג כהוצאה, משיכת מזומן, העברה לאחרים או מתנה — יש לסווג אותו קודם (למעלה)" }}
              categories={expenseCategories} onDone={done} label="שיוך הנבחרים מהבנק לקטגוריה" />
            {withdrawal && <section aria-label="שיוך הוצאות מזומן" className="incoming-actions">
              <span>הוצאות מזומן שנרשמו ידנית ({free.length}):</span>
              {free.map((e) => <label key={e.id}><input type="checkbox" checked={cashPick.has(e.id)} onChange={() => toggle(setCashPick, e.id)} /> {formatDate(e.date)} {e.name} {formatCurrency(e.amount)}</label>)}
              <Button disabled={!cashPick.size} onClick={() => tieCash(free.filter((e) => cashPick.has(e.id)))}>שיוך למשיכה</Button>
              {tiedHere.length > 0 && <Button variant="outline" onClick={() => untieCash(tiedHere)}>ביטול שיוך ({tiedHere.length})</Button>}
            </section>}
            <Table rowKey={(r) => r.id} rows={rows} columns={columns} pageSize={50} />
          </>);
        }}
      </AsyncSection>
    </Card>
  );
}
