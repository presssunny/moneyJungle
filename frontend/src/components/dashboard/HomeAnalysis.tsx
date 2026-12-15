import { AsyncSection } from "../common/AsyncSection";
import { Loading } from "../common/Loading";
import { MoneyValue } from "../common/MoneyValue";
import { InsightsPanel } from "./InsightsPanel";
import { AchievementsPanel } from "./AchievementsPanel";
import { CategoryBarChart } from "./CategoryBarChart";
import { Tile } from "./HomeSections";
import { SectionBoundary } from "../common/SectionBoundary";
import { useMonth } from "../../context/MonthContext";
import { useAsync, type AsyncResource } from "../../hooks/useAsync";
import { getInsights, getAchievements, getRecent } from "../../services/dashboard.service";
import type { DashboardCharts } from "../../types/dashboard.types";
import { formatDate } from "../../utils/format";

const FAILED = "הניתוח לא הוצג: הנתונים שהתקבלו לא היו בפורמט הצפוי. שאר הנתונים בדף לא הושפעו.";

/** The secondary analysis tiles. Each loads and fails on its own; the charts resource is the page's (one loader). */
export default function HomeAnalysis({ charts }: { charts: AsyncResource<DashboardCharts> }) {
  const { monthKey } = useMonth();
  const insights = useAsync(() => getInsights(monthKey), [monthKey]);
  const achievements = useAsync(() => getAchievements(monthKey), [monthKey]);
  const recent = useAsync(getRecent, []);
  return <>
    <SectionBoundary title={FAILED}><Tile span={5} kicker="חשבונאי" title="הוצאות לפי קטגוריה"><AsyncSection resource={charts} errorTitle="הקטגוריות לא נטענו" skeleton={<Loading />}>{(data) => <CategoryBarChart data={data.byCategory} />}</AsyncSection></Tile></SectionBoundary>
    <SectionBoundary title={FAILED}><Tile span={7} kicker="מדד פנימי" title="תובנות לפי הנתונים הרשומים">
      <p className="text-muted">הציון הוא מדד פנימי לפי יחס הוצאות להכנסות, תקציבים, הלוואות ויעדים. הוא אינו דירוג אשראי ואינו מעיד על שלמות הנתונים.</p>
      <AsyncSection resource={insights} errorTitle="התובנות לא נטענו" skeleton={<Loading />}>{(data) => <InsightsPanel data={data} />}</AsyncSection>
    </Tile></SectionBoundary>
    <SectionBoundary title={FAILED}><Tile span={6} kicker="מעקב" title="הישגים"><AsyncSection resource={achievements} errorTitle="ההישגים לא נטענו" skeleton={<Loading />}>{(data) => <AchievementsPanel data={data} />}</AsyncSection></Tile></SectionBoundary>
    <SectionBoundary title={FAILED}><Tile span={6} kicker="כל החודשים" title="פעילות אחרונה בכל החודשים"><AsyncSection resource={recent} errorTitle="הפעילות לא נטענה" skeleton={<Loading />}>{(data) => <ul className="journey-list">{[
      ...data.expenses.map((r) => ({ key: `expense:${r.id}`, date: r.expenseDate, name: r.businessName || r.description || "הוצאה", amount: -Number(r.amount) })),
      ...data.incomes.map((r) => ({ key: `income:${r.id}`, date: r.incomeDate, name: r.description || "הכנסה", amount: Number(r.amount) })),
      ...data.credit.map((r) => ({ key: `credit:${r.id}`, date: r.transactionDate, name: r.businessName, amount: -Number(r.amount) })),
    ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10).map((r) => <li key={r.key}><span>{r.name} · {formatDate(r.date)}</span><strong><MoneyValue amount={r.amount} signed /></strong></li>)}</ul>}</AsyncSection></Tile></SectionBoundary>
  </>;
}
