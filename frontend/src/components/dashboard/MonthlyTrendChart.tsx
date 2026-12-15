import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TrendPoint } from "../../types/dashboard.types";
import { formatCompactCurrency, formatCurrency, formatMonthKey } from "../../utils/format";
import { chartChrome, tooltipStyle } from "./chartTheme";

export type TrendSeries = "all" | "income" | "expense";
type SeriesKey = "income" | "expense";
/** A trend point as the server sends it (UX4: no browser-computed surplus). */
export type TrendRow = TrendPoint;

export const SERIES_LABEL: Record<SeriesKey, string> = { income: "הכנסות", expense: "הוצאות" };
const SHOWN: Record<TrendSeries, SeriesKey[]> = { all: ["income", "expense"], income: ["income"], expense: ["expense"] };

/** `partialMonth`: a month the bank statements cover only in part, marked on the axis so it is not read as a full month. */
export function MonthlyTrendChart({ data, series = "all", partialMonth = null }: { data: TrendRow[]; series?: TrendSeries; partialMonth?: string | null }) {
  const chrome = chartChrome();
  const color: Record<SeriesKey, string> = { income: chrome.success, expense: chrome.danger };
  const label = (name: unknown) => SERIES_LABEL[String(name) as SeriesKey] ?? String(name);
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ top: 16, right: 12, left: 12, bottom: 0 }}>
        <CartesianGrid stroke={chrome.grid} strokeDasharray="3 6" vertical={false} />
        <XAxis
          dataKey="monthKey"
          tickFormatter={(key: string) => formatMonthKey(key).split(" ")[0]}
          tick={{ fill: chrome.text, fontSize: 12 }}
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
          formatter={(value, name) => [formatCurrency(Number(value)), label(name)]}
          labelFormatter={(key) => `${formatMonthKey(String(key))}${String(key) === partialMonth ? " · חודש חלקי" : ""}`}
        />
        <Legend formatter={label} />
        {partialMonth && data.some((p) => p.monthKey === partialMonth) && (
          <ReferenceLine x={partialMonth} stroke={chrome.text} strokeDasharray="4 4" label={{ value: "חלקי", position: "top", fill: chrome.text, fontSize: 11 }} />
        )}
        {SHOWN[series].map((key) => (
          <Line key={key} isAnimationActive={false} type="monotone" dataKey={key} name={key} stroke={color[key]} strokeWidth={2} dot={{ r: 3 }} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
