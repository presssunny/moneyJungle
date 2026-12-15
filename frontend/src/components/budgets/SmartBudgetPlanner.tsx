import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAsync } from "../../hooks/useAsync";
import { useLookups } from "../../hooks/useLookups";
import { apiErrorMessage } from "../../services/api";
import { getBudgetSuggestions, previewBudgetPlan } from "../../services/budgetPlan.service";
import type {
  BudgetBasis,
  BudgetSuggestions,
  PlanItem,
  PlanItemMode,
  PlanPreview,
  PlanRequest,
  SuggestionGroup,
  SuggestionLine,
} from "../../types/models";
import { formatCurrency, formatMonthKey } from "../../utils/format";
import { AsyncSection } from "../common/AsyncSection";
import { Button } from "../common/Button";
import { Card } from "../common/Card";
import { EmptyState } from "../common/EmptyState";
import { MissingValue } from "../common/MissingValue";
import { SkeletonCard } from "../common/Skeleton";
import { UncertaintyBadge } from "../common/UncertaintyBadge";
import { SummaryCard } from "../dashboard/SummaryCard";
import { ExclusionsModal, type ExcludedInfo } from "./ExclusionsModal";
import { PlanPreviewModal } from "./PlanPreviewModal";
import { ACTION_LABEL, GROUP_LABEL, MATCH_LABEL, MONTH_STATE_LABEL, REASON_LABEL, UNBUDGETED_HINT, addMonths, excludedKey, trendLabel } from "./smartBudgetText";
import "../../styles/smart-budget.css";

const BASES: BudgetBasis[] = [3, 6, 12];
const BUDGETABLE: ReadonlySet<SuggestionGroup> = new Set(["spending", "financing", "savings"]);
const UNBUDGETED: readonly SuggestionGroup[] = ["unitemized_card", "uncategorized", "loan_interest"];

interface Row {
  categoryId: number;
  name: string;
  /** Budgetable history lines of the category; empty for a category she added without history. */
  lines: SuggestionLine[];
}
interface RowEdit {
  include: boolean;
  mode: PlanItemMode;
  amount: string;
  percent: string;
  overwrite: boolean;
}

const hasAdvice = (r: Row) => r.lines.length > 0 && r.lines.every((l) => l.recommendation.amount !== null);
const existingOf = (r: Row) => r.lines.find((l) => l.existingBudget)?.existingBudget ?? null;

function defaultEdit(r: Row): RowEdit {
  const advice = hasAdvice(r);
  const worth = advice && (r.lines.some((l) => (l.recommendation.amount ?? 0) > 0) || existingOf(r) !== null);
  return { include: r.lines.length === 0 ? true : worth, mode: advice ? "recommended" : "amount", amount: "", percent: "", overwrite: false };
}
const editIn = (edits: Record<number, RowEdit>, r: Row) => edits[r.categoryId] ?? defaultEdit(r);

/**
 * The smart budget editor. History, quality and recommendations come from GET /budgets/suggestions (recomputed on
 * the server whenever the basis or the exclusions change); every planned amount, including a ±% adjustment, comes
 * from the read-only preview. Nothing is written until she approves the preview in the dialog.
 */
