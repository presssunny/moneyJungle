import { isAxiosError } from "axios";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "../../services/api";
import { applyBudgetPlan, previewBudgetPlan } from "../../services/budgetPlan.service";
import type { PlanApplyResult, PlanPreview, PlanRequest, SuggestionMonth } from "../../types/models";
import { formatCurrency, formatMonthKey } from "../../utils/format";
import { Button } from "../common/Button";
import { ErrorMessage } from "../common/ErrorMessage";
import { Modal } from "../common/Modal";
import { ACTION_LABEL, MONTH_STATE_LABEL, REASON_LABEL } from "./smartBudgetText";

interface Props {
  open: boolean;
  /** The exact request that was previewed — approval sends this, never the live editor state. */
  request: PlanRequest | null;
  preview: PlanPreview | null;
  basisMonths: SuggestionMonth[];
  categoryName: (id: number) => string;
  onClose: () => void;
  onRefreshed: (preview: PlanPreview) => void;
  onApplied: (result: PlanApplyResult) => void;
}

/**
 * The approval step. Shows, month by month, what each budget becomes and what it replaces. Applying needs her
 * explicit consent when the advice rests on incomplete months, and again when a manual budget is replaced.
 * A 409 (data changed since the preview) loads a fresh preview for her to review — it is never applied blindly.
 */
