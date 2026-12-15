import { uploadSession } from "../services/journey.service";
import { useEffect, useRef, useState } from "react";
import { CreditWallet } from "../components/credit/CreditWallet";
import { CardBillingPanel } from "../components/credit/CardBillingPanel";
import { CardSettlementPanel } from "../components/credit/CardSettlementPanel";
import { SectionBoundary } from "../components/common/SectionBoundary";
import { listCreditCards } from "../services/future.service";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AsyncSection } from "../components/common/AsyncSection";
import { PageShell } from "../components/common/PageShell";
import { Button } from "../components/common/Button";
import { Card } from "../components/common/Card";
import { useConfirm } from "../hooks/useConfirm";
import { EmptyState } from "../components/common/EmptyState";
import { Input } from "../components/common/Input";
import { Modal } from "../components/common/Modal";
import { Select } from "../components/common/Select";
import { SkeletonCard, SkeletonChart, SkeletonRows } from "../components/common/Skeleton";
import { Table, type Column } from "../components/common/Table";
import { WidgetError } from "../components/common/WidgetError";
import { MoneyValue } from "../components/common/MoneyValue";
import { CategoryBarChart } from "../components/dashboard/CategoryBarChart";
import { SummaryCard } from "../components/dashboard/SummaryCard";
import { useMonth } from "../context/MonthContext";
import { useAsync } from "../hooks/useAsync";
import { useLookups } from "../hooks/useLookups";
import { apiErrorMessage } from "../services/api";
import { getCharts, getDataAvailability } from "../services/dashboard.service";
import { MonthDataNotice } from "../components/dashboard/MonthDataNotice";
import {
  confirmCreditImport,
  deleteCreditImport,
  getCreditImport,
  listCreditImports,
  recategorizeCredit,
  updateCreditTransaction,
} from "../services/finance.service";
import { createRule } from "../services/planning.service";
import { isSpendingCreditType, type CreditImport, type CreditImportDetail, type CreditTransaction } from "../types/models";
import { cardDigits, currentMonthKey, formatCurrency, formatDate, formatMonthKey } from "../utils/format";

/**
 * טאב־משנה "אשראי" (IA §6.2). The KPI row is scoped to the SELECTED import and
 * every card says so — an account-wide number from one file would be invented.
 * "אשראי מתגלגל" is called out because CLAUDE.md §5 excludes it from every
 * expense total, and unlabelled it reads as a missing expense.
 */
