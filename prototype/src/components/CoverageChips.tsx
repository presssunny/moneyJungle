import { useData } from "../data";
import type { CalendarState, CoverageStates } from "../data/types";
import { Icon } from "./Icon";

export type CovKind = "ok" | "warn" | "neutral" | "missing";
export interface CovLabel { text: string; icon: string; kind: CovKind; hint: string }

/** One map for every screen. The three axes are independent: any combination can be shown together. */
export const coverageLabel: {
  approval: Record<"approved" | "unapproved", CovLabel>;
  pending: Record<"none" | "has", CovLabel>;
  calendar: Record<CalendarState, CovLabel>;
} = {
  approval: {
    approved: { text: "נתונים מאושרים", icon: "check-circle", kind: "ok", hint: "כל מה שנספר כבר אושר." },
    unapproved: { text: "יש נתונים שלא אושרו", icon: "alert", kind: "warn", hint: "חלק מהנתונים שנספרים עוד לא אושרו." },
  },
  pending: {
    none: { text: "אין ייבוא ממתין", icon: "upload", kind: "neutral", hint: "אין קבצים שהועלו וממתינים לאישור." },
    has: { text: "ייבוא ממתין", icon: "clock", kind: "warn", hint: "קבצים שהועלו וממתינים לאישור. עד האישור הם לא נספרים." },
  },
  calendar: {
    complete: { text: "חודש מלא", icon: "calendar", kind: "ok", hint: "הדפים שהתקבלו מכסים את החודש כולו." },
    partial: { text: "חודש חלקי", icon: "circle-half", kind: "warn", hint: "הדפים שהתקבלו מכסים רק חלק מהחודש." },
    to_date: { text: "החודש עוד לא נסגר", icon: "clock", kind: "warn", hint: "החודש עוד נמשך: הסכומים הם עד היום." },
    unknown: { text: "כיסוי החודש לא ידוע", icon: "help-circle", kind: "missing", hint: "אין מידע על התקופה שהדפים מכסים." },
  },
};

function Chip({ scope, axis, state, label, count }: { scope: string; axis: "approval" | "pending" | "calendar"; state: string; label: CovLabel; count?: number }) {
  return (
    <span className="pj-covchip" data-kind={label.kind} data-axis={axis} data-state={state} data-testid={`cov-${scope}-${axis}`} title={label.hint}>
      <Icon name={label.icon} size={14} />
      <span>{label.text}{count !== undefined && <>: <bdi className="pj-num">{count}</bdi></>}</span>
    </span>
  );
}

export function CoverageChips({ scope, cov }: { scope: string; cov: CoverageStates }) {
  return (
    <span className="pj-covrow" role="group" aria-label="כיסוי הנתונים: שלוש בדיקות נפרדות" data-testid={`cov-${scope}`}>
      <Chip scope={scope} axis="approval" state={cov.approved ? "approved" : "unapproved"} label={coverageLabel.approval[cov.approved ? "approved" : "unapproved"]} />
      <Chip scope={scope} axis="pending" state={cov.pending > 0 ? "has" : "none"} label={coverageLabel.pending[cov.pending > 0 ? "has" : "none"]} count={cov.pending > 0 ? cov.pending : undefined} />
      <Chip scope={scope} axis="calendar" state={cov.calendar} label={coverageLabel.calendar[cov.calendar]} />
    </span>
  );
}

/** Month level on every page that totals money; the account list only where accounts are the subject. */
export function CoverageBar({ scope, accounts = false }: { scope: string; accounts?: boolean }) {
  const d = useData();
  if (!d.coverage) return null;
  return (
    <div className="pj-covbar" data-testid={`covbar-${scope}`}>
      <div className="pj-covbar-row"><span className="pj-kpi-label">כיסוי החודש</span><CoverageChips scope={scope} cov={d.coverage.month} /></div>
      {accounts && (
        <ul className="pj-plainlist pj-covaccounts" aria-label="כיסוי לפי חשבון">
          {d.coverage.accounts.map((a) => (
            <li key={a.id} data-testid={`covacct-${a.id}`}><span>{a.label}</span><CoverageChips scope={`acct-${a.id}`} cov={a} /></li>
          ))}
        </ul>
      )}
    </div>
  );
}