export function PlanPreviewModal({ open, request, preview, basisMonths, categoryName, onClose, onRefreshed, onApplied }: Props) {
  const [acceptProvisional, setAcceptProvisional] = useState(false);
  const [acceptOverwrite, setAcceptOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!open) return;
    setAcceptProvisional(false);
    setAcceptOverwrite(false);
    setStale(false);
    setError("");
    setNotice("");
  }, [open]);

  if (!request || !preview) return null;
  const overwrites = preview.lines.filter((l) => l.action === "overwrite_manual");
  const writes = preview.lines.filter((l) => l.action === "create" || l.action === "update" || l.action === "overwrite_manual");
  const categories = [...new Set(preview.lines.map((l) => l.categoryId))];
  const incomplete = basisMonths.filter((m) => m.state !== "complete");
  const canApply = !stale && writes.length > 0 && (!preview.requiresProvisionalConsent || acceptProvisional) && (overwrites.length === 0 || acceptOverwrite) && !busy;

  async function apply() {
    if (!request || !preview || !canApply) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      onApplied(await applyBudgetPlan({ ...request, acceptProvisional, previewToken: preview.previewToken }));
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 409) {
        setStale(true);
        try {
          const refreshed = await previewBudgetPlan(request);
          onRefreshed(refreshed);
          setStale(false);
          setAcceptProvisional(false);
          setAcceptOverwrite(false);
          setNotice("הנתונים השתנו מאז התצוגה המקדימה, ולכן לא נשמר דבר. זו התצוגה המעודכנת — יש לעבור עליה ולאשר שוב.");
        } catch (again) {
          setError(apiErrorMessage(again, "הנתונים השתנו ולא הצלחנו להציג תצוגה מעודכנת"));
        }
      } else setError(apiErrorMessage(err, "לא הצלחנו לשמור את התקציב"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="תצוגה מקדימה ואישור"
      open={open}
      onClose={busy ? () => undefined : onClose}
      size="wide"
      footer={
        <div className="modal-actions">
          <Button onClick={apply} disabled={!canApply} aria-describedby="sb-apply-hint">
            {busy ? "שומרת…" : `אישור ושמירת ${writes.length} תקציבים`}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={busy}>חזרה לעריכה</Button>
        </div>
      }
    >
      {notice && <div className="info-banner sb-banner-warning" role="alert">{notice}</div>}
      {error && <ErrorMessage message={error} />}

      <p className="sb-modal-lead">
        {preview.months.length === 1
          ? `תקציב ל${formatMonthKey(preview.months[0])}.`
          : `תקציב ל-${preview.months.length} חודשים: ${formatMonthKey(preview.months[0])} עד ${formatMonthKey(preview.months[preview.months.length - 1])}.`}{" "}
        תקציב נעול נשמר. החלפה של תקציב ידני מוצגת בטבלה ודורשת אישור נפרד.
      </p>

      <div className="table-wrap">
        <table className="table sb-preview-table">
          <caption className="sr-only">התקציב לכל קטגוריה בכל חודש, ומה קורה לתקציב הקיים</caption>
          <thead>
            <tr>
              <th scope="col">קטגוריה</th>
              {preview.months.map((m) => <th key={m} scope="col">{formatMonthKey(m)}</th>)}
            </tr>
          </thead>
          <tbody>
            {categories.map((id) => (
              <tr key={id}>
                <th scope="row">{categoryName(id)}</th>
                {preview.months.map((m) => {
                  const l = preview.lines.find((x) => x.month === m && x.categoryId === id);
                  if (!l) return <td key={m}>—</td>;
                  return (
                    <td key={m} className={`sb-cell sb-action-${l.action}`}>
                      <span className="mono">{l.amount === null ? "—" : formatCurrency(l.amount)}</span>
                      <span className="sb-action">{ACTION_LABEL[l.action]}</span>
                      {l.action === "overwrite_manual" && l.previous && <span className="sb-previous">היה {formatCurrency(l.previous.amount)}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">סך התקציב לחודש</th>
              {preview.totals.map((t) => (
                <td key={t.month}>
                  <span className="mono">{formatCurrency(t.budgetAfter)}</span>
                  <span className="sb-action">{t.written} נשמרים · {t.keptManual} ידניים · {t.locked} נעולים</span>
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="text-muted sb-note">סך התקציב הוא תכנון, לא תחזית של עודף או גירעון.</p>

      {preview.warnings.length > 0 && (
        <div className="info-banner sb-banner-warning">
          ב-{preview.warnings.length} חיובי אשראי בתקופת הבסיס יש חשד לספירה כפולה. הם נכללים בהמלצה כמו שהם — לא קוזזו ולא שונו.
        </div>
      )}

      {preview.provisional && (
        <fieldset className="sb-consent">
          <legend>ההמלצה מבוססת על נתונים חלקיים</legend>
          {incomplete.length > 0 && (
            <ul className="sb-reasons">
              {incomplete.map((m) => (
                <li key={m.month}>
                  <strong>{formatMonthKey(m.month)} · {MONTH_STATE_LABEL[m.state]}:</strong> {m.reasons.map((r) => REASON_LABEL[r]).join(" · ")}
                </li>
              ))}
            </ul>
          )}
          {preview.requiresProvisionalConsent ? (
            <label className="sb-check">
              <input type="checkbox" checked={acceptProvisional} onChange={(e) => setAcceptProvisional(e.target.checked)} />
              הבנתי שההמלצות זמניות ועלולות להשתנות כשהנתונים יושלמו, ואני מאשרת להשתמש בהן
            </label>
          ) : (
            <p className="text-muted">כל הסכומים בתוכנית הוזנו ידנית, ולכן אין צורך לאשר שימוש בהמלצות זמניות.</p>
          )}
        </fieldset>
      )}

      {overwrites.length > 0 && (
        <fieldset className="sb-consent sb-consent-danger">
          <legend>החלפת תקציבים ידניים</legend>
          <ul className="sb-reasons">
            {overwrites.map((l) => (
              <li key={`${l.month}-${l.categoryId}`}>
                {categoryName(l.categoryId)} · {formatMonthKey(l.month)}: {formatCurrency(l.previous?.amount ?? 0)} ← {formatCurrency(l.amount ?? 0)}
              </li>
            ))}
          </ul>
          <label className="sb-check">
            <input type="checkbox" checked={acceptOverwrite} onChange={(e) => setAcceptOverwrite(e.target.checked)} />
            אני מאשרת להחליף {overwrites.length === 1 ? "תקציב ידני אחד" : `${overwrites.length} תקציבים ידניים`}
          </label>
        </fieldset>
      )}

      <p id="sb-apply-hint" className="text-muted sb-note" role="status">
        {writes.length === 0
          ? "אין מה לשמור — כל התקציבים נשארים כמו שהם."
          : preview.requiresProvisionalConsent && !acceptProvisional
            ? "כדי לשמור יש לאשר את השימוש בהמלצות הזמניות."
            : overwrites.length > 0 && !acceptOverwrite
              ? "כדי לשמור יש לאשר את החלפת התקציבים הידניים."
              : "השמירה תתבצע במלואה או לא תתבצע כלל."}
      </p>
    </Modal>
  );
}
