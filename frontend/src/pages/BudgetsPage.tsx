import { PageShell } from "../components/common/PageShell";
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { AsyncSection } from "../components/common/AsyncSection";
import { Button } from "../components/common/Button";
import { Card } from "../components/common/Card";
import { DataGapNotice } from "../components/common/DataGapNotice";
import { ErrorMessage } from "../components/common/ErrorMessage";
import { Modal } from "../components/common/Modal";
import { MoneyValue } from "../components/common/MoneyValue";
import { Select } from "../components/common/Select";
import { SkeletonCard } from "../components/common/Skeleton";
import { TabbedHub } from "../components/common/TabbedHub";
import { BudgetPlanHistory } from "../components/budgets/BudgetPlanHistory";
import { SmartBudgetPlanner } from "../components/budgets/SmartBudgetPlanner";
import { useMonth } from "../context/MonthContext";
import { usePrivacy } from "../context/privacyState";
import { useAsync } from "../hooks/useAsync";
import { useConfirm } from "../hooks/useConfirm";
import { useLookups } from "../hooks/useLookups";
import { apiErrorMessage } from "../services/api";
import { copyBudgets, deleteBudget, listBudgets, upsertBudget } from "../services/finance.service";
import { formatDate, formatMonthKey } from "../utils/format";
import "../styles/budget-month.css";

type MonthlyBudget = Awaited<ReturnType<typeof listBudgets>>;
type BudgetOverview = NonNullable<MonthlyBudget["budgetOverview"]>;
type CategoryBudget = BudgetOverview["categories"][number];

export default function BudgetsPage() {
  const { monthKey } = useMonth();
  return (
    <TabbedHub
      tabs={[
        { key: "month", label: "התקציב החודשי", icon: "🎯", element: <BudgetMonthView key={monthKey} monthKey={monthKey} /> },
        { key: "plan", label: "תכנון מההיסטוריה", icon: "📈", element: <SmartBudgetPlanner /> },
        { key: "history", label: "היסטוריית תוכניות", icon: "🗂️", element: <BudgetPlanHistory /> },
      ]}
    />
  );
}

function BudgetMonthView({ monthKey }: { monthKey: string }) {
  const { hidden } = usePrivacy();
  const { expenseCategories } = useLookups();
  const confirm = useConfirm();
  const resource = useAsync(() => listBudgets(monthKey), [monthKey], "לא הצלחנו לטעון את נתוני התקציב", ["categories", "credit", "bank", "imports", "expenses", "documents"]);
  const [formOpen, setFormOpen] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  const used = new Set(resource.data?.budgets.map((row) => row.categoryId));
  const available = expenseCategories.filter((category) => !used.has(category.id));

  function openForm() {
    setCategoryId("");
    setAmount("");
    setError("");
    setFormOpen(true);
  }

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving.current || !categoryId || amount === "") return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await upsertBudget(monthKey, Number(categoryId), Number(amount));
      setFormOpen(false);
      setMessage("התקציב נשמר");
      await resource.reload();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function copyFromPrevious() {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await copyBudgets(monthKey);
      setMessage(`הועתקו ${result.copied ?? 0} תקציבים מהחודש הקודם`);
      await resource.reload();
    } catch (err) {
      setMessage(apiErrorMessage(err));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function remove(id: number, name: string) {
    confirm.ask(
      {
        title: "מחיקת תקציב",
        message: `היעד של ${name} יימחק לחודש הזה. הקטגוריה והעסקאות יישארו.`,
        confirmLabel: "מחיקה",
        tone: "danger",
      },
      async () => {
        await deleteBudget(id);
        setMessage("התקציב נמחק");
        await resource.reload();
      },
    );
  }

  return (
    <PageShell
      toolbar={
        <>
          <Button onClick={openForm} disabled={hidden || busy}>הוספת תקציב</Button>
          <Button variant="outline" onClick={copyFromPrevious} disabled={hidden || busy}>העתקת תקציבים מחודש קודם</Button>
        </>
      }
    >
      <div className="budget-month" dir="rtl">
        <h2>תקציב · {formatMonthKey(monthKey)}</h2>
        {hidden && <p className="text-muted">כדי לערוך תקציב, הציגי שוב את הסכומים.</p>}
        {message && <p className="info-banner" role="status">{message}</p>}
        <AsyncSection resource={resource} errorTitle="לא הצלחנו לטעון את נתוני התקציב" skeleton={<SkeletonCard />}>
          {(data) => data.financial?.monthKey === monthKey && data.budgetOverview ? (
            <BudgetMonthContents
              financial={data.financial}
              overview={data.budgetOverview}
              monthKey={monthKey}
              current={!resource.loading && !resource.error}
              remove={remove}
              onSaved={async () => { setMessage("התקציב נשמר"); await resource.reload(); }}
            />
          ) : <DataGapNotice tone="missing" title="סיכום התקציב לא זמין" />}
        </AsyncSection>
      </div>

      <Modal title="הגדרת תקציב חודשי" open={formOpen} onClose={() => { if (!busy) setFormOpen(false); }}>
        <form onSubmit={create}>
          {error && <ErrorMessage message={error} />}
          {available.length === 0 && <p className="text-muted">אין קטגוריות נוספות לבחירה.</p>}
          <Select
            label="קטגוריה"
            options={available.map((category) => ({ value: category.id, label: category.name }))}
            placeholder="בחרי קטגוריה"
            required
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          />
          <AmountField label="תקציב חודשי (₪)" amount={amount} onChange={setAmount} />
          <div className="modal-actions">
            <Button type="submit" disabled={busy || available.length === 0}>שמירה</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setFormOpen(false)}>ביטול</Button>
          </div>
        </form>
      </Modal>

      {confirm.dialog}
    </PageShell>
  );
}

