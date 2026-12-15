import { useState } from "react";
import { AsyncSection } from "../common/AsyncSection";
import { Button } from "../common/Button";
import { Card } from "../common/Card";
import { Select } from "../common/Select";
import { SkeletonRows } from "../common/Skeleton";
import { Table, type Column } from "../common/Table";
import { useAsync } from "../../hooks/useAsync";
import { useConfirm } from "../../hooks/useConfirm";
import { toastApiError } from "../../services/api";
import { STATUS_LABELS, getLoanReconciliation, matchInstallment, unmatchInstallments, type BankLine, type Installment, type LoanReconciliation } from "../../services/loanReconciliation.service";
import { areAmountsMasked, formatCurrency, formatDate } from "../../utils/format";

/**
 * Scheduled installments next to the bank payments that actually went out (M7.4). Paid means a bank payment she
 * confirmed — never a passed date, never a look-alike amount. Matching and undoing both ask first; money never moves here.
 */
/** How much of the calculated balance rests on bank-verified payments — said plainly, never rounded up to "verified". */
function verificationNote(l: LoanReconciliation, today = new Date().toISOString().slice(0, 10)): string {
  const due = l.installments.filter((x) => x.date.slice(0, 10) <= today).length;
  if (l.counts.paid === 0) return "אין עדיין תשלום מאומת מול הבנק — היתרה המחושבת נשענת על לוח הסילוקין בלבד, והיתרה כולה לא אומתה מול הבנק.";
  return `אימות חלקי: ${l.counts.paid} מתוך ${due} תשלומים שמועדם הגיע אומתו מול הבנק${l.counts.partial ? ` (${l.counts.partial} חלקית)` : ""}. זו יתרה מחושבת מהתשלומים שאומתו — לא יתרה שהבנק אישר.`;
}

