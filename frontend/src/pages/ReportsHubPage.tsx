import { AsyncSection } from "../components/common/AsyncSection";
import { SkeletonCard } from "../components/common/Skeleton";
import { TabbedHub } from "../components/common/TabbedHub";
import { SummaryCard } from "../components/dashboard/SummaryCard";
import { useMonth } from "../context/MonthContext";
import { useAsync } from "../hooks/useAsync";
import { getMonthlyReport, getTrendReport } from "../services/finance.service";
import type { TrendRow } from "../types/models";
import { formatCurrency, formatMonthKey } from "../utils/format";
import ComparisonPage from "./ComparisonPage";
import ReportsPage from "./ReportsPage";
import ForecastPage from "./ForecastPage";
import { useSearchParams } from "react-router-dom";

/** Months that actually have activity — averaging over empty months would understate. */
function activeMonths(trend: TrendRow[]): TrendRow[] {
  return trend.filter((row) => row.recordedSpending != null);
}

/**
 * טאב "דוחות" (IA §7) — the historical tab: "what happens over time, am I
 * improving?". No "right now" metric belongs here and none of these four KPIs is
 * a card on another tab (§1.1). All derive from the existing reports endpoints.
 */
export default function ReportsHubPage() {
  const { monthKey } = useMonth();
  return <ReportsMonthHub key={monthKey} monthKey={monthKey} />;
}

function ReportsMonthHub({ monthKey }: { monthKey: string }) {
  const [params] = useSearchParams();
  const trendRes = useAsync(() => getTrendReport(monthKey), [monthKey], "לא הצלחנו לטעון את הדוח");
  const reportRes = useAsync(() => getMonthlyReport(monthKey), [monthKey], "לא הצלחנו לטעון את הדוח");

  return (
    <>


      <TabbedHub
        overview={params.get("tab") !== "forecast" && <div className="kpi-row">
        <AsyncSection
          resource={trendRes}
          errorTitle="לא הצלחנו לטעון את הדוח"
          skeleton={<SkeletonCard />}
          isEmpty={(data) => activeMonths(data).length < 2}
          emptyState={
            <SummaryCard
              label="דוח 12 חודשים"
              value="—"
              certainty="unknown"
              sub="צריך לפחות חודשיים של נתונים כדי להפיק דוח"
            />
          }
        >
          {(data) => {
            const months = activeMonths(data);
            const expenseSum = months.reduce((sum, row) => sum + (row.recordedSpending ?? 0), 0);
            const incomeSum = months.reduce((sum, row) => sum + (row.recordedIncome ?? 0), 0);
            const balanceSum = months.reduce((sum, row) => sum + (row.recordedBalance ?? 0), 0);
            const priciest = months.reduce((max, row) => ((row.recordedSpending ?? 0) > (max.recordedSpending ?? 0) ? row : max), months[0]);
            const savingsRate = incomeSum > 0 && months.every(row => row.recordedBalance != null) ? (balanceSum / incomeSum) * 100 : null;
            return (
              <>
                <SummaryCard
                  label="ממוצע הוצאות רשומות"
                  value={formatCurrency(expenseSum / months.length)}
                  sub={`לפי ${months.length} חודשים עם נתונים`}
                />
                <SummaryCard
                  label="שיעור חיסכון"
                  value={savingsRate === null ? "—" : `${Math.round(savingsRate)}%`}
                  // No income on record means the rate is unknown, not 0% (§1.2).
                  certainty={savingsRate === null ? "unknown" : "measured"}
                  tone={savingsRate === null ? "default" : savingsRate >= 10 ? "success" : savingsRate >= 0 ? "warning" : "danger"}
                  sub={savingsRate === null ? "חסרים נתוני הכנסה או הוצאה בטווח" : "לפי ההכנסות וההוצאות הרשומות"}
                />
                <SummaryCard
                  label="חודש עם ההוצאה הרשומה הגבוהה ביותר"
                  value={formatCurrency(priciest.recordedSpending ?? null)}
                  sub={formatMonthKey(priciest.monthKey)}
                  tone="danger"
                />
              </>
            );
          }}
        </AsyncSection>

        <AsyncSection resource={reportRes} errorTitle="לא הצלחנו לטעון את הדוח" skeleton={<SkeletonCard />}>
          {(data) => {
            const change = data.financial?.comparison.spendingDelta ?? null;
            return <SummaryCard label="שינוי בהוצאות מול חודש קודם"
              value={change === null ? "לא ידוע" : formatCurrency(change, { sign: true })}
              certainty={change === null ? "unknown" : "measured"}
              sub={change === null ? "אין כיסוי בר השוואה" : `מול ${formatMonthKey(data.previousMonthKey)}`} />;
          }}
        </AsyncSection>
      </div>}
        tabs={[
          { key: "monthly", label: "דוח חודשי", icon: "📈", element: <ReportsPage /> },
          { key: "comparison", label: "השוואת חודשים", icon: "⚖️", element: <ComparisonPage /> },
          { key: "forecast", label: "מבט קדימה", icon: "🔭", element: <ForecastPage /> },
        ]}
      />
    </>
  );
}
