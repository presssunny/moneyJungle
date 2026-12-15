import { useState } from "react";
import { EmptyState, Notice, ReadOnlyNote } from "../components/feedback";
import { Button, Card, ChipView, CERTAINTY, Money, Tag } from "../components/ui";
import { insideOf, useData } from "../data";
import { BUDGET_GROUPS } from "../data/base";
import type { PlanRow } from "../data/types";
import { Lines } from "../dialogs/Extra";
import { monthLabel, parseAmount } from "../lib/format";
import { useApp } from "../state/AppState";
import { useDialogs, type PlanPreviewRow } from "../state/dialogs";
import { useMock } from "../state/mockServer";

const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

type Source = "rec" | "manual";

export function PlanView() {
  const d = useData();
  const ms = useMock();
  const { month, readOnly } = useApp();
  const { open } = useDialogs();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [source, setSource] = useState<Record<string, Source>>({});
  const [skip, setSkip] = useState<Record<string, boolean>>({});

  if (readOnly) return <><ReadOnlyNote /><EmptyState kind="no-permission" title="אין הרשאה להחלת תוכנית" text="אפשר לעיין בהיסטוריית התוכניות בלשונית הבאה." /></>;
  if (!d.summary.hasData) return <EmptyState title="אין נתוני חודש לתכנון" text="התכנון נשען על היסטוריה. אחרי העלאת דוחות אפשר לתכנן יעדים." />;

  const textOf = (r: PlanRow): string => edits[r.id] ?? (r.current !== null ? String(r.current) : "");
  const parsedOf = (r: PlanRow): number | null => (textOf(r).trim() === "" ? null : parseAmount(textOf(r), { allowZero: true }));
  const invalidOf = (r: PlanRow): boolean => textOf(r).trim() !== "" && parsedOf(r) === null;
  const included = (r: PlanRow): boolean => !skip[r.id];
  const changed = d.planRows.filter((r) => included(r) && !invalidOf(r) && parsedOf(r) !== r.current && !(r.financing && textOf(r).trim() === ""));
  const invalid = d.planRows.filter((r) => included(r) && invalidOf(r));
  const provenanceOf = (r: PlanRow): "ידני" | "מהמלצה" | null => (source[r.id] === "rec" ? "מהמלצה" : source[r.id] === "manual" ? "ידני" : r.provenance);

  function setText(r: PlanRow, v: string): void {
    setEdits({ ...edits, [r.id]: v });
    setSource({ ...source, [r.id]: "manual" });
  }
  function applyRecommendation(r: PlanRow): void {
    if (r.recommended === null) return;
    setEdits({ ...edits, [r.id]: String(r.recommended) });
    setSource({ ...source, [r.id]: "rec" });
  }
  function fillAll(): void {
    const rows = d.planRows.filter((r) => included(r) && r.recommended !== null);
    setEdits({ ...edits, ...Object.fromEntries(rows.map((r): [string, string] => [r.id, String(r.recommended)])) });
    setSource({ ...source, ...Object.fromEntries(rows.map((r): [string, Source] => [r.id, "rec"])) });
  }
  function preview(): void {
    const rows: PlanPreviewRow[] = changed.map((r) => ({ id: r.id, name: r.name, before: r.current, after: parsedOf(r), provenance: source[r.id] === "rec" && parsedOf(r) === r.recommended ? "מהמלצה" : "ידני" }));
    open("planPreview", { mk: d.mk, monthLabel: monthLabel(month), rows, rev: d.budgetRev });
  }
  const reason = invalid.length > 0 ? `יש ערכים לא תקינים (${invalid.length}). יעד הוא מספר שאינו שלילי, ₪0 מותר.` : changed.length === 0 ? "לא שונה אף יעד" : undefined;
  const excluded = insideOf(d, ms, "spent", null);

  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      <Notice tone="info" title="תכנון מההיסטוריה: שום דבר לא נשמר עד האישור">ההמלצות והממוצעים מגיעים מהשרת. אפשר לערוך כל יעד לפני האישור, והאישור עובר תצוגה מקדימה.</Notice>
      <Notice tone="partial" icon="shield" title="בלי ספירה כפולה">החזר קרן של הלוואה הוא החזר חוב ולא הוצאה. הריבית מופיעה פעם אחת, כמימון. התחייבויות ותחזיות לא נוספות מעל הפועל.</Notice>
      <div className="pj-row-gap" role="toolbar" aria-label="פעולות תכנון">
        <Button icon="sparkle" onClick={fillAll}>מילוי ההמלצות בשורות הכלולות</Button>
        <Button variant="ghost" icon="undo" disabled={Object.keys(edits).length === 0 && Object.keys(skip).length === 0} onClick={() => { setEdits({}); setSource({}); setSkip({}); }}>איפוס שינויים</Button>
        <span className="pj-spacer" />
        <Button variant="primary" icon="search" data-testid="plan-preview-btn" disabled={!!reason} reason={reason} onClick={preview}>תצוגה מקדימה ואישור ({changed.length})</Button>
      </div>
      {BUDGET_GROUPS.map((g) => {
        const rows = d.planRows.filter((r) => r.group === g.id);
        if (rows.length === 0) return null;
        return (
          <Card key={g.id} title={`${g.title} (${rows.length})`} className="pj-plan-group">
            <p className="pj-sub">{g.note}</p>
            {g.id === "periodic" && <Notice tone="missing" title="תכנון תקופתי: ממתין להחלטת מוצר ובנקאי">לא מחושב כאן שווה ערך חודשי. מוצג סכום לכל מועד ובחודש המועד, ואפשר לקבוע יעד רק לחודש שנבחר.</Notice>}
            <ul className="pj-plan-list" aria-label={g.title}>
              {rows.map((r) => <PlanItem key={r.id} r={r} text={textOf(r)} invalid={invalidOf(r)} included={included(r)} provenance={provenanceOf(r)} changed={changed.includes(r)} dueNow={r.periodic?.dueMonth === month.m}
                onText={(v) => setText(r, v)} onRec={() => applyRecommendation(r)} onInclude={(v) => setSkip({ ...skip, [r.id]: !v })} />)}
            </ul>
          </Card>
        );
      })}
      <details className="pj-disclosure" data-testid="plan-not-counted">
        <summary><span>מה לא נספר כאן ({excluded.excluded.length + excluded.commitments.length})</span></summary>
        <p className="pj-sub">שורות שהוחרגו מהסכומים כדי לא לספור כסף פעמיים, ותחזיות שאינן נתון בפועל.</p>
        <Lines lines={[...excluded.excluded, ...excluded.commitments]} empty="אין שורות שהוחרגו." />
      </details>
    </div>
  );
}