export function SmartBudgetPlanner() {
  const { expenseCategories } = useLookups();
  const [basis, setBasis] = useState<BudgetBasis>(6);
  const [excluded, setExcluded] = useState<ExcludedInfo[]>([]);
  const excludedRefs = useMemo(() => excluded.map(({ kind, id }) => ({ kind, id })), [excluded]);
  const excludedSig = excludedRefs.map(excludedKey).sort().join(",");
  const sug = useAsync(() => getBudgetSuggestions(basis, excludedRefs), [basis, excludedSig], "לא הצלחנו לחשב המלצות מההיסטוריה");
  const s: BudgetSuggestions | null = sug.data;
  const target = s?.targetMonth ?? null;

  const [fromChoice, setFromChoice] = useState<string | null>(null);
  const fromMonth = fromChoice ?? target;
  const [horizon, setHorizon] = useState(1);
  const [edits, setEdits] = useState<Record<number, RowEdit>>({});
  const [added, setAdded] = useState<number[]>([]);
  const [addPick, setAddPick] = useState("");
  const [globalPct, setGlobalPct] = useState("");
  const [exclFor, setExclFor] = useState<{ id: number; name: string } | null>(null);
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [previewedKey, setPreviewedKey] = useState("");
  const [previewedRequest, setPreviewedRequest] = useState<PlanRequest | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [done, setDone] = useState("");

  const nameOf = (id: number) =>
    s?.categories.find((c) => c.id === id)?.name ?? expenseCategories.find((c) => c.id === id)?.name ?? `קטגוריה ${id}`;

  const rows: Row[] = useMemo(() => {
    if (!s) return [];
    const byCategory = new Map<number, Row>();
    for (const l of s.lines) {
      if (l.categoryId === null || !l.budgetable || !BUDGETABLE.has(l.group)) continue;
      const row: Row = byCategory.get(l.categoryId) ?? { categoryId: l.categoryId, name: nameOf(l.categoryId), lines: [] };
      row.lines.push(l);
      byCategory.set(l.categoryId, row);
    }
    for (const id of added) if (!byCategory.has(id)) byCategory.set(id, { categoryId: id, name: nameOf(id), lines: [] });
    return [...byCategory.values()].sort((a, b) => (b.lines[0]?.recommendation.amount ?? -1) - (a.lines[0]?.recommendation.amount ?? -1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, added, expenseCategories]);

  const built = useMemo(() => {
    const items: PlanItem[] = [];
    const invalid: string[] = [];
    const overwriteManual: number[] = [];
    for (const r of rows) {
      const e = editIn(edits, r);
      if (!e.include) continue;
      if (e.overwrite) overwriteManual.push(r.categoryId);
      if (e.mode === "recommended" || e.mode === "locked") items.push({ categoryId: r.categoryId, mode: e.mode });
      else if (e.mode === "amount") {
        const v = Number(e.amount);
        if (e.amount.trim() === "" || !Number.isFinite(v) || v < 0) invalid.push(r.name);
        else items.push({ categoryId: r.categoryId, mode: "amount", amount: v });
      } else {
        const p = Number(e.percent);
        if (e.percent.trim() === "" || !Number.isFinite(p) || p < -90 || p > 200) invalid.push(r.name);
        else items.push({ categoryId: r.categoryId, mode: "percent", percent: p });
      }
    }
    return { items, invalid, overwriteManual };
  }, [rows, edits]);

  const request: PlanRequest | null =
    s && fromMonth && built.items.length > 0 && built.invalid.length === 0
      ? { basis, fromMonth, horizon, items: built.items, overwriteManual: built.overwriteManual, excluded: excludedRefs }
      : null;
  const requestKey = request ? JSON.stringify(request) : "";

  // The preview is read-only, so it follows every edit (debounced); stale answers are dropped by sequence number.
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    if (!request) {
      setPreview(null);
      setPreviewedKey("");
      setPreviewError("");
      setPreviewing(false);
      return;
    }
    setPreviewing(true);
    const timer = setTimeout(() => {
      previewBudgetPlan(request)
        .then((p) => {
          if (seq.current !== mine) return;
          setPreview(p);
          setPreviewedKey(requestKey);
          setPreviewedRequest(request);
          setPreviewError("");
        })
        .catch((err: unknown) => {
          if (seq.current !== mine) return;
          setPreview(null);
          setPreviewedKey("");
          setPreviewError(apiErrorMessage(err, "לא הצלחנו להציג תצוגה מקדימה"));
        })
        .finally(() => {
          if (seq.current === mine) setPreviewing(false);
        });
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, s]);

  const setEdit = (r: Row, patch: Partial<RowEdit>) => {
    setDone("");
    setEdits((prev) => ({ ...prev, [r.categoryId]: { ...editIn(prev, r), ...patch } }));
  };

  function applyGlobal() {
    const p = Number(globalPct);
    if (globalPct.trim() === "" || !Number.isFinite(p) || p < -90 || p > 200) return;
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of rows) {
        const e = editIn(prev, r);
        if (!e.include || e.mode === "locked" || !hasAdvice(r)) continue;
        next[r.categoryId] = { ...e, mode: "percent", percent: String(p) };
      }
      return next;
    });
  }

  function resetToAdvice() {
    setGlobalPct("");
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of rows) {
        const e = editIn(prev, r);
        if (e.mode === "locked" || !hasAdvice(r)) continue;
        next[r.categoryId] = { ...e, mode: "recommended", percent: "", amount: "" };
      }
      return next;
    });
  }

  const previewReady = !!preview && previewedKey === requestKey && !previewing && !sug.loading && !sug.error;
  const plannedLine = (id: number) => previewReady
    ? preview?.lines.find((l) => l.month === fromMonth && l.categoryId === id) ?? null
    : null;
  const isManual = (r: Row) =>
    existingOf(r)?.source === "manual" || (preview?.lines.some((l) => l.categoryId === r.categoryId && l.previous?.source === "manual") ?? false);
  const globalInvalid = globalPct.trim() !== "" && (!Number.isFinite(Number(globalPct)) || Number(globalPct) < -90 || Number(globalPct) > 200);
  const addable = expenseCategories.filter((c) => !rows.some((r) => r.categoryId === c.id));
  const monthOptions = target ? Array.from({ length: 12 }, (_, i) => addMonths(target, i)) : [];
  const firstTotal = previewReady && preview ? preview.totals[0]?.budgetAfter ?? null : null;
  const lockedCount = rows.filter((r) => editIn(edits, r).include && editIn(edits, r).mode === "locked").length;

  return (
    <div className="sb-planner">
      <Card title="המלצות מההיסטוריה">
        <p className="text-muted sb-note">
          בחרי את חודשי הבסיס ואת תקופת התקציב. אפשר לערוך את ההמלצות לפני האישור. רק אישור התצוגה המקדימה שומר תקציב.
        </p>
        <div className="sb-controls">
          <div className="sb-control" role="group" aria-label="תקופת הבסיס ההיסטורית">
            <span className="field-label">תקופת בסיס</span>
            <div className="sb-segmented">
              {BASES.map((b) => (
                <Button key={b} size="sm" variant={basis === b ? "primary" : "outline"} aria-pressed={basis === b} onClick={() => setBasis(b)}>
                  {b} חודשים
                </Button>
              ))}
            </div>
          </div>
          <div className="sb-control">
            <label className="field-label" htmlFor="sb-from">תחילת התקציב</label>
            <select id="sb-from" className="field-input" value={fromMonth ?? ""} onChange={(e) => setFromChoice(e.target.value)} disabled={!target}>
              {monthOptions.map((m) => <option key={m} value={m}>{formatMonthKey(m)}</option>)}
            </select>
          </div>
          <div className="sb-control">
            <label className="field-label" htmlFor="sb-horizon">משך התקציב</label>
            <select id="sb-horizon" className="field-input" value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? "חודש אחד" : `${n} חודשים`}</option>)}
            </select>
          </div>
        </div>
      </Card>

      <AsyncSection
        resource={sug}
        errorTitle="לא הצלחנו לחשב המלצות מההיסטוריה"
        skeleton={<div className="kpi-row"><SkeletonCard /><SkeletonCard /><SkeletonCard /><SkeletonCard /></div>}
      >
        {(data) => (
          <>
            <div className="kpi-row" aria-label="עיקרי ההמלצה">
              <SummaryCard
                label={fromMonth ? `טיוטת תקציב · ${formatMonthKey(fromMonth)}` : "טיוטת תקציב"}
                value={formatCurrency(firstTotal)}
                certainty={firstTotal === null ? "unknown" : "scenario"}
                sub={firstTotal === null ? "יחושב בתצוגה המקדימה" : "כולל תקציבים קיימים"}
              />
            </div>
            {data.provisional && <p className="info-banner" role="note">חלק מדוחות הבסיס חסרים. ההמלצות זמניות, ויידרש אישור נוסף לפני השמירה.</p>}
            <details>
              <summary>מקורות ההמלצה ונתוני תכנון נוספים</summary>
              <QualityPanel data={data} />
              <div className="kpi-row">
                <SummaryCard
                  label="הכנסה צפויה לחודש"
                  value={formatCurrency(data.totals.expectedIncome.amount)}
                  certainty={data.totals.expectedIncome.amount === null ? "unknown" : "scenario"}
                  sub={data.totals.pendingIncome > 0 ? "יש גם הכנסות ממתינות לסיווג" : `לפי ${data.basis} חודשי הבסיס`}
                />
                <SummaryCard
                  label="התחייבויות הלוואות"
                  value={formatCurrency(data.totals.loanCommitments)}
                  sub="תשלומי הלוואות פעילות מחוץ לתקציב הקטגוריות"
                />
                {data.totals.savingsGoals !== null && <SummaryCard label="יעדי חיסכון" value={formatCurrency(data.totals.savingsGoals)} />}
              </div>
            </details>

            {done && <div className="info-banner" role="status">{done}</div>}

            <Card
              title="עריכת טיוטה לפי קטגוריה"
              action={
                <span className="row-actions sb-bulk">
                  <label className="sr-only" htmlFor="sb-global">שינוי באחוזים לכל הקטגוריות שאינן נעולות</label>
                  <input
                    id="sb-global"
                    className={`field-input sb-pct ${globalInvalid ? "field-invalid" : ""}`}
                    type="number"
                    inputMode="decimal"
                    min={-90}
                    max={200}
                    placeholder="± %"
                    value={globalPct}
                    onChange={(e) => setGlobalPct(e.target.value)}
                    aria-invalid={globalInvalid || undefined}
                  />
                  <Button size="sm" variant="outline" onClick={applyGlobal} disabled={globalPct.trim() === "" || globalInvalid}>
                    החלה על כולן{lockedCount > 0 ? ` (חוץ מ-${lockedCount} נעולות)` : ""}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={resetToAdvice}>איפוס להמלצות</Button>
                </span>
              }
            >
              {excluded.length > 0 && (
                <div className="info-banner sb-excluded" role="status">
                  {excluded.length} תנועות הוחרגו מהחישוב (ההמלצות חושבו מחדש בשרת).{" "}
                  <Button size="sm" variant="ghost" onClick={() => setExcluded([])}>ביטול כל ההחרגות</Button>
                </div>
              )}
              {rows.length === 0 ? (
                <EmptyState icon="🎯" title="אין היסטוריה לתקצוב" hint="אפשר להוסיף קטגוריה ולקבוע לה סכום ידני" />
              ) : (
                <div className="table-wrap">
                  <table className="table sb-edit-table">
                    <caption className="sr-only">היסטוריה, המלצה ותקציב לכל קטגוריה</caption>
                    <thead>
                      <tr>
                        <th scope="col">בתוכנית</th>
                        <th scope="col">קטגוריה</th>
                        <th scope="col">ממוצע ומגמה</th>
                        <th scope="col">המלצה</th>
                        <th scope="col">תקציב קיים</th>
                        <th scope="col">אופן</th>
                        <th scope="col">ערך</th>
                        <th scope="col">מתוכנן</th>
                        <th scope="col"><span className="sr-only">פעולות</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => {
                        const e = editIn(edits, r);
                        const advice = hasAdvice(r);
                        const existing = existingOf(r);
                        const planned = plannedLine(r.categoryId);
                        const manual = isManual(r);
                        const nExcluded = excluded.filter((x) => x.categoryId === r.categoryId).length;
                        return (
                          <tr key={r.categoryId} className={e.include ? "" : "sb-row-off"}>
                            <td data-label="בתוכנית">
                              <input type="checkbox" checked={e.include} onChange={(ev) => setEdit(r, { include: ev.target.checked })} aria-label={`לכלול את ${r.name} בתוכנית`} />
                            </td>
                            <th scope="row" data-label="קטגוריה">
                              {r.name}
                              {r.lines.filter((l) => l.group !== "spending").map((l) => <span key={l.group} className="sb-tag">{GROUP_LABEL[l.group]}</span>)}
                              {r.lines.length === 0 && <span className="sb-tag">בלי היסטוריה</span>}
                            </th>
                            <td data-label="ממוצע ומגמה">
                              {r.lines.length === 0 ? <span className="text-muted">—</span> : r.lines.map((l) => (
                                <div key={l.group} className="sb-history" title={l.series.map((p) => `${formatMonthKey(p.month)}: ${p.amount === null ? "לא ידוע" : formatCurrency(p.amount)}`).join("\n")}>
                                  {l.recommendation.average === null ? <MissingValue /> : <span className="mono">{formatCurrency(l.recommendation.average)}</span>}
                                  <span className="sb-trend">{trendLabel(l.recommendation)} · {l.recommendation.monthsUsed} חודשים</span>
                                </div>
                              ))}
                            </td>
                            <td data-label="המלצה">
                              {r.lines.length === 0 ? <span className="text-muted">—</span> : r.lines.map((l) => (
                                <div key={l.group}>
                                  {l.recommendation.amount === null ? <MissingValue /> : <span className="mono">{formatCurrency(l.recommendation.amount)}</span>}
                                  {l.recommendation.provisional && l.recommendation.amount !== null && <UncertaintyBadge level="scenario" />}
                                </div>
                              ))}
                            </td>
                            <td data-label="תקציב קיים">
                              {existing ? (
                                <>
                                  <span className="mono">{formatCurrency(existing.amount)}</span>
                                  <span className="sb-tag">{existing.source === "manual" ? "ידני" : "מתוכנית"}</span>
                                </>
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                            <td data-label="אופן">
                              <select
                                className="field-input"
                                value={e.mode}
                                onChange={(ev) => {
                                  const mode = ev.target.value;
                                  if (mode === "recommended" || mode === "amount" || mode === "percent" || mode === "locked") setEdit(r, { mode });
                                }}
                                aria-label={`אופן קביעת התקציב של ${r.name}`}
                                disabled={!e.include}
                              >
                                <option value="recommended" disabled={!advice}>המלצה</option>
                                <option value="percent" disabled={!advice}>המלצה ± %</option>
                                <option value="amount">סכום משלי</option>
                                <option value="locked">נעול — לא לגעת</option>
                              </select>
                            </td>
                            <td data-label="ערך">
                              {e.mode === "amount" && (
                                <input
                                  className="field-input sb-num"
                                  type="number"
                                  inputMode="decimal"
                                  min={0}
                                  step={10}
                                  value={e.amount}
                                  onChange={(ev) => setEdit(r, { amount: ev.target.value })}
                                  aria-label={`סכום חודשי ל${r.name} בשקלים`}
                                  disabled={!e.include}
                                />
                              )}
                              {e.mode === "percent" && (
                                <input
                                  className="field-input sb-num"
                                  type="number"
                                  inputMode="decimal"
                                  min={-90}
                                  max={200}
                                  value={e.percent}
                                  onChange={(ev) => setEdit(r, { percent: ev.target.value })}
                                  aria-label={`שינוי באחוזים מההמלצה של ${r.name}`}
                                  disabled={!e.include}
                                />
                              )}
                              {(e.mode === "recommended" || e.mode === "locked") && <span className="text-muted">—</span>}
                            </td>
                            <td data-label="מתוכנן" aria-live="polite">
                              {!e.include ? (
                                <span className="text-muted">לא בתוכנית</span>
                              ) : planned ? (
                                <>
                                  <span className="mono">{planned.amount === null ? "—" : formatCurrency(planned.amount)}</span>
                                  <span className={`sb-action sb-action-${planned.action}`}>{ACTION_LABEL[planned.action]}</span>
                                </>
                              ) : (
                                <span className="text-muted">{previewing ? "מחשב…" : "—"}</span>
                              )}
                              {e.include && manual && e.mode !== "locked" && (
                                <label className="sb-check sb-overwrite">
                                  <input type="checkbox" checked={e.overwrite} onChange={(ev) => setEdit(r, { overwrite: ev.target.checked })} />
                                  להחליף את התקציב הידני
                                </label>
                              )}
                            </td>
                            <td data-label="פעולות" className="sb-row-actions">
                              {advice && e.mode !== "recommended" && e.mode !== "locked" && (
                                <Button size="sm" variant="ghost" onClick={() => setEdit(r, { mode: "recommended", amount: "", percent: "" })} aria-label={`איפוס ${r.name} להמלצה`}>
                                  ↺ להמלצה
                                </Button>
                              )}
                              {r.lines.length > 0 && (
                                <Button size="sm" variant="ghost" onClick={() => setExclFor({ id: r.categoryId, name: r.name })} aria-label={`החרגת תנועות מההיסטוריה של ${r.name}`}>
                                  החרגות{nExcluded > 0 ? ` (${nExcluded})` : ""}
                                </Button>
                              )}
                              {r.lines.length === 0 && (
                                <Button size="sm" variant="ghost" onClick={() => setAdded((prev) => prev.filter((id) => id !== r.categoryId))} aria-label={`הסרת ${r.name} מהתוכנית`}>
                                  הסרה
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="sb-add">
                <label className="field-label" htmlFor="sb-add">קטגוריה בלי היסטוריה (סכום ידני)</label>
                <div className="row-actions">
                  <select id="sb-add" className="field-input" value={addPick} onChange={(e) => setAddPick(e.target.value)}>
                    <option value="">בחרי קטגוריה</option>
                    {addable.map((c) => <option key={c.id} value={c.id}>{`${c.icon ?? ""} ${c.name}`.trim()}</option>)}
                  </select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={addPick === ""}
                    onClick={() => {
                      const id = Number(addPick);
                      setAdded((prev) => (prev.includes(id) ? prev : [...prev, id]));
                      setAddPick("");
                    }}
                  >
                    הוספה
                  </Button>
                </div>
              </div>

              <div className="sb-footer">
                <div role="status" aria-live="polite" className="sb-footer-status">
                  {built.invalid.length > 0 && <span className="text-danger">יש להשלים סכום או אחוז (בין ‎−90 ל-200) עבור: {built.invalid.join(", ")}</span>}
                  {built.invalid.length === 0 && built.items.length === 0 && <span className="text-muted">לא נבחרה אף קטגוריה לתוכנית.</span>}
                  {previewError && <span className="text-danger">{previewError}</span>}
                  {previewing && <span className="text-muted">מחשב תצוגה מקדימה בשרת…</span>}
                  {previewReady && preview?.provisional && <span className="text-muted">ההמלצות זמניות — יידרש אישור מפורש לפני השמירה.</span>}
                </div>
                <Button onClick={() => setDialogOpen(true)} disabled={!previewReady}>
                  תצוגה מקדימה ואישור
                </Button>
              </div>
            </Card>

            <UnbudgetedPanel data={data} nameOf={nameOf} />
            <DuplicateWarningsPanel data={data} />

            <ExclusionsModal
              open={exclFor !== null}
              category={exclFor}
              basisFrom={data.months[0]?.month ?? data.targetMonth}
              basisTo={data.months[data.months.length - 1]?.month ?? data.targetMonth}
              excluded={excluded}
              onClose={() => setExclFor(null)}
              onSave={(categoryId, chosen) => {
                setExcluded((prev) => [...prev.filter((x) => x.categoryId !== categoryId), ...chosen]);
                setExclFor(null);
              }}
            />
            <PlanPreviewModal
              open={dialogOpen}
              request={previewedRequest}
              preview={preview}
              basisMonths={data.months}
              categoryName={nameOf}
              onClose={() => setDialogOpen(false)}
              onRefreshed={(p) => setPreview(p)}
              onApplied={(r) => {
                setDialogOpen(false);
                setEdits((prev) => Object.fromEntries(Object.entries(prev).map(([k, v]) => [k, { ...v, overwrite: false }])));
                setDone(
                  `נשמרו ${r.written} תקציבים ל${r.months.length === 1 ? formatMonthKey(r.months[0]) : `-${r.months.length} חודשים`}` +
                    (r.keptManual > 0 ? ` · ${r.keptManual} תקציבים ידניים נשארו כמו שהם` : "") +
                    ". אפשר לראות את התוכנית בהיסטוריה."
                );
              }}
            />
          </>
        )}
      </AsyncSection>
    </div>
  );
}

/** Month by month: is the history complete, and if not — why. Unknown is never shown as 0. */
function QualityPanel({ data }: { data: BudgetSuggestions }) {
  const complete = data.months.filter((m) => m.state === "complete").length;
  return (
    <Card title="איכות הנתונים בתקופת הבסיס">
      <p className={data.provisional ? "sb-quality-lead is-provisional" : "sb-quality-lead"}>
        {complete} מתוך {data.months.length} חודשים שלמים.
        {data.provisional ? " ההמלצות זמניות: הן מבוססות גם על חודשים שהנתונים בהם חלקיים, ויתעדכנו כשהנתונים יושלמו." : " ההמלצות מבוססות על חודשים שלמים."}
      </p>
      <ul className="sb-months">
        {data.months.map((m) => (
          <li key={m.month} className={`sb-month sb-month-${m.state}`}>
            <span className="sb-month-name">{formatMonthKey(m.month)}</span>
            <span className="sb-month-state">
              <span aria-hidden>{m.state === "complete" ? "✓" : m.state === "unknown" ? "?" : "≈"}</span> {MONTH_STATE_LABEL[m.state]}
            </span>
            {m.reasons.length > 0 && (
              <ul className="sb-month-reasons">
                {m.reasons.map((r) => <li key={r}>{REASON_LABEL[r]}</li>)}
              </ul>
            )}
            {(m.evidence.pendingOutgoing.count > 0 || m.evidence.pendingIncome.count > 0) && (
              <span className="text-muted sb-evidence">
                ממתינות לסיווג: {m.evidence.pendingOutgoing.count} יוצאות · {m.evidence.pendingIncome.count} נכנסות
              </span>
            )}
          </li>
        ))}
      </ul>
      {data.unverifiedRecurring.length > 0 && (
        <p className="text-muted sb-note">
          {data.unverifiedRecurring.length} תשלומים קבועים זוהו אך לא אומתו, ולכן לא נכללו כהתחייבות.{" "}
          <Link to="/commitments?tab=recurring">לאימות התשלומים הקבועים</Link>
        </p>
      )}
    </Card>
  );
}

/** The uncategorized ledger over the same months the average was taken from, so she sees the rows behind that figure. */
function uncategorizedLink(months: BudgetSuggestions["months"]) {
  if (months.length === 0) return "/transactions?tab=expenses&uncat=1&period=all";
  const [year, month] = months[months.length - 1].month.split("-").map(Number);
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return `/transactions?tab=expenses&uncat=1&from=${months[0].month}-01&to=${to}`;
}

/** Spending that is real but has no category budget: shown with its history, never folded into the plan. */
function UnbudgetedPanel({ data, nameOf }: { data: BudgetSuggestions; nameOf: (id: number) => string }) {
  const lines = data.lines.filter((l) => UNBUDGETED.includes(l.group));
  if (lines.length === 0) return null;
  return (
    <Card title="מוצג בנפרד — לא נכנס לתקציב הקטגוריות">
      <ul className="sb-unbudgeted">
        {lines.map((l) => (
          <li key={`${l.group}-${l.categoryId ?? "none"}`}>
            <div className="sb-unbudgeted-head">
              <strong>{GROUP_LABEL[l.group]}</strong>
              {l.categoryId !== null && l.group !== "uncategorized" && <span className="text-muted"> · {nameOf(l.categoryId)}</span>}
              <span className="sb-unbudgeted-value">
                ממוצע חודשי {l.recommendation.average === null ? <MissingValue /> : <span className="mono">{formatCurrency(l.recommendation.average)}</span>}
              </span>
            </div>
            <p className="text-muted">{UNBUDGETED_HINT[l.group]}</p>
            {l.group === "uncategorized" && <Link to={uncategorizedLink(data.months)}>לסיווג ההוצאות</Link>}
            {l.group === "unitemized_card" && <Link to="/accounts?tab=credit">לייבוא פירוט כרטיס</Link>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Possible double counts from the card-charge report: listed for review, never deducted or reclassified. */
function DuplicateWarningsPanel({ data }: { data: BudgetSuggestions }) {
  if (data.warnings.length === 0) return null;
  return (
    <Card title="חשד לספירה כפולה של חיובי אשראי">
      <p className="text-muted sb-note">
        חיובי כרטיס בבנק שנספרו כהוצאה בלי פירוט, וגם הפירוט שלהם קיים בטאב האשראי. הם נכללים בהמלצות כמו שהם — שום דבר לא קוזז, לא סווג מחדש ולא אוחד.
        כל מחזור חיוב מוצמד לשורת בנק אחת לכל היותר; כשכמה שורות מתאימות לאותו מחזור, הן נשארות לבדיקה ידנית.
      </p>
      <ul className="sb-warnings">
        {data.warnings.map((w) => (
          <li key={w.bankTransactionId} className={`sb-warning sb-warning-${w.match}`}>
            <span className="sb-warning-month">{formatMonthKey(w.month)}</span>
            <span className="mono">{formatCurrency(w.amount, { exact: true })}</span>
            <span className="sb-tag">{MATCH_LABEL[w.match]}</span>
            {w.difference !== null && w.difference !== 0 && <span className="text-muted">הפרש {formatCurrency(w.difference, { sign: true, exact: true })}</span>}
            {w.contested && <span className="text-muted">כמה חיובים מתאימים לאותו מחזור</span>}
            <span className="text-muted">{w.creditTransactionIds.length} עסקאות אשראי · שורת בנק #{w.bankTransactionId}</span>
          </li>
        ))}
      </ul>
      <Link to="/accounts?tab=reconcile">לבדיקה בהתאמת הבנק</Link>
    </Card>
  );
}
