import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { TABS } from "../app/registry";
import { Hub } from "../chrome/PageParts";
import type { RowAction } from "../components/ActionMenu";
import { EmptyState, Notice, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, Money, Tag } from "../components/ui";
import { InsideButton } from "../components/InsideButton";
import { categoryName, useData } from "../data";
import * as mock from "../state/mockServer";
import { ClassifyPanel } from "./ClassifyPanel";
import type { Txn } from "../data/types";
import { LAST_DATA, hasMonthData } from "../lib/format";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { Donut, LegendItem } from "../templates/charts";
import { DataTable, Pager } from "../templates/DataTable";
import { FilterBar, type FilterChip } from "../templates/FilterBar";

const EXCLUDE_LABEL = { principal: "החזר קרן", card_settlement: "מכוסה בפירוט הכרטיס", duplicate: "כפילות" } as const;
const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--primary)", "var(--secondary)", "var(--warning)", "var(--danger)"];

function TxnTab({ kind }: { kind: "expense" | "income" }) {
  const data = useData();
  const ms = mock.useMock();
  const { month, scenario, setMonth, readOnly } = useApp();
  const { open, toast } = useDialogs();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("all");
  const [selected, setSelected] = useState<number[]>([]);
  const [analysis, setAnalysis] = useState(false);
  const categoryParam = params.get("category");
  const uncategorized = params.get("view") === "uncategorized";

  const rows = useMemo(() => data.txns.filter((t) => t.direction === kind
    && (!categoryParam || t.category === categoryParam)
    && (!uncategorized || (t.category === null && !t.exclude))
    && (source === "all" || t.source === source)
    && (!search.trim() || t.desc.includes(search.trim()))), [data.txns, kind, categoryParam, uncategorized, source, search]);

  const chips: FilterChip[] = [];
  const dropParam = (k: string): void => { const next = new URLSearchParams(params); next.delete(k); setParams(next); };
  if (categoryParam) chips.push({ label: `קטגוריה: ${categoryName(categoryParam, ms) ?? categoryParam}`, onRemove: () => dropParam("category") });
  if (uncategorized) chips.push({ label: "לא מסווגות", onRemove: () => dropParam("view") });
  if (source !== "all") chips.push({ label: `מקור: ${source === "credit" ? "אשראי" : source === "bank" ? "בנק" : "ידני"}`, onRemove: () => setSource("all") });
  const clear = (): void => { setSearch(""); setSource("all"); setParams({ tab: params.get("tab") ?? "expenses" }); };

  const actions = (t: Txn): RowAction[] => [
    { label: "עריכה", icon: "edit", mutating: true, onClick: () => open("expenseEditor", { txn: t, kind }) },
    { label: "שיוך קטגוריה", icon: "tag", mutating: true, onClick: () => open("categoryPicker", { txnId: t.id, current: t.category }) },
    ...(t.source === "credit" ? [{ label: "לכרטיס המקור", icon: "card", onClick: () => navigate("/accounts?tab=credit&card=visa4821", { state: { from: { label: "תנועות", path: "/transactions" } } }) }] : []),
    { label: "מחיקה", icon: "trash", danger: true, mutating: true, reason: t.source === "manual" ? undefined : "תנועה מיובאת: מבטלים אותה דרך ביטול הייבוא, לא מכאן.",
      onClick: () => open("confirm", { title: "מחיקת תנועה", message: `התנועה "${t.desc}" מ־${t.date} תימחק.`, impact: "אפשר לבטל מיד אחרי המחיקה.", confirmLabel: "מחיקה", run: () => mock.deleteTxn(t.id), done: "התנועה נמחקה." }) },
  ];

  if (!data.summary.hasData) {
    return !hasMonthData(month) && scenario !== "empty"
      ? <EmptyState title="אין נתונים לחודש הזה" text="עוד לא הועלו דוחות שמכסים אותו." action={<Button onClick={() => setMonth(LAST_DATA)}>לחודש האחרון עם נתונים</Button>} />
      : <EmptyState title="עוד אין תנועות" text="אחרי העלאת דף חשבון או דוח אשראי התנועות יופיעו כאן." action={<Button variant="primary" icon="upload" onClick={() => navigate("/imports")}>העלאת דוחות</Button>} />;
  }
  const slices = data.categories.filter((c) => c.spent !== null).map((c, i) => ({ label: c.name, value: c.spent ?? 0, color: COLORS[i % COLORS.length] }));

  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      {scenario === "partial" && <Notice tone="partial" title="חלק מהאשראי לא מפורט" action={<Button size="sm" onClick={() => navigate("/imports")}>העלאת דוח</Button>}>דוח מאסטרקארד 7305 ממתין לאישור. התנועות שלו לא מוצגות עד האישור.</Notice>}
      <FilterBar search={search} onSearch={setSearch} chips={chips} onClear={clear}>
        <label className="pj-field pj-field-inline"><span>מקור</span><select value={source} onChange={(e) => setSource(e.target.value)}><option value="all">כל המקורות</option><option value="bank">בנק</option><option value="credit">אשראי</option><option value="manual">ידני</option></select></label>
        <Button variant={analysis ? "primary" : "outline"} icon="pie" aria-pressed={analysis} onClick={() => setAnalysis(!analysis)}>ניתוח</Button>
      </FilterBar>
      {selected.length > 0 && !readOnly && (
        <div className="pj-bulkbar" role="region" aria-label="פעולות על שורות נבחרות">
          <span>נבחרו {selected.length}</span>
          <Button size="sm" variant="primary" icon="tag" onClick={() => open("assignCategory", { ids: selected })}>שיוך לקטגוריה</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>ניקוי בחירה</Button>
        </div>
      )}
      <div className={analysis ? "pj-with-aside" : ""}>
        <Section id="txns" title="רשימת התנועות" minHeight={240}>
          {rows.length === 0 ? (
            uncategorized && chips.length === 1
              ? <EmptyState kind="calm" title="כל התנועות מסווגות" text="אין תנועות ללא קטגוריה בחודש הזה." />
              : <EmptyState kind="filtered" title="אין תוצאות למסננים האלה" text="יש תנועות בחודש, אבל אף אחת לא מתאימה למסננים." action={<Button onClick={clear}>ניקוי מסננים</Button>} />
          ) : (
            <>
              <DataTable<Txn> caption={kind === "income" ? "הכנסות החודש" : "הוצאות החודש"} rows={rows} rowKey={(t) => t.id} actions={actions}
                selection={readOnly ? undefined : { isOn: (t) => selected.includes(t.id), toggle: (t) => setSelected(selected.includes(t.id) ? selected.filter((x) => x !== t.id) : [...selected, t.id]), allOn: rows.every((t) => selected.includes(t.id)), toggleAll: () => setSelected(rows.every((t) => selected.includes(t.id)) ? [] : rows.map((t) => t.id)) }}
                columns={[
                  { key: "date", header: kind === "income" ? "תאריך" : "תאריך קנייה", render: (t) => <bdi className="pj-num">{t.date}</bdi> },
                  { key: "desc", header: "תיאור", render: (t) => <span dir="auto">{t.desc}{t.pending && <> <Tag>ממתין לאישור: לא נספר</Tag></>}{t.exclude && <> <Tag>{`לא נספר: ${EXCLUDE_LABEL[t.exclude]}`}</Tag></>}</span> },
                  { key: "cat", header: "קטגוריה", render: (t) => t.category ? <><Tag tone="primary">{categoryName(t.category, ms)}</Tag> <Tag>{t.assign}</Tag></> : <Tag>ללא קטגוריה</Tag>, wide: true },
                  { key: "src", header: "מקור", render: (t) => <Tag tone="source">{t.source === "credit" ? "אשראי" : t.source === "bank" ? "בנק" : "ידני"} · {t.account}</Tag>, wide: true },
                  { key: "amt", header: "סכום", num: true, render: (t) => <Money v={t.amount} dir={t.direction} exact /> },
                ]}
                card={(t) => ({ title: <span dir="auto">{t.desc}</span>, meta: <><bdi className="pj-num">{t.date}</bdi> · {categoryName(t.category, ms) ?? "ללא קטגוריה"}{t.pending ? " · ממתין לאישור" : ""}</>, amount: <Money v={t.amount} dir={t.direction} exact /> })} />
              <Pager from={1} to={rows.length} total={scenario === "partial" ? null : rows.length} />
            </>
          )}
        </Section>
        {analysis && (
          <Card title="ניתוח לפי קטגוריה" className="pj-aside">
            <Donut slices={slices} centerLabel="הוצאות" centerValue={<Money v={data.summary.spent} size="kpi" />} />
            <div className="pj-legend">{slices.map((s) => <LegendItem key={s.label} color={s.color} label={s.label} />)}</div>
          </Card>
        )}
      </div>
      <div className="pj-row-gap">
        <InsideButton metric={kind === "income" ? "income" : "spent"} title={kind === "income" ? "הכנסות החודש" : "הוצאות החודש"} />
        <Button icon="download" onClick={() => toast("הקובץ הורד (הדגמה בלבד).", { tone: "info" })}>ייצוא CSV</Button>
      </div>
      <ClassifyPanel dir={kind === "income" ? "in" : "out"} />
    </div>
  );
}

export function TransactionsPage() {
  const { readOnly } = useApp();
  const { open } = useDialogs();
  const [params] = useSearchParams();
  const kind = params.get("tab") === "incomes" ? "income" : "expense";
  return (
    <Hub title="תנועות" subtitle="הוצאות והכנסות של החודש שנבחר" tabs={TABS.transactions}
      actions={!readOnly ? <Button variant="primary" icon="plus" onClick={() => open("expenseEditor", { txn: null, kind })}>{kind === "income" ? "הוספת הכנסה" : "הוספת הוצאה"}</Button> : undefined}>
      {(tab) => <TxnTab key={tab} kind={tab === "incomes" ? "income" : "expense"} />}
    </Hub>
  );
}
