import { useId } from "react";
import { Button } from "../common/Button";
import { useMonth } from "../../context/MonthContext";
import type { DataAvailability, MonthAvailability } from "../../types/dashboard.types";
import { formatDate, formatMonthKey } from "../../utils/format";

/**
 * Says what the app holds for the selected month, from the server's per-month record counts — never a total of its own.
 * Missing data, a genuine zero, financing-only card activity and an unapproved statement each read differently, and the
 * month changes only when the user presses the button.
 */
export function MonthDataNotice({ data, scope }: { data: DataAvailability; scope: "combined" | "credit" }) {
  const { monthKey, setMonthKey } = useMonth();
  const noteId = useId();
  if (!data || !Array.isArray(data.months)) return null; // an unreadable reply hides the notice, never the page
  const month: MonthAvailability | undefined = data.months.find((m) => m.monthKey === monthKey);
  const credit = month?.credit;
  const confirmedCredit = (credit?.spendingCount ?? 0) + (credit?.financingCount ?? 0);
  const has = scope === "credit" ? confirmedCredit > 0
    : !!month && month.incomeCount + month.expenseCount + month.bankCount + confirmedCredit > 0;
  const span = scope === "credit" ? data.credit : data.combined;
  const pending = credit?.pendingCount ?? 0;
  const where = scope === "credit" ? "בכרטיסי האשראי" : "";

  const lines: string[] = [];
  if (pending > 0) lines.push(`${pending} עסקאות כרטיס בחודש הזה הן מפירוט שעוד לא אושר, ולכן אינן נספרות עדיין.`);
  const onlyFinancing = has && !!month && !!credit && credit.spendingCount === 0 && credit.financingCount > 0
    && (scope === "credit" || month.incomeCount + month.expenseCount + month.bankCount === 0);
  if (onlyFinancing && credit) lines.push(`בחודש הזה יש בכרטיסי האשראי רק תנועות מימון או הלוואה (${credit.financingCount}), שאינן נספרות כהוצאה.`);
  if (!has && span.latestMonth) lines.push(`ל${formatMonthKey(monthKey)} לא יובאו נתונים${where ? ` ${where}` : ""}. אין כאן הוצאה של 0 ₪ — פשוט אין רשומות לחודש הזה.`);
  if (lines.length === 0) return null; // records exist: the month's own figures, even 0 ₪, are the real ones

  const monthsWithData = data.months
    .filter((m) => scope === "credit" ? m.credit.spendingCount + m.credit.financingCount > 0 : m.incomeCount + m.expenseCount + m.bankCount + m.credit.spendingCount + m.credit.financingCount > 0)
    .map((m) => m.monthKey);
  const target = !has && span.latestMonth && span.latestMonth !== monthKey ? span.latestMonth : null;
  return <div className="month-data-notice" role="status" data-testid={`month-data-notice-${scope}`}>
    <p id={noteId}>{lines.join(" ")}</p>
    {!has && span.firstDate && span.lastDate && <p className="text-muted">
      רשומות {where} נמצאו בין {formatDate(span.firstDate)} ל־{formatDate(span.lastDate)}, ב־{span.monthCount} חודשים: {monthsWithData.map(formatMonthKey).join(", ")}. זה טווח של רשומות שנמצאו, לא הוכחה שאין חודשים חסרים.
    </p>}
    {target && <Button variant="outline" size="sm" aria-describedby={noteId} onClick={() => setMonthKey(target)}>מעבר ל{formatMonthKey(target)}, החודש האחרון עם נתונים</Button>}
  </div>;
}