function BudgetMonthContents({
  financial, overview, monthKey, current, remove, onSaved,
}: {
  financial: NonNullable<MonthlyBudget["financial"]>;
  overview: BudgetOverview;
  monthKey: string;
  current: boolean;
  remove: (id: number, name: string) => void;
  onSaved: () => Promise<void>;
}) {
  const { hidden } = usePrivacy();
  const [view, setView] = useState<"cards" | "table">("cards");
  const { coverage, overlapRisk, comparison, bankCoverage } = financial;
  const { target, recordedSpending, budgetedSpending, remaining, overrun, status, categories } = overview;
  return (
    <>
      {coverage.state !== "complete" && (
        <DataGapNotice title={coverage.state === "unknown" ? "כיסוי הנתונים לא ידוע" : "כיסוי הנתונים חלקי"} tone="warning">
          <p>הסכומים משקפים את הנתונים שנקלטו עד כה{bankCoverage?.to ? `, עם נתוני בנק עד ${formatDate(bankCoverage.to)}` : ""}.</p>
        </DataGapNotice>
      )}
      {overlapRisk && (
        <DataGapNotice title="חשד לחפיפה בין חיובי הבנק לפירוטי האשראי" tone="warning">
          <p>סכומי ההוצאה כוללים את הרשומות הקיימות. ההתאמה עדיין דורשת בדיקה.</p>
        </DataGapNotice>
      )}
      <dl className="budget-month-summary" aria-label="סיכום התקציב">
        <div className="card"><dt>תקציב מאושר</dt><dd>{target === null ? "לא הוגדר תקציב" : <MoneyValue amount={target} exact />}</dd></div>
        <div className="card">
          <dt>הוצאה רשומה</dt><dd><MoneyValue amount={recordedSpending} exact /></dd>
          {target !== null && <dd className="budget-month-caption">מתוכה בקטגוריות מתוקצבות · <MoneyValue amount={budgetedSpending} exact /></dd>}
        </div>
        <div className="card">
          <dt>נותר בתקציב</dt>
          <dd>{target === null ? "טרם נקבע יעד" : <MoneyValue amount={remaining} exact />}</dd>
          {!hidden && overrun !== null && overrun > 0 && (
            <dd className="budget-month-caption">חריגות בקטגוריות · <MoneyValue amount={overrun} exact /></dd>
          )}
          {status === "within" && current && !hidden && <dd className="budget-month-caption">בתוך התקציב המאושר</dd>}
          {(coverage.state !== "complete" || status === "partial") && target !== null && <dd className="budget-month-caption">לפי הנתונים שנקלטו עד כה</dd>}
        </div>
      </dl>

      <Card title="הוצאות מחוץ לתקציב">
        <dl className="budget-month-outside">
          <div><dt>בקטגוריות ללא תקציב</dt><dd><MoneyValue amount={overview.unbudgetedSpending} exact /></dd></div>
          <div><dt>ללא קטגוריה</dt><dd><MoneyValue amount={overview.uncategorizedSpending} exact /></dd></div>
        </dl>
      </Card>

      <Card title="קטגוריות" action={
        <div className="budget-month-buttons" role="group" aria-label="תצוגת קטגוריות">
          <Button type="button" variant={view === "cards" ? "primary" : "ghost"} aria-pressed={view === "cards"} onClick={() => setView("cards")}>כרטיסים</Button>
          <Button type="button" variant={view === "table" ? "primary" : "ghost"} aria-pressed={view === "table"} onClick={() => setView("table")}>טבלה</Button>
        </div>
      }>
        {categories.length === 0 ? <p className="text-muted">עדיין אין תקציבים או הוצאות משויכות לקטגוריות בחודש הזה.</p>
          : view === "cards" ? (
            <ul className="budget-month-categories">
              {categories.map((category) => (
                <BudgetCategoryRow key={category.categoryId} category={category} monthKey={monthKey} remove={remove} onSaved={onSaved} />
              ))}
            </ul>
          ) : (
            <div className="table-wrap">
              <table className="table" aria-label="תקציבים לפי קטגוריה">
                <thead><tr><th scope="col">קטגוריה</th><th scope="col">תקציב</th><th scope="col">הוצאה רשומה</th><th scope="col">יתרה וניצול</th><th scope="col">פעולות</th></tr></thead>
                <tbody>{categories.map((category) => (
                  <BudgetCategoryRow key={category.categoryId} category={category} monthKey={monthKey} remove={remove} onSaved={onSaved} table />
                ))}</tbody>
              </table>
            </div>
          )}
      </Card>

      {comparison && (
        <details className="card budget-month-comparison">
          <summary>השוואה לחודש הקודם</summary>
          {comparison.spending === null ? (
            <p>אין נתוני הוצאה בהיקף מתאים להשוואה עם {formatMonthKey(comparison.monthKey)}.</p>
          ) : (
            <p>הוצאה רשומה ב{formatMonthKey(comparison.monthKey)} · <MoneyValue amount={comparison.spending} exact />
              {comparison.spendingDelta !== null && <> · הפרש בהוצאה <MoneyValue amount={comparison.spendingDelta} signed exact /></>}
            </p>
          )}
          {comparison.spending !== null && (comparison.coverage.state !== "complete" || comparison.overlapRisk) && (
            <p className="text-muted">נתוני החודש הקודם חלקיים או כוללים חיובים שעדיין דורשים התאמה.</p>
          )}
        </details>
      )}
    </>
  );
}

