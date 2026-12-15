import { useData } from "../data";
import type { BudgetOverview } from "../data/types";
import type { ToneStatus } from "../types";
import { budgetTone, toneStatusOf } from "./tone";
import { ChipView } from "./ui";

export const overviewTone = (o: BudgetOverview): ToneStatus => toneStatusOf({ status: o.status, spentCents: o.cents.budgeted });

/** Dashboard KPI for how much of the budget is used; the ring beside it reads the same tone. */
export function BudgetUseKpi({ scope }: { scope: "home" | "budgets" }) {
  const d = useData();
  if (!d.summary.hasData) return null;
  const tone = overviewTone(d.budgetOverview);
  const t = budgetTone(tone);
  const pct = d.summary.budgetUsePct;
  return (
    <div className="pj-fig pj-kpi-use" data-testid={`kpi-budget-use-${scope}`} data-tone={tone}>
      <span className="pj-kpi-label">ניצול התקציב</span>
      <span className="pj-kpi-value">{pct === null ? <span className="pj-sub">אין אחוז</span> : <bdi className="pj-num">{pct}%</bdi>}</span>
      <ChipView def={{ label: t.label, icon: t.icon, cls: t.cls, hint: "מצב הניצול של כל התקציב יחד, לפי אותם ספים של קטגוריה." }} size="sm" inert tone={tone} />
    </div>
  );
}
