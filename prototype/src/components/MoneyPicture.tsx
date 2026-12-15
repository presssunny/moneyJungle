import type { ReactNode } from "react";
import { useData } from "../data";
import type { LoanPaymentRow } from "../data/types";
import { Icon } from "./Icon";
import { CONCEPTS, type ConceptId } from "./Concepts";
import { Money } from "./ui";

const exactOf = (c: number): boolean => c % 100 !== 0;

function Cents({ c, testId }: { c: number | null; testId?: string }) {
  return (
    <span data-testid={testId} data-cents={c ?? undefined}>
      <Money v={c === null ? null : c / 100} signed exact={c !== null && exactOf(c)} />
    </span>
  );
}

function Cell({ scope, concept, c, note }: { scope: string; concept: ConceptId; c: number | null; note: ReactNode }) {
  return (
    <div className="pj-mp-cell" data-testid={`${scope}-mp-${concept}`}>
      <span className="pj-kpi-label">{CONCEPTS[concept].name}</span>
      <span className="pj-kpi-value" data-testid={`${scope}-mp-${concept}-value`} data-cents={c ?? undefined}>
        <Money v={c === null ? null : c / 100} size="kpi" signed exact={c !== null && exactOf(c)} />
      </span>
      <span className="pj-kpi-sub">{note}</span>
    </div>
  );
}

export function LoanPaymentTable({ scope }: { scope: string }) {
  const d = useData();
  const rows: LoanPaymentRow[] = d.loanPayments;
  if (rows.length === 0) return <p className="pj-sub" data-testid={`${scope}-lp-empty`}>אין תשלומי הלוואה בחודש הזה, או שהם עוד לא ידועים.</p>;
  return (
    <div className="pj-tablewrap">
      <table className="pj-table pj-table-compact" data-testid={`${scope}-lp`}>
        <caption className="pj-sr">פירוט תשלומי הלוואה בחודש: קרן וריבית</caption>
        <thead><tr><th>הלוואה</th><th className="pj-numcol">תשלום מלא</th><th className="pj-numcol">קרן</th><th className="pj-numcol">ריבית</th><th>בדיקה</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const known = r.principalCents !== null && r.interestCents !== null;
            return (
              <tr key={r.id} data-testid={`${scope}-lp-${r.id}`} data-split={known ? "known" : "unknown"}>
                <td>{r.loanName}</td>
                <td className="pj-numcol"><Cents c={r.paymentCents} testId={`${scope}-lp-payment-${r.id}`} /></td>
                <td className="pj-numcol">{known ? <Cents c={r.principalCents} testId={`${scope}-lp-principal-${r.id}`} /> : <span className="pj-sub" data-testid={`${scope}-lp-unknown-${r.id}`}>פיצול לא ידוע</span>}</td>
                <td className="pj-numcol">{known ? <Cents c={r.interestCents} testId={`${scope}-lp-interest-${r.id}`} /> : <span className="pj-sub">פיצול לא ידוע</span>}</td>
                <td>{!known ? <span className="pj-sub">התשלום המלא נכלל בתזרים</span> : r.reconciled ? <span className="pj-recon-ok"><Icon name="check-circle" size={14} /> קרן + ריבית = התשלום</span> : <span className="pj-recon-bad"><Icon name="alert" size={14} /> אינו מתאזן</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Three different numbers side by side, with the line that bridges the first two. The bridge arrives as cents from the server DTO. */
export function MoneyPicture({ scope }: { scope: "home" | "budgets" }) {
  const d = useData();
  const m = d.moneyPicture;
  if (!d.summary.hasData) return null;
  const known = m.incomeMinusExpenseCents !== null && m.principalCents !== null && m.unsplitCents !== null && m.cashFlowCents !== null;
  return (
    <section className="pj-mp" data-testid={`${scope}-money-picture`} aria-label="שלושה מספרים שונים על הכסף">
      <div className="pj-mp-grid">
        <Cell scope={scope} concept="income_minus_expense" c={m.incomeMinusExpenseCents} note="חשבונאי: קרן אינה הוצאה" />
        <Cell scope={scope} concept="cash_flow" c={m.cashFlowCents} note="כולל החזר קרן" />
        <Cell scope={scope} concept="bank_balance" c={m.bankBalanceCents} note={m.bankAsOf ? <>נכון ל־<bdi className="pj-num">{m.bankAsOf}</bdi></> : "אין חשבון בנק"} />
      </div>
      <p className="pj-mp-recon" data-testid={`${scope}-mp-reconcile`}>
        {known ? (
          <>
            <span>{CONCEPTS.income_minus_expense.name}</span> <Cents c={m.incomeMinusExpenseCents} testId={`${scope}-mp-recon-a`} />
            {" − "}<span>החזר קרן של הלוואות</span> <Cents c={m.principalCents} testId={`${scope}-mp-recon-principal`} />
            {(m.unsplitCents ?? 0) > 0 && <>{" − "}<span>תשלום הלוואה בפיצול לא ידוע</span> <Cents c={m.unsplitCents} testId={`${scope}-mp-recon-unsplit`} /></>}
            {" = "}<span>{CONCEPTS.cash_flow.name}</span> <Cents c={m.cashFlowCents} testId={`${scope}-mp-recon-b`} />
          </>
        ) : <span className="pj-sub">אין עדיין נתונים כדי להתאים בין שני המספרים.</span>}
      </p>
      {known && (m.unsplitCents ?? 0) > 0 && <p className="pj-sub" data-testid={`${scope}-mp-unsplit-note`}>חלק מהתשלום הזה אולי ריבית, ולכן הוא עדיין לא נספר כהוצאה. הוא כבר נכלל במלואו בתזרים.</p>}
      <details className="pj-mp-loans" data-testid={`${scope}-mp-loans`}>
        <summary>החזרי הלוואות בתזרים: קרן וריבית</summary>
        <LoanPaymentTable scope={`${scope}-mp`} />
      </details>
    </section>
  );
}