export function LoanReconciliationPanel() {
  const res = useAsync(getLoanReconciliation, [], "לא הצלחנו לטעון את התאמת ההלוואות", ["loans", "bank", "imports"]);
  const confirm = useConfirm();
  const [manual, setManual] = useState<Record<number, string>>({});
  const run = (fn: () => Promise<unknown>) => async () => { try { await fn();res.reload(); } catch (e) { toastApiError(e); } };

  function accept(x: Installment, ids: number[], amount: number, how: string) {
    confirm.ask({ title: "שיוך תשלום הלוואה", confirmLabel: "לשייך",
      message: <>תשלום מס׳ {x.number} ({formatDate(x.date)}, {formatCurrency(x.total)}) ישויך ל־{ids.length} תנועות בנק בסך {formatCurrency(amount)} ({how}). שום סכום, יתרה או רשומה לא משתנים, ואפשר לבטל.</> },
    run(() => matchInstallment(x.entryId, ids)));
  }
  function undo(x: Installment) {
    confirm.ask({ title: "ביטול שיוך", confirmLabel: "לבטל", message: <>השיוך של תשלום מס׳ {x.number} יבוטל. ההיסטוריה נשמרת.</> }, run(() => unmatchInstallments([x.entryId])));
  }

  const columns = (free: BankLine[]): Column<Installment>[] => [
    { key: "n", header: "#", render: (x) => x.number },
    { key: "date", header: "מועד בלוח", render: (x) => formatDate(x.date) },
    { key: "total", header: "לפי הלוח", align: "left", render: (x) => <span className="mono" title={areAmountsMasked() ? undefined : `קרן ${x.principal} · ריבית ${x.interest}`}>{formatCurrency(x.total)}</span> },
    { key: "actual", header: "בפועל בבנק", align: "left", render: (x) => x.matched ? <span className="mono">{formatCurrency(x.matched.amount)}</span> : "—" },
    { key: "status", header: "סטטוס", render: (x) => STATUS_LABELS[x.status] },
    { key: "act", header: "", render: (x) => x.matched ? <Button size="sm" variant="outline" onClick={() => undo(x)}>ביטול שיוך</Button>
      : x.proposal ? <Button size="sm" onClick={() => accept(x, x.proposal!.bankTransactionIds, x.proposal!.amount, "מספר הלוואה, תאריך וסכום תואמים")}>אישור התאמה</Button>
      : x.status === "overdue_unverified" && free.length ? <span className="incoming-actions">
          <Select label={`תנועה לתשלום ${x.number}`} value={manual[x.entryId] ?? ""} placeholder={x.ambiguous ? `${x.ambiguous} אפשרויות — לבחור` : "בחירה ידנית"} options={free.map((b) => ({ value: String(b.id), label: `${formatDate(b.date)} · ${formatCurrency(b.amount)}${b.loanRef ? ` · ${b.loanRef}` : ""}` }))} onChange={(e) => setManual((m) => ({ ...m, [x.entryId]: e.target.value }))} />
          <Button size="sm" variant="outline" disabled={!manual[x.entryId]} onClick={() => { const b = free.find((f) => String(f.id) === manual[x.entryId]);if (b) accept(x, [b.id], b.amount, "בחירה ידנית"); }}>שיוך</Button>
        </span> : null },
  ];

  const loanCard = (l: LoanReconciliation, free: BankLine[]) => (
    <section key={l.loanId} aria-label={`התאמת ${l.name}`} className="loan-reconciliation">
      <h3>{l.name}{l.loanNumber ? ` · ${l.loanNumber}` : ""}</h3>
      <div className="incoming-totals">
        <div><span className="text-muted">התשלום הבא</span> <strong className="mono">{l.nextScheduled ? `${formatCurrency(l.nextScheduled.total)} · ${formatDate(l.nextScheduled.date)}` : "—"}</strong></div>
        <div><span className="text-muted">יתרה לפי המקור</span> <strong className="mono">{l.reportedBalance === null ? "לא ידוע" : formatCurrency(l.reportedBalance)}</strong> <span className="uncert-badge uncert-badge-reported">דיווח המקור</span></div>
        <div><span className="text-muted">יתרה מחושבת מתשלומים שאומתו</span> <strong className="mono">{l.verifiedOutstanding === null ? "לא ידוע" : formatCurrency(l.verifiedOutstanding)}</strong> <span className="uncert-badge uncert-badge-estimated">מחושב</span></div>
        <div><span className="text-muted">אומתו / חלקי / עבר המועד</span> <strong>{l.counts.paid} / {l.counts.partial} / {l.counts.overdue}</strong></div>
      </div>
      {/* M7.5b: a balance is never "bank-verified" here — at most it is calculated from the payments that were verified. */}
      <p role="note" className="loan-verification-note">{verificationNote(l)}</p>
      {!l.evidenceAvailable && <p className="text-muted">להלוואה אין מספר הלוואה, ולכן אין הצעות התאמה אוטומטיות — אפשר לשייך ידנית.</p>}
      {l.fees.length > 0 && <p className="text-muted">עמלות שאומתו בבנק: {formatCurrency(l.fees.reduce((s, f) => s + f.amount, 0))} ({l.fees.length}) — הוצאות מימון.</p>}
      <Table rowKey={(x) => x.entryId} rows={l.installments} columns={columns(free)} pageSize={12} />
    </section>
  );

  return (
    <Card title="התאמת תשלומי הלוואות מול הבנק">
      {confirm.dialog}
      <AsyncSection resource={res} errorTitle="לא הצלחנו לטעון את התאמת ההלוואות" skeleton={<SkeletonRows rows={4} />}>
        {(data) => (<>
          {data.loans.map((l) => loanCard(l, data.unmatchedBank))}
          <h3>תשלומי הלוואה בבנק שלא שויכו ({data.unmatchedBank.length})</h3>
          {data.unmatchedBank.length ? <Table rowKey={(b) => b.id} rows={data.unmatchedBank} pageSize={10} columns={[
            { key: "d", header: "תאריך", render: (b) => formatDate(b.date) }, { key: "t", header: "תיאור בבנק", render: (b) => <span dir="auto">{b.description}</span> },
            { key: "r", header: "מס׳ הלוואה", render: (b) => b.loanRef ?? "—" }, { key: "a", header: "סכום", align: "left", render: (b) => <span className="mono">{formatCurrency(b.amount)}</span> },
          ]} /> : <p className="text-muted">כל תשלומי ההלוואה בבנק שויכו.</p>}
          {(data.unattributedFees.length > 0 || data.unattributedInterestRefunds.length > 0) && <p className="text-muted">
            עמלות ({data.unattributedFees.length}) והחזרי ריבית ({data.unattributedInterestRefunds.length}) בלי מספר הלוואה — נספרים במימון, ולא שויכו להלוואה מסוימת.</p>}
        </>)}
      </AsyncSection>
    </Card>
  );
}
