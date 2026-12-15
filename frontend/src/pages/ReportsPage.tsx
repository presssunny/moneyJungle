import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AsyncSection } from "../components/common/AsyncSection";
import { PageShell } from "../components/common/PageShell";
import { Card } from "../components/common/Card";
import { DataGapNotice } from "../components/common/DataGapNotice";
import { MoneyValue } from "../components/common/MoneyValue";
import { EmptyState } from "../components/common/EmptyState";
import { SkeletonChart } from "../components/common/Skeleton";
import { CategoryBarChart } from "../components/dashboard/CategoryBarChart";
import { chartChrome, tooltipStyle } from "../components/dashboard/chartTheme";
import { useMonth } from "../context/MonthContext";
import { useAsync } from "../hooks/useAsync";
import { getMonthlyReport, getTrendReport } from "../services/finance.service";
import { formatCompactCurrency, formatCurrency, formatDate, formatMonthKey } from "../utils/format";

/**
 * Monthly report (sub-tab of טאב "דוחות"). No הכנסות/הוצאות/מאזן cards — those
 * are other tabs' KPIs and appear here only in the delta row and comparison
 * table (§1.1). Each chart owns its loading, empty and error state (§1.3).
 */
export default function ReportsPage() {
  const { monthKey } = useMonth();
  return <MonthlyReports key={monthKey} monthKey={monthKey} />;
}

