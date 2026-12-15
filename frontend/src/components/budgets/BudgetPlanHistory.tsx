import { useState } from "react";
import { useAsync } from "../../hooks/useAsync";
import { useLookups } from "../../hooks/useLookups";
import { getBudgetPlan, listBudgetPlans } from "../../services/budgetPlan.service";
import type { BudgetPlanDetail, BudgetPlanSummary, PlanAction, PlanLine } from "../../types/models";
import { formatCurrency, formatDate, formatMonthKey } from "../../utils/format";
import { AsyncSection } from "../common/AsyncSection";
import { Button } from "../common/Button";
import { Card } from "../common/Card";
import { EmptyState } from "../common/EmptyState";
import { Modal } from "../common/Modal";
import { SkeletonRows } from "../common/Skeleton";
import { Table, type Column } from "../common/Table";
import { UncertaintyBadge } from "../common/UncertaintyBadge";
import { ACTION_LABEL } from "./smartBudgetText";

const ACTIONS: readonly PlanAction[] = ["create", "update", "unchanged", "keep_manual", "overwrite_manual", "locked"];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const asAction = (v: unknown): PlanAction | null => ACTIONS.find((a) => a === v) ?? null;

/** The stored audit snapshot is JSON from the server: read field by field, skip what does not fit. */
function snapshotLines(snapshot: unknown): PlanLine[] {
  if (!isRecord(snapshot) || !Array.isArray(snapshot.lines)) return [];
  return snapshot.lines.flatMap((raw): PlanLine[] => {
    if (!isRecord(raw)) return [];
    const { month, categoryId, amount, previous } = raw;
    const action = asAction(raw.action);
    if (typeof month !== "string" || typeof categoryId !== "number" || !action) return [];
    const prevAmount = isRecord(previous) ? previous.amount : undefined;
    const prevSource = isRecord(previous) ? previous.source : undefined;
    return [{
      month,
      categoryId,
      action,
      amount: typeof amount === "number" ? amount : null,
      previous: typeof prevAmount === "number" && (prevSource === "manual" || prevSource === "generated") ? { amount: prevAmount, source: prevSource } : null,
    }];
  });
}

const range = (from: string, to: string) => (from === to ? formatMonthKey(from) : `${formatMonthKey(from)} – ${formatMonthKey(to)}`);

export function BudgetPlanHistory() {
  const { categories } = useLookups();
  const plans = useAsync(listBudgetPlans, [], "לא הצלחנו לטעון את היסטוריית התוכניות");
  const [openId, setOpenId] = useState<number | null>(null);
  const detail = useAsync<BudgetPlanDetail | null>(() => (openId === null ? Promise.resolve(null) : getBudgetPlan(openId)), [openId], "לא הצלחנו לטעון את התוכנית");
  const nameOf = (id: number) => categories.find((c) => c.id === id)?.name ?? `קטגוריה ${id}`;
  const lines = detail.data ? snapshotLines(detail.data.snapshot).filter((l) => l.action !== "unchanged") : [];

  const columns: Column<BudgetPlanSummary>[] = [
    { key: "date", header: "אושרה", priority: "primary", render: (p) => formatDate(p.createdAt) },
    { key: "target", header: "חודשי התקציב", render: (p) => range(p.targetFrom, p.targetTo) },
    { key: "basis", header: "בסיס היסטורי", priority: "secondary", render: (p) => `${p.basisMonths} חודשים (${range(p.basisFrom, p.basisTo)})` },
    { key: "total", header: "סך החודש הראשון", align: "left", priority: "amount", render: (p) => <span className="mono">{formatCurrency(p.total)}</span> },
    { key: "quality", header: "נתונים", render: (p) => (p.provisional ? <UncertaintyBadge level="scenario" /> : "שלמים") },
    { key: "linked", header: "עדיין מהתוכנית", align: "left", render: (p) => `${p.budgetsStillLinked}` },
    { key: "open", header: "", align: "left", render: (p) => <Button size="sm" variant="outline" onClick={() => setOpenId(p.id)}>פירוט</Button> },
  ];

  return (
    <Card title="היסטוריית תוכניות תקציב">
      <p className="text-muted sb-note">
        כל אישור נשמר כאן עם ההמלצות שעליהן התבסס ועם מה שהחליף. "עדיין מהתוכנית" — כמה תקציבים לא נערכו מאז ביד.
      </p>
      <AsyncSection
        resource={plans}
        errorTitle="לא הצלחנו לטעון את היסטוריית התוכניות"
        skeleton={<SkeletonRows rows={3} />}
        isEmpty={(data) => data.length === 0}
        emptyState={<EmptyState icon="🗂️" title="עוד לא אושרה תוכנית" hint="תוכנית שתאשרי בלשונית התכנון תופיע כאן" />}
      >
        {(data) => <Table columns={columns} rows={data} rowKey={(p) => p.id} pageSize={15} />}
      </AsyncSection>

      <Modal title="פירוט תוכנית שאושרה" open={openId !== null} onClose={() => setOpenId(null)} size="wide">
        <AsyncSection resource={detail} errorTitle="לא הצלחנו לטעון את התוכנית" skeleton={<SkeletonRows rows={4} />}>
          {(plan) =>
            plan === null ? null : (
              <>
                <p className="sb-modal-lead">
                  אושרה ב-{formatDate(plan.createdAt)} · {range(plan.targetFrom, plan.targetTo)} · בסיס {plan.basisMonths} חודשים
                  {plan.provisional ? " · מבוססת על נתונים חלקיים" : ""}
                </p>
                {lines.length === 0 ? (
                  <p className="text-muted">אין שורות שמורות להצגה.</p>
                ) : (
                  <ul className="sb-history-lines">
                    {lines.map((l) => (
                      <li key={`${l.month}-${l.categoryId}`}>
                        <span>{formatMonthKey(l.month)} · {nameOf(l.categoryId)}</span>
                        <span className="sb-action">{ACTION_LABEL[l.action]}</span>
                        <span className="mono">{l.amount === null ? "—" : formatCurrency(l.amount)}</span>
                        {l.previous && <span className="text-muted">היה {formatCurrency(l.previous.amount)} ({l.previous.source === "manual" ? "ידני" : "מתוכנית"})</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )
          }
        </AsyncSection>
      </Modal>
    </Card>
  );
}