export default function CreditPage() {
  const confirmDialog = useConfirm();
  const { monthKey, setMonthKey } = useMonth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const requestedImport = params.get("importId");
  const { expenseCategories } = useLookups();
  const [selected, setSelected] = useState<CreditImportDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [monthFilter, setMonthFilter] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [learn, setLearn] = useState<{ keyword: string; categoryId: number; categoryName: string } | null>(null);
  const [message, setMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [uploadCardId, setUploadCardId] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const importPanelRef = useRef<HTMLDetailsElement>(null);
  const revealedFor = useRef<number | null>(null);
  const confirmingRef = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmFeedback, setConfirmFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const returnTo = params.get("returnTo");
  const importReturn = returnTo && /^\/imports\?session=[0-9a-f-]{36}$/i.test(returnTo) ? returnTo : null;

  const importsRes = useAsync(() => listCreditImports(), [reloadKey], "לא הצלחנו לטעון את פירוטי הכרטיסים שהועלו");
  const cardsRes = useAsync(() => listCreditCards(), [reloadKey], "לא הצלחנו לטעון את הכרטיסים לייבוא");
  const chartsRes = useAsync(() => getCharts(monthKey), [monthKey, reloadKey], "לא הצלחנו לטעון את הפילוח לפי קטגוריה");
  const availabilityRes = useAsync(getDataAvailability, [reloadKey]);
  const imports = importsRes.data;

  const load = () => setReloadKey((k) => k + 1);

  function viewMonthOnDashboard(monthKey: string) {
    setMonthKey(monthKey);
    navigate("/");
  }

  // Auto-open the most recent import so its month-by-month split is visible
  // right away instead of hidden behind a click.
  useEffect(() => {
    if (!imports || imports.length === 0 || (selected && (!requestedImport || selected.id === Number(requestedImport)))) return;
    let alive = true;
    getCreditImport(requestedImport ? Number(requestedImport) : imports[0].id)
      .then((detail) => {
        if (alive) {
          setSelected(detail);
          setDetailError("");
        }
      })
      .catch((err: unknown) => {
        if (alive) setDetailError(apiErrorMessage(err, "לא הצלחנו לפתוח את הייבוא האחרון"));
      });
    return () => {
      alive = false;
    };
  }, [imports, selected, requestedImport]);

  async function onUpload(file: File) {
    setUploading(true); setMessage("");
    try {
      const session = await uploadSession(file, uploadCardId ? { cardId: Number(uploadCardId) } : {});
      navigate(`/imports?session=${session.id}`);
    } catch (err) { setMessage(apiErrorMessage(err)); }
    finally { setUploading(false); }
  }

  async function openImport(imp: CreditImport) {
    setMonthFilter(null);
    setSelected(await getCreditImport(imp.id));
  }

  // With importId the approval is why she came: open its panel and put the button in front of her, once.
  useEffect(() => {
    if (!requestedImport || !selected || selected.id !== Number(requestedImport) || revealedFor.current === selected.id) return;
    revealedFor.current = selected.id;
    const panel = importPanelRef.current;
    if (!panel) return;
    panel.open = true;
    requestAnimationFrame(() => {
      const button = panel.querySelector<HTMLButtonElement>("[data-confirm-import]");
      (button ?? panel).scrollIntoView({ block: "center" });
      button?.focus();
    });
  }, [requestedImport, selected]);

  async function confirm(id: number) {
    if (confirmingRef.current) return; // a second click while the first is on its way sends nothing
    confirmingRef.current = true;setConfirming(true);setConfirmFeedback(null);
    try {
      setSelected(await confirmCreditImport(id));
      setConfirmFeedback({ ok: true, text: "הפירוט אושר — העסקאות נספרות עכשיו בהוצאות החודש." });
      load();
    } catch (err) {
      // The server is the judge: an import it already holds as confirmed is confirmed, whatever this request got back.
      const current = await getCreditImport(id).catch(() => null);
      if (current?.status === "confirmed") {
        setSelected(current);
        setConfirmFeedback({ ok: true, text: "הפירוט כבר אושר — אין צורך לאשר שוב." });
        load();
      } else {
        setConfirmFeedback({ ok: false, text: `${apiErrorMessage(err, "האישור לא נשמר.")} אפשר לנסות שוב.` });
      }
    } finally {
      confirmingRef.current = false;setConfirming(false);
    }
  }

  function removeImport(imp: CreditImport) {
    confirmDialog.ask(
      {
        title: "מחיקת פירוט כרטיס שהועלה",
        message: (
          <>
            הייבוא <strong>{imp.fileName}</strong> יימחק על כל {imp.totalTransactions} העסקאות שבו.
            <span className="confirm-consequence">
              אם הייבוא אושר, הסכומים שלו ייגרעו מהדשבורד ומההוצאות. שורות הבנק ייבדקו מחדש
              כדי שחיוב הכרטיס לא ייעלם מהחישוב.
            </span>
          </>
        ),
        confirmLabel: "מחיקת הייבוא",
        tone: "danger",
      },
      async () => {
        await deleteCreditImport(imp.id);
        if (selected?.id === imp.id) setSelected(null);
        load();
      }
    );
  }

  async function setTransactionCategory(tx: CreditTransaction, categoryId: number | null) {
    await updateCreditTransaction(tx.id, categoryId);
    load();
    if (selected) setSelected(await getCreditImport(selected.id));
    // Offer to learn: create a rule so similar businesses classify automatically
    if (categoryId !== null) {
      const category = expenseCategories.find((c) => c.id === categoryId);
      const keyword = tx.businessName.trim().split(/[\s,\-/()]+/).filter(Boolean)[0] ?? tx.businessName.trim();
      if (category && keyword) {
        setLearn({ keyword, categoryId, categoryName: `${category.icon ?? ""} ${category.name}` });
      }
    }
  }

  async function confirmLearn() {
    if (!learn || !learn.keyword.trim()) return;
    try {
      await createRule({ keyword: learn.keyword.trim(), categoryId: learn.categoryId });
      const result = await recategorizeCredit();
      setMessage(`נוצר חוק · סווגו אוטומטית עוד ${result.categorized} עסקאות`);
      if (selected) setSelected(await getCreditImport(selected.id));
      load();
    } catch (err) {
      setMessage(apiErrorMessage(err));
    } finally {
      setLearn(null);
    }
  }

  async function reapplyRules() {
    const result = await recategorizeCredit();
    setMessage(`סווגו אוטומטית ${result.categorized} עסקאות מתוך ${result.scanned} שלא היו מסווגות`);
    if (selected) setSelected(await getCreditImport(selected.id));
    load();
  }

  // --- KPI inputs (§6.2) -------------------------------------------------
  // Everything below is a count/sum over rows that are already on screen; no
  // financial rule is recomputed. "financing" is shown separately because
  // CLAUDE.md §5 excludes it from expense totals.
  const pendingImports = (imports ?? []).filter((imp) => imp.status !== "confirmed");
  const pendingTransactions = pendingImports.reduce((sum, imp) => sum + imp.totalTransactions, 0);
  const selectedTransactions = selected?.transactions ?? [];
  const financingTotal = selectedTransactions
    .filter((tx) => !isSpendingCreditType(tx.transactionType))
    .reduce((sum, tx) => sum + Number(tx.amount), 0);
  const uncategorizedCount = selectedTransactions.filter(
    (tx) => tx.categoryId === null && isSpendingCreditType(tx.transactionType)
  ).length;
  const thisMonth = currentMonthKey();
  const nextBilling =
    (selected?.monthlyBreakdown ?? []).filter((m) => m.monthKey >= thisMonth).sort((a, b) => a.monthKey.localeCompare(b.monthKey))[0] ??
    null;

  const monthRange = (row: CreditImport) => {
    if (row.firstBillingDate && row.lastBillingDate) {
      const first = formatMonthKey(row.firstBillingDate.slice(0, 7));
      const last = formatMonthKey(row.lastBillingDate.slice(0, 7));
      return first === last ? first : `${last} – ${first}`;
    }
    return formatMonthKey(`${row.importYear}-${String(row.importMonth).padStart(2, "0")}`);
  };

  const importColumns: Column<CreditImport>[] = [
    { key: "file", header: "קובץ", render: (row) => row.fileName },
    { key: "months", header: "חודשי חיוב", render: (row) => monthRange(row) },
    { key: "count", header: "עסקאות", align: "center", render: (row) => row.totalTransactions },
    { key: "total", header: "הוצאה בפועל", align: "left", render: (row) => <MoneyValue amount={Number(row.totalAmount)} /> },
    {
      key: "status",
      header: "סטטוס",
      render: (row) =>
        row.status === "confirmed" ? <span className="text-success">מאושר ✓</span> : <span className="text-warning">ממתין לאישור</span>,
    },
    {
      key: "actions",
      header: "",
      align: "left",
      render: (row) => (
        <span className="row-actions">
          <Button size="sm" variant="ghost" onClick={() => openImport(row)} aria-label="פתיחת הייבוא">👁️</Button>
          <Button size="sm" variant="ghost" onClick={() => removeImport(row)} aria-label="מחיקת הייבוא">🗑️</Button>
        </span>
      ),
    },
  ];

  const TYPE_BADGE: Record<string, { label: string; className: string }> = {
    standing_order: { label: "הוראת קבע", className: "tx-badge tx-badge-info" },
    credit: { label: "תשלומים", className: "tx-badge tx-badge-info" },
    refund: { label: "זיכוי", className: "tx-badge tx-badge-good" },
    financing: { label: "אשראי מתגלגל", className: "tx-badge tx-badge-muted" },
    loan_proceeds: { label: "קבלת הלוואה", className: "tx-badge tx-badge-muted" },
    loan_repayment: { label: "החזר הלוואה", className: "tx-badge tx-badge-muted" },
  };

  const txColumns: Column<CreditTransaction>[] = [
    { key: "date", header: "תאריך רכישה", render: (row) => formatDate(row.transactionDate) },
    { key: "charge", header: "מועד חיוב בכרטיס", render: (row) => (row.chargeDate ? formatDate(row.chargeDate) : "לא ידוע") },
    {
      key: "business",
      header: "בית עסק",
      render: (row) => (
        <span>
          {row.businessName}
          {TYPE_BADGE[row.transactionType] && (
            <span className={TYPE_BADGE[row.transactionType].className}>{TYPE_BADGE[row.transactionType].label}</span>
          )}
        </span>
      ),
    },
    {
      key: "amount",
      header: "סכום",
      align: "left",
      render: (row) => {
        const amount = Number(row.amount);
        return <MoneyValue amount={amount} className={amount < 0 ? "text-success" : ""} />;
      },
    },
    { key: "payments", header: "תשלומים", align: "center", render: (row) => (row.paymentCount > 1 ? `${row.paymentCount} תשלומים` : "—") },
    {
      key: "category",
      header: "קטגוריה",
      render: (row) =>
        !isSpendingCreditType(row.transactionType) ? (
          <span className="text-muted">— לא נספר —</span>
        ) : (
          <Select
            options={expenseCategories.map((c) => ({ value: c.id, label: `${c.icon ?? ""} ${c.name}` }))}
            placeholder="לא מסווג"
            value={row.categoryId ?? ""}
            onChange={(e) => setTransactionCategory(row, e.target.value ? Number(e.target.value) : null)}
          />
        ),
    },
  ];

  const searchLower = search.trim().toLowerCase();
  const filteredTransactions = (selected?.transactions ?? []).filter((t) => {
    if (monthFilter && t.billingDate.slice(0, 7) !== monthFilter) return false;
    if (searchLower && !t.businessName.toLowerCase().includes(searchLower)) return false;
    if (catFilter === "none" && t.categoryId !== null) return false;
    if (catFilter && catFilter !== "none" && String(t.categoryId) !== catFilter) return false;
    if (typeFilter && t.transactionType !== typeFilter) return false;
    return true;
  });

  const importToolbar = (
        <>
          <Select label="כרטיס בדוח שמעלים" value={uploadCardId} disabled={uploading || cardsRes.loading} onChange={(e) => setUploadCardId(e.target.value)} options={[{ value: "", label: "ללא שיוך / דוח עם כמה כרטיסים" }, ...(cardsRes.data ?? []).map((card) => ({ value: String(card.id), label: `${card.name} · ${cardDigits(card.lastFour)}` }))]} />
          <Button onClick={() => fileRef.current?.click()} disabled={uploading}>
            {uploading ? "מעלה..." : "העלאת פירוט כרטיס 📂"}
          </Button>
          <Button variant="outline" onClick={reapplyRules}>סיווג אוטומטי מחדש 🏷️</Button>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUpload(file);
              e.target.value = "";
            }}
          />
          <span className="text-muted">
            מעלים קובץ מכל חברת אשראי (כאל / מקס / ישראכרט...) — העסקאות מפוצלות אוטומטית לפי חודש החיוב, מסווגות לפי חוקים, ותנועות "אשראי מתגלגל" לא נספרות כהוצאה
          </span>
        </>
  );

  return (
    <PageShell>

      {message && <div className="info-banner">{message}</div>}
      {cardsRes.error && <WidgetError title="לא הצלחנו לטעון את הכרטיסים לייבוא" detail={cardsRes.error} onRetry={cardsRes.reload} inline />}
      {detailError && (
        <WidgetError title="לא הצלחנו לפתוח את הייבוא האחרון" detail={detailError} onRetry={load} inline />
      )}

      <SectionBoundary title="הארנק לא הוצג. שאר הדף לא הושפע."><CreditWallet key={monthKey} monthKey={monthKey} revision={reloadKey} imports={imports ?? []} onChanged={load} onImport={() => {
        if (importPanelRef.current) {
          importPanelRef.current.open = true;
          importPanelRef.current.scrollIntoView({ block: "start" });
          importPanelRef.current.querySelector("summary")?.focus();
        }
      }} /></SectionBoundary>
      <SectionBoundary title="נתוני החיוב של הכרטיסים לא הוצגו. שאר הדף לא הושפע."><CardBillingPanel /></SectionBoundary>
      <SectionBoundary title="התאמת חיובי הכרטיס בבנק לא הוצגה. שאר הדף לא הושפע."><CardSettlementPanel /></SectionBoundary>

      <details className="card" ref={importPanelRef}><summary>ייבוא דוחות, אישור וסיווג עסקאות {pendingTransactions > 0 ? `(${pendingTransactions} ממתינות)` : ""}</summary>
      <div className="page-toolbar">{importToolbar}</div>
      {/* KPI (§6.2) — scoped to the selected import, and each card says so. */}
      <div className="kpi-row">
        <AsyncSection
          resource={importsRes}
          errorTitle="לא הצלחנו לטעון את נתוני הכרטיסים"
          skeleton={<SkeletonCard />}
        >
          {() => (
            <>
              <SummaryCard
                label="הוצאות מיוחסות מחודש זה והלאה"
                value={nextBilling ? formatCurrency(nextBilling.total) : "—"}
                // Without a loaded import we genuinely do not know — not ₪0 (§1.2).
                certainty={nextBilling ? "measured" : "unknown"}
                sub={nextBilling ? `${formatMonthKey(nextBilling.monthKey)} · בייבוא הנבחר, לא מועד ירידה מהבנק` : "אין הוצאות מיוחסות מחודש זה בייבוא הנבחר"}
              />
              <SummaryCard
                label="עסקאות ממתינות לאישור"
                value={String(pendingTransactions)}
                tone={pendingTransactions > 0 ? "warning" : "success"}
                sub={pendingTransactions > 0 ? `ב־${pendingImports.length} ייבואים` : "הכול מאושר ✓"}
              />
              <SummaryCard
                label="אשראי מתגלגל"
                value={formatCurrency(financingTotal)}
                sub="מימון פנימי — לא נספר בהוצאות"
              />
              <SummaryCard
                label="עסקאות בכרטיס ללא קטגוריה"
                value={String(uncategorizedCount)}
                tone={uncategorizedCount > 0 ? "warning" : "success"}
                sub={uncategorizedCount > 0 ? "בייבוא הנבחר · לחיצה מסננת" : "בייבוא הנבחר"}
                onClick={uncategorizedCount > 0 ? () => setCatFilter("none") : undefined}
              />
            </>
          )}
        </AsyncSection>
      </div>

      <Card title={`עסקאות בכרטיס לפי קטגוריה — ${formatMonthKey(monthKey)}`}>
        {availabilityRes.data && <MonthDataNotice data={availabilityRes.data} scope="credit" />}
        <AsyncSection
          resource={chartsRes}
          errorTitle="לא הצלחנו לטעון את פילוח האשראי"
          skeleton={<SkeletonChart />}
          isEmpty={(data) => data.creditByCategory.length === 0}
          emptyState={
            <EmptyState
              icon="💳"
              title="אין עסקאות בכרטיסי אשראי בחודש הזה"
              hint="גררי לכאן קובץ אקסל מאתר חברת האשראי"
            />
          }
        >
          {(data) => <CategoryBarChart data={data.creditByCategory} />}
        </AsyncSection>
      </Card>

      <Card title="ייבואים">
        <AsyncSection
          resource={importsRes}
          errorTitle="לא הצלחנו לטעון את ייבואי האשראי"
          skeleton={<SkeletonRows rows={3} />}
        >
          {(rows) => (
            <Table
              columns={importColumns}
              rows={rows}
              rowKey={(row) => row.id}
              emptyState={
                <EmptyState
                  icon="💳"
                  title="עוד לא הועלה פירוט כרטיס אשראי"
                  hint="גררי לכאן קובץ אקסל מאתר חברת האשראי"
                />
              }
            />
          )}
        </AsyncSection>
      </Card>

      {selected && selected.monthlyBreakdown && selected.monthlyBreakdown.length > 1 && (
        <Card title={`הקובץ מכסה ${selected.monthlyBreakdown.length} חודשי חיוב`}>
          <p className="settings-hint">
            לחיצה על חודש מסננת את העסקאות למטה · הכפתור פותח את החודש בדשבורד המלא
          </p>
          <div className="credit-month-cards">
            {selected.monthlyBreakdown.map((m) => (
              <div
                key={m.monthKey}
                className={`credit-month-card ${monthFilter === m.monthKey ? "credit-month-card-active" : ""}`}
              >
                <button
                  type="button"
                  className="credit-month-main"
                  onClick={() => setMonthFilter(monthFilter === m.monthKey ? null : m.monthKey)}
                >
                  <span className="credit-month-name">{formatMonthKey(m.monthKey)}</span>
                  <span className="credit-month-total"><MoneyValue amount={m.total} /></span>
                  <span className="text-muted">{m.count} עסקאות</span>
                </button>
                <button
                  type="button"
                  className="credit-month-link"
                  onClick={() => viewMonthOnDashboard(m.monthKey)}
                  title="פתיחת החודש בדשבורד"
                >
                  לדשבורד ←
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {selected && (
        <Card
          title={
            monthFilter
              ? `עסקאות — ${formatMonthKey(monthFilter)}`
              : `כל העסקאות — ${selected.fileName}`
          }
          action={
            <span className="row-actions">
              {monthFilter && (
                <Button size="sm" variant="ghost" onClick={() => setMonthFilter(null)}>
                  הצגת כל החודשים ✕
                </Button>
              )}
              {selected.status !== "confirmed" ? (
                <Button size="sm" data-confirm-import disabled={confirming} aria-busy={confirming} onClick={() => confirm(selected.id)}>
                  {confirming ? "מאשרים…" : "אישור הייבוא ✓"}
                </Button>
              ) : (
                <span className="text-success">מאושר ✓</span>
              )}
            </span>
          }
        >
          {confirmFeedback && (confirmFeedback.ok ? (
            <p role="status" className="info-banner">
              {confirmFeedback.text}{importReturn && <> <Link to={importReturn}>חזרה לסיום הייבוא</Link></>}
            </p>
          ) : (
            <p role="alert" className="error-message">{confirmFeedback.text}</p>
          ))}
          <div className="filter-bar">
            <Input
              placeholder="חיפוש בית עסק…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="חיפוש לפי בית עסק"
            />
            <Select
              options={[
                { value: "", label: "כל הקטגוריות" },
                { value: "none", label: "לא מסווג" },
                ...expenseCategories.map((c) => ({ value: String(c.id), label: `${c.icon ?? ""} ${c.name}` })),
              ]}
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              aria-label="סינון לפי קטגוריה"
            />
            <Select
              options={[
                { value: "", label: "כל הסוגים" },
                { value: "regular", label: "רגילות" },
                { value: "standing_order", label: "הוראות קבע" },
                { value: "credit", label: "תשלומים" },
                { value: "refund", label: "זיכויים" },
                { value: "financing", label: "אשראי מתגלגל" },
              ]}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="סינון לפי סוג"
            />
            {(search || catFilter || typeFilter) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSearch("");
                  setCatFilter("");
                  setTypeFilter("");
                }}
              >
                ניקוי סינון ✕
              </Button>
            )}
          </div>
          <Table
            columns={txColumns}
            rows={filteredTransactions}
            rowKey={(row) => row.id}
            emptyState={
              /* Genuinely empty vs "the filter cut everything" need opposite actions (§4.5). */
              selectedTransactions.length === 0 ? (
                <EmptyState icon="💳" title="אין עסקאות בייבוא הזה" />
              ) : (
                <EmptyState
                  icon="🔍"
                  title="אין תוצאות למסננים הנוכחיים"
                  action={
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSearch("");
                        setCatFilter("");
                        setTypeFilter("");
                        setMonthFilter(null);
                      }}
                    >
                      ניקוי מסננים
                    </Button>
                  }
                />
              )
            }
          />
        </Card>
      )}

      </details>
      <Modal
        title="לסווג אוטומטית עסקאות דומות?"
        open={learn !== null}
        onClose={() => setLearn(null)}
      >
        {learn && (
          <>
            <p className="settings-hint">
              כל עסקה עתידית שתכיל את מילת המפתח תסווג אוטומטית ל־<strong>{learn.categoryName}</strong>. אפשר לערוך את מילת המפתח:
            </p>
            <Input
              label="מילת מפתח"
              value={learn.keyword}
              onChange={(e) => setLearn({ ...learn, keyword: e.target.value })}
            />
            <div className="modal-actions">
              <Button onClick={confirmLearn}>צור חוק וסווג</Button>
              <Button variant="ghost" onClick={() => setLearn(null)}>לא עכשיו</Button>
            </div>
          </>
        )}
      </Modal>

      {confirmDialog.dialog}
    </PageShell>
  );
}