function MonthlyReports({ monthKey }: { monthKey: string }) {
  const reportRes = useAsync(() => getMonthlyReport(monthKey), [monthKey], "לא הצלחנו לטעון את הדוח");
  const trendRes = useAsync(() => getTrendReport(monthKey), [monthKey], "לא הצלחנו לטעון את המגמה");

  const chrome = chartChrome();

  return (
    <PageShell>
      <AsyncSection
        resource={reportRes}
        errorTitle="לא הצלחנו לטעון את הדוח"
        skeleton={<SkeletonChart height={60} label="טוען דוח חודשי" />}
      >
        {(report) => {
          const financial = report.financial;
          const c = financial?.comparison;
          return <>
            <div className="delta-row" aria-label="סכומים רשומים בחודש">
              <span>הכנסות <MoneyValue amount={financial?.income ?? null} /></span>
              <span>הוצאות <MoneyValue amount={financial?.spending ?? null} /></span>
              <span>הפרש חודשי <MoneyValue amount={financial?.balance ?? null} signed /></span>
            </div>
            {financial?.coverage.state !== "complete" && <p className="text-muted" role="note">
              {financial?.coverage.state === "to_date" && financial.coverage.to
                ? `לפי הנתונים שנקלטו עד ${formatDate(financial.coverage.to)}.`
                : financial?.coverage.state === "partial" ? "כיסוי חלקי · לפי הנתונים שנקלטו עד כה." : "כיסוי החודש לא ידוע."}
            </p>}
            {financial?.overlapRisk && <DataGapNotice tone="warning" title="חשד לכפל ספירה"><p>ייתכן שחיוב כרטיס בבנק והפירוט שלו נכללים בהוצאות הרשומות.</p></DataGapNotice>}
            {c && (c.incomeDelta !== null || c.spendingDelta !== null || c.balanceDelta !== null)
              ? <div className="delta-row" aria-label="השוואה לחודש קודם">
                <span>מול {formatMonthKey(c.monthKey)}</span>
                {c.incomeDelta !== null && <span>הכנסות <MoneyValue amount={c.incomeDelta} signed /></span>}
                {c.spendingDelta !== null && <span>הוצאות <MoneyValue amount={c.spendingDelta} signed /></span>}
                {c.balanceDelta !== null && <span>הפרש חודשי <MoneyValue amount={c.balanceDelta} signed /></span>}
              </div>
              : <p className="text-muted">אין נתוני כיסוי בני השוואה לחודש הקודם.</p>}
          </>;
        }}
      </AsyncSection>

      <div className="charts-grid">
        <Card title="הוצאה מצטברת לאורך החודש">
          <AsyncSection
            resource={reportRes}
            errorTitle="לא הצלחנו לטעון את הגרף"
            skeleton={<SkeletonChart />}
            isEmpty={(report) => !report.dailySpending.some((d) => d.daily !== 0)}
            emptyState={<EmptyState icon="📈" title="אין הוצאות רשומות להצגה" />}
          >
            {(report) => (
              <ResponsiveContainer width="100%" height={240}>
                <AreaChart data={report.dailySpending} margin={{ top: 8, right: 12, left: 12, bottom: 0 }}>
                  <CartesianGrid stroke={chrome.grid} strokeDasharray="3 6" vertical={false} />
                  <XAxis dataKey="day" tick={{ fill: chrome.text, fontSize: 11 }} axisLine={{ stroke: chrome.grid }} tickLine={false} reversed />
                  <YAxis
                    tick={{ fill: chrome.text, fontSize: 11, fontFamily: "Heebo" }}
                    tickFormatter={formatCompactCurrency}
                    axisLine={false}
                    tickLine={false}
                    orientation="right"
                    width={55}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle()}
                    formatter={(value, name) => [formatCurrency(Number(value)), name === "cumulative" ? "מצטבר" : "יומי"]}
                    labelFormatter={(day) => `יום ${day}`}
                  />
                  <Area isAnimationActive={false} type="monotone" dataKey="cumulative" stroke={chrome.primary} fill={chrome.primary} fillOpacity={0.15} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </AsyncSection>
        </Card>

        <Card title="הוצאות לפי קטגוריה">
          <AsyncSection
            resource={reportRes}
            errorTitle="לא הצלחנו לטעון את הגרף"
            skeleton={<SkeletonChart />}
            isEmpty={(report) => report.byCategory.length === 0}
            emptyState={<EmptyState icon="🥧" title="אין הוצאות מסווגות בחודש הזה" />}
          >
            {(report) => <CategoryBarChart data={report.byCategory} />}
          </AsyncSection>
        </Card>

        <Card title="הכנסות לפי סוג">
          <AsyncSection
            resource={reportRes}
            errorTitle="לא הצלחנו לטעון את הגרף"
            skeleton={<SkeletonChart />}
            isEmpty={(report) => report.incomeByType.length === 0}
            emptyState={<EmptyState icon="💰" title="אין הכנסות רשומות להצגה" />}
          >
            {(report) => (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={report.incomeByType} margin={{ top: 8, right: 12, left: 12, bottom: 0 }}>
                  <CartesianGrid stroke={chrome.grid} strokeDasharray="3 6" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: chrome.text, fontSize: 12 }} axisLine={{ stroke: chrome.grid }} tickLine={false} reversed />
                  <YAxis
                    tick={{ fill: chrome.text, fontSize: 11, fontFamily: "Heebo" }}
                    tickFormatter={formatCompactCurrency}
                    axisLine={false}
                    tickLine={false}
                    orientation="right"
                    width={55}
                  />
                  <Tooltip contentStyle={tooltipStyle()} formatter={(value) => [formatCurrency(Number(value)), "סכום"]} />
                  <Bar isAnimationActive={false} dataKey="value" fill={chrome.success} radius={[6, 6, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </AsyncSection>
        </Card>

        <Card title="מגמה שנתית — 12 חודשים">
          <AsyncSection
            resource={trendRes}
            errorTitle="לא הצלחנו לטעון את המגמה"
            skeleton={<SkeletonChart />}
            isEmpty={(trend) => !trend.some((t) => t.recordedIncome != null || t.recordedSpending != null)}
            emptyState={<EmptyState icon="📊" title="אין עדיין נתונים למגמה" hint="נחזור לכאן אחרי חודש נוסף של מעקב" />}
          >
            {(trend) => (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={trend} margin={{ top: 8, right: 12, left: 12, bottom: 0 }}>
                  <CartesianGrid stroke={chrome.grid} strokeDasharray="3 6" vertical={false} />
                  <XAxis
                    dataKey="monthKey"
                    tickFormatter={(key: string) => formatMonthKey(key).split(" ")[0]}
                    tick={{ fill: chrome.text, fontSize: 11 }}
                    axisLine={{ stroke: chrome.grid }}
                    tickLine={false}
                    reversed
                  />
                  <YAxis
                    tick={{ fill: chrome.text, fontSize: 11, fontFamily: "Heebo" }}
                    tickFormatter={formatCompactCurrency}
                    axisLine={false}
                    tickLine={false}
                    orientation="right"
                    width={55}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle()}
                    formatter={(value, name) => [formatCurrency(Number(value)), name === "recordedIncome" ? "הכנסות" : "הוצאות"]}
                    labelFormatter={(key) => formatMonthKey(String(key))}
                  />
                  <Bar isAnimationActive={false} dataKey="recordedIncome" fill={chrome.success} radius={[6, 6, 0, 0]} maxBarSize={22} />
                  <Bar isAnimationActive={false} dataKey="recordedSpending" fill={chrome.danger} radius={[6, 6, 0, 0]} maxBarSize={22} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </AsyncSection>
        </Card>
      </div>
    </PageShell>
  );
}
