import { useId, useState } from "react";
import { AsyncSection } from "../common/AsyncSection";
import { Loading } from "../common/Loading";
import { SegmentedControl } from "../common/SegmentedControl";
import type { AsyncResource } from "../../hooks/useAsync";
import type { DashboardCharts } from "../../types/dashboard.types";
import { formatCurrency, formatMonthKey } from "../../utils/format";
import { MonthlyTrendChart, SERIES_LABEL, type TrendRow, type TrendSeries } from "./MonthlyTrendChart";

const OPTIONS: Array<{ value: TrendSeries; label: string }> = [
  { value: "all", label: "הכול" },
  { value: "income", label: "הכנסות" },
  { value: "expense", label: "הוצאות" },
];

/**
 * The six-month trend of the summary's own monthly totals (server figures only — no difference is computed in the browser;
 * a surplus series returns when the server sends one).
 * The data table under the chart is the accessible reading of the same points.
 */
export default function TrendTile({ charts, partialMonth }: { charts: AsyncResource<DashboardCharts>; partialMonth: string | null }) {
  const [series, setSeries] = useState<TrendSeries>("all");
  const captionId = useId();
  return <AsyncSection resource={charts} errorTitle="הגרף לא נטען" skeleton={<Loading />}>{(data) => {
    const rows: TrendRow[] = data.trend;
    if (!rows.length) return <p className="text-muted">אין עדיין חודשים עם נתונים להצגה בגרף.</p>;
    const first = rows[0].monthKey, last = rows[rows.length - 1].monthKey;
    return <>
      <div className="cc-chart-controls">
        <SegmentedControl label="מה להציג בגרף" value={series} onChange={setSeries} options={OPTIONS} />
      </div>
      <figure className="cc-chart" aria-labelledby={captionId}>
        <MonthlyTrendChart data={rows} series={series} partialMonth={partialMonth} />
        <figcaption id={captionId} className="text-muted">
          {formatMonthKey(first)}–{formatMonthKey(last)}, לפי הסכומים הרשומים בכל חודש.
          {partialMonth && rows.some((r) => r.monthKey === partialMonth) && ` ${formatMonthKey(partialMonth)} מכוסה חלקית בדוחות הבנק ומסומן "חלקי".`}
        </figcaption>
      </figure>
      <table className="sr-only">
        <caption>נתוני הגרף לפי חודש</caption>
        <thead><tr><th scope="col">חודש</th><th scope="col">{SERIES_LABEL.income}</th><th scope="col">{SERIES_LABEL.expense}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.monthKey}><th scope="row">{formatMonthKey(r.monthKey)}{r.monthKey === partialMonth ? " (חלקי)" : ""}</th><td>{formatCurrency(r.income)}</td><td>{formatCurrency(r.expense)}</td></tr>)}</tbody>
      </table>
    </>;
  }}</AsyncSection>;
}