function PlanItem({ r, text, invalid, included, provenance, changed, dueNow, onText, onRec, onInclude }: {
  r: PlanRow; text: string; invalid: boolean; included: boolean; provenance: "ידני" | "מהמלצה" | null; changed: boolean; dueNow: boolean;
  onText: (v: string) => void; onRec: () => void; onInclude: (v: boolean) => void;
}) {
  const zero = text.trim() !== "" && parseAmount(text, { allowZero: true }) === 0;
  return (
    <li className={`pj-plan-row ${included ? "" : "pj-plan-off"}`} data-testid={`plan-row-${r.id}`} data-group={r.group}>
      <div className="pj-plan-name">
        <strong>{r.name}</strong>
        {r.financing && <Tag>מימון</Tag>}
        {provenance && <Tag tone={provenance === "מהמלצה" ? "primary" : "neutral"}>{provenance}</Tag>}
        {changed && <ChipView def={{ ...CERTAINTY.estimated, label: "ישתנה באישור", icon: "edit" }} size="sm" inert />}
      </div>
      <div className="pj-plan-facts">
        {r.periodic ? (
          <span>בכל מועד: <Money v={r.periodic.amount} /> · בחודש {MONTHS[r.periodic.dueMonth - 1]}{dueNow ? " (החודש הנבחר)" : ""}</span>
        ) : (
          <>
            <span>ממוצע היסטורי: {r.histAvg === null ? <Money v={null} size="dense" /> : <><Money v={r.histAvg} /> <small className="pj-sub">על בסיס {r.histMonths} חודשים</small></>}</span>
            <span>מומלץ: {r.recommended === null ? <small className="pj-sub">אין המלצה</small> : <Money v={r.recommended} />}</span>
          </>
        )}
        {r.financing && <small className="pj-sub">ריבית נספרת פעם אחת, כמימון. הקרן אינה הוצאה.</small>}
      </div>
      <div className="pj-plan-edit">
        <label className="pj-field">
          <span>{r.periodic ? "יעד בחודש הנבחר" : "יעד חודשי"}</span>
          <input type="text" inputMode="decimal" dir="ltr" data-testid={`plan-input-${r.id}`} value={text} disabled={!included} aria-invalid={invalid ? true : undefined} aria-describedby={`pe-${r.id}`} placeholder="אין תקציב" onChange={(e) => onText(e.target.value)} />
        </label>
        <small id={`pe-${r.id}`} className={invalid ? "pj-field-error" : "pj-sub"} role={invalid ? "alert" : undefined}>{invalid ? "ערך לא תקין: מספר שאינו שלילי" : zero ? "יעד אפס מפורש: לא יוצג אחוז" : text.trim() === "" ? "אין תקציב: לא אפס" : " "}</small>
        <div className="pj-row-gap">
          {r.recommended !== null && <Button size="sm" variant="ghost" disabled={!included} onClick={onRec}>יישום ההמלצה</Button>}
          <label className="pj-check"><input type="checkbox" checked={included} onChange={(e) => onInclude(e.target.checked)} /><span>כלול בתוכנית</span></label>
        </div>
      </div>
    </li>
  );
}