function AmountField({ label, amount, onChange, inputRef }: {
  label: string;
  amount: string;
  onChange: (value: string) => void;
  inputRef?: RefObject<HTMLInputElement>;
}) {
  const id = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className="field-input"
        ref={inputRef}
        type="number"
        min="0"
        max="9999999999"
        step="0.01"
        inputMode="decimal"
        required
        value={amount}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function BudgetCategoryRow({ category, monthKey, remove, onSaved, table = false }: {
  table?: boolean;
  category: CategoryBudget;
  monthKey: string;
  remove: (id: number, name: string) => void;
  onSaved: () => Promise<void>;
}) {
  const { hidden } = usePrivacy();
  const { categoryId, name, budgetId, target, spent, remaining, overrun, usedPercent, source, fixed, variable, unclassified } = category;
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const editingField = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const saving = useRef(false);
  const focusEditButton = useRef(false);
  const isOverrun = !hidden && overrun !== null && overrun > 0;

  useLayoutEffect(() => {
    if (editing) {
      editingField.current?.focus();
    } else if (focusEditButton.current) {
      focusEditButton.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  function closeEdit() {
    if (saving.current) return;
    focusEditButton.current = true;
    setEditing(false);
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving.current || categoryId === null || amount === "") return;
    saving.current = true;
    setBusy(true);
    setError("");
    let saved = false;
    try {
      await upsertBudget(monthKey, categoryId, Number(amount));
      saved = true;
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      saving.current = false;
      setBusy(false);
    }
    if (saved) {
      closeEdit();
      await onSaved();
    }
  }

  const progress = !hidden && target !== null && target > 0 && usedPercent !== null && (
    <progress className="budget-month-progress" max={100} value={usedPercent} aria-label={`ניצול התקציב של ${name}`} />
  );
  const actions = editing ? (
        <form className="budget-month-editor" onSubmit={save} onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            closeEdit();
          }
        }}>
          {error && <ErrorMessage message={error} />}
          <AmountField inputRef={editingField} label={`תקציב חודשי ל${name} (₪)`} amount={amount} onChange={setAmount} />
          <div className="budget-month-buttons">
            <Button type="submit" disabled={busy}>שמירה</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={closeEdit}>ביטול</Button>
          </div>
        </form>
      ) : (
        <div className="budget-month-buttons">
          <button
            ref={editButton}
            className="btn btn-outline btn-md"
            type="button"
            aria-label={`עריכת התקציב של ${name}`}
            disabled={hidden || categoryId === null}
            onClick={() => {
              setAmount(target === null ? "" : String(target));
              setError("");
              setEditing(true);
            }}
          >
            {target === null ? "הגדרת תקציב" : "עריכת תקציב"}
          </button>
          {budgetId !== null && <Button type="button" variant="outline" aria-label={`מחיקת התקציב של ${name}`} disabled={hidden} onClick={() => remove(budgetId, name)}>מחיקה</Button>}
        </div>
      );

  if (table) {
    return (
      <tr>
        <td data-label="קטגוריה">{name}{source === "generated" && <span className="sb-tag">מתוכנית מאושרת</span>}</td>
        <td data-label="תקציב">{target === null ? "לא הוגדר" : <MoneyValue amount={target} exact />}</td>
        <td data-label="הוצאה רשומה"><MoneyValue amount={spent} exact /></td>
        <td data-label="יתרה וניצול">
          {target !== null && <><span>{isOverrun ? "חריגה" : "נותר"} </span><MoneyValue amount={isOverrun ? overrun : remaining} exact /></>}
          {progress}
        </td>
        <td data-label="">{actions}</td>
      </tr>
    );
  }

  return (
    <li className="budget-month-category">
      <div className="budget-month-category-head">
        <h3>{name}</h3>
        {source === "generated" && <span className="sb-tag">מתוכנית מאושרת</span>}
      </div>
      <dl className="budget-month-category-values">
        <div><dt>תקציב</dt><dd>{target === null ? "לא הוגדר" : <MoneyValue amount={target} exact />}</dd></div>
        <div><dt>הוצאה רשומה</dt><dd><MoneyValue amount={spent} exact /></dd></div>
        {target !== null && <div><dt>{isOverrun ? "חריגה" : "נותר"}</dt><dd className={isOverrun ? "text-danger" : undefined}><MoneyValue amount={isOverrun ? overrun : remaining} exact /></dd></div>}
      </dl>
      {progress}
      {(fixed !== null || variable !== null || unclassified !== null) && (
        <details className="budget-month-breakdown">
          <summary>סוגי הוצאה</summary>
          <dl>
            <div><dt>קבועה מאומתת</dt><dd><MoneyValue amount={fixed} exact /></dd></div>
            <div><dt>משתנה מזוהה</dt><dd><MoneyValue amount={variable} exact /></dd></div>
            <div><dt>טרם סווגה</dt><dd><MoneyValue amount={unclassified} exact /></dd></div>
          </dl>
        </details>
      )}
      {actions}
    </li>
  );
}
