import { useState } from "react";
import { CatIcon } from "../components/BudgetBits";
import { Section } from "../components/feedback";
import { Button, Card, Money } from "../components/ui";
import { useData } from "../data";
import type { CompareRow } from "../data/types";
import { monthLabel, shiftMonth } from "../lib/format";
import { useApp } from "../state/AppState";

/** A real zero is "₪0 בפועל"; a missing amount is "אין נתון". The two are never the same text. */
function Amount({ v }: { v: number | null }) {
  if (v === null) return <span className="pj-sub">אין נתון</span>;
  if (v === 0) return <><Money v={0} /> בפועל</>;
  return <Money v={v} exact={!Number.isInteger(v)} />;
}

function PctCell({ r }: { r: CompareRow }) {
  if (r.pct === null) {
    return (
      <>
        <span data-testid={`cmp-pct-${r.id}`}>—</span>
        {r.reason && <small className="pj-sub pj-block" data-testid={`cmp-reason-${r.id}`}>{r.reason}</small>}
      </>
    );
  }
  const sign = r.pct > 0 ? "+" : r.pct < 0 ? "−" : "";
  return <span data-testid={`cmp-pct-${r.id}`}><bdi className="pj-num">{`${sign}${Math.abs(r.pct)}%`}</bdi></span>;
}

/** Unchanged means both months are known and equal; a real zero stays visible because "₪0 בפועל" is itself a fact to check. */
const unchanged = (r: CompareRow): boolean => r.delta === 0 && r.current !== 0;

export function BudgetCompare() {
  const d = useData();
  const { month } = useApp();
  const [showSame, setShowSame] = useState(false);
  if (!d.summary.hasData) return null;
  const sameCount = d.compare.filter(unchanged).length;
  const rows = showSame ? d.compare : d.compare.filter((r) => !unchanged(r));
  return (
    <Card id="budget-compare-card" title={`השוואה לחודש הקודם: ${monthLabel(month)} מול ${monthLabel(shiftMonth(month, -1))}`}>
      <Section id="budget-compare" title="ההשוואה לחודש הקודם" minHeight={160}>
        {sameCount > 0 && (
          <div className="pj-row-gap">
            <Button size="sm" variant="ghost" icon={showSame ? "chevron-up" : "chevron-down"} aria-expanded={showSame} aria-controls="cmp-body" data-testid="cmp-nochange-toggle" onClick={() => setShowSame(!showSame)}>
              {showSame ? "הסתרת" : "הצגת"} <bdi className="pj-num">{sameCount}</bdi> קטגוריות ללא שינוי
            </Button>
            <span className="pj-sub" data-testid="cmp-nochange-note">{showSame ? "מוצגות כל הקטגוריות." : "קטגוריות ללא שינוי מוסתרות בלבד ולא נמחקו."}</span>
          </div>
        )}
        <div className="pj-tablewrap">
          <table className="pj-table pj-table-compact pj-cmp" data-testid="cmp-table">
            <caption className="pj-sr">השוואת הוצאות לפי קטגוריה</caption>
            <thead>
              <tr><th>קטגוריה</th><th className="pj-numcol">חודש קודם</th><th className="pj-numcol">החודש</th><th className="pj-numcol">שינוי ₪</th><th className="pj-numcol">שינוי %</th></tr>
            </thead>
            <tbody id="cmp-body">
              {rows.map((r) => (
                <tr key={r.id} data-testid={`cmp-${r.id}`}>
                  <td><span className="pj-row-name"><CatIcon icon={r.icon} />{r.name}</span></td>
                  <td className="pj-numcol"><span data-testid={`cmp-prev-${r.id}`}><Amount v={r.previous} /></span></td>
                  <td className="pj-numcol"><span data-testid={`cmp-curr-${r.id}`}><Amount v={r.current} /></span></td>
                  <td className="pj-numcol"><span data-testid={`cmp-delta-${r.id}`}>{r.delta === null ? "—" : <Money v={r.delta} signed tone="auto" exact={!Number.isInteger(r.delta)} />}</span></td>
                  <td className="pj-numcol"><PctCell r={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="pj-sub" data-testid="cmp-note">הוצאות החודש הקודם אינן יעדי תקציב. העתקת יעדים היא פעולה נפרדת, בכפתור "העתקה מהחודש הקודם".</p>
        <p className="pj-sub">שינוי מוצג רק כששני החודשים מכוסים במלואם. אחוז מוצג רק כשהחודש הקודם ידוע וגדול מאפס.</p>
      </Section>
    </Card>
  );
}
