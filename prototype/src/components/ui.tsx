import { useId, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { formatMoney, MASKED } from "../lib/format";
import { useApp } from "../state/AppState";
import type { BudgetStatus, Certainty, Direction, ToneStatus } from "../types";
import { Icon } from "./Icon";

type Variant = "primary" | "outline" | "ghost" | "danger";

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  variant?: Variant;
  size?: "md" | "sm";
  icon?: string;
  /** When disabled, the reason stays visible next to the button (never a silent disabled state). */
  reason?: string;
  className?: string;
}

export function Button({ variant = "outline", size = "md", icon, reason, className = "", children, disabled, type = "button", ...rest }: ButtonProps) {
  const rid = useId();
  const btn = (
    <button type={type} className={`pj-btn pj-btn-${variant} pj-btn-${size} ${className}`.trim()} disabled={disabled} aria-describedby={disabled && reason ? rid : undefined} {...rest}>
      {icon && <Icon name={icon} size={18} />}
      {children}
    </button>
  );
  if (!reason) return btn;
  return (
    <span className="pj-btn-wrap">
      {btn}
      {disabled && <small id={rid} className="pj-reason">{reason}</small>}
    </span>
  );
}

export function IconButton({ icon, label, onClick, disabled, tone, size = 20 }: { icon: string; label: string; onClick?: () => void; disabled?: boolean; tone?: "danger"; size?: number }) {
  return (
    <button type="button" className={`pj-iconbtn ${tone === "danger" ? "pj-iconbtn-danger" : ""}`} aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <Icon name={icon} size={size} />
    </button>
  );
}

export function Card({ title, actions, children, tone = "plain", className = "", id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; tone?: "plain" | "hero" | "warning"; className?: string; id?: string }) {
  return (
    <section id={id} className={`pj-card pj-card-${tone} ${className}`.trim()}>
      {(title || actions) && (
        <header className="pj-card-head">
          {title && <h2 className="pj-card-title">{title}</h2>}
          {actions && <div className="pj-card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export interface ChipDef { label: string; icon: string; cls: string; hint: string }
export const CERTAINTY: Record<Certainty, ChipDef> = {
  verified: { label: "מאומת", icon: "check-circle", cls: "verified", hint: "כל המקורות לחודש הזה הועלו ואושרו." },
  partial: { label: "חלקי", icon: "circle-half", cls: "partial", hint: "חלק מהמקורות חסרים. הסכום מכסה רק את מה שהתקבל." },
  to_date: { label: "עד כה", icon: "clock", cls: "to-date", hint: "החודש עוד לא נסגר, או שהמקורות לא מלאים. לפי הנתונים שהתקבלו." },
  unknown: { label: "לא ידוע", icon: "help-circle", cls: "missing", hint: "אין עדיין נתון. לא מוצג אפס כדי לא להטעות." },
  estimated: { label: "הערכה", icon: "tilde", cls: "estimated", hint: "הערכה לפי דפי חשבון קודמים, לא סכום סופי." },
  projected: { label: "תחזית", icon: "trend-up", cls: "projected", hint: "תחזית קדימה. לא נסכמת יחד עם נתונים בפועל." },
  alert: { label: "חריגה", icon: "alert", cls: "alert", hint: "דורש תשומת לב." },
};

export const STATUS_CHIP: Record<BudgetStatus, ChipDef> = {
  within: { label: "בתוך התקציב", icon: "check-circle", cls: "verified", hint: "ההוצאה בתוך היעד שהוגדר." },
  near: { label: "קרוב למגבלה", icon: "alert", cls: "partial", hint: "ההוצאה הגיעה ל־90% מהיעד או יותר, ועדיין לא הגיעה אליו. הבדיקה לפי סכום מדויק באגורות." },
  full: { label: "מנוצל במלואו", icon: "target", cls: "partial", hint: "ההוצאה שווה ליעד עד האגורה. אין חריגה, וגם אין מקום להוצאה נוספת." },
  overrun: { label: "חריגה", icon: "alert", cls: "alert", hint: "ההוצאה גבוהה מהיעד. החריגה לא מקוזזת מקטגוריות אחרות." },
  unknown: { label: "לא ידוע", icon: "help-circle", cls: "missing", hint: "אין עדיין נתון הוצאה לקטגוריה." },
  no_budget: { label: "אין תקציב", icon: "info", cls: "missing", hint: "לא הוגדר יעד לקטגוריה. זה לא אפס ולא חריגה." },
  zero: { label: "תקציב אפס", icon: "alert", cls: "alert", hint: "יעד אפס מפורש. כל הוצאה בקטגוריה היא חריגה, ואין אחוז." },
  partial: { label: "חלקי: עד כה", icon: "circle-half", cls: "partial", hint: "חלק מהדוחות עוד לא אושרו, ולכן אי אפשר לאשר שהקטגוריה בתוך היעד." },
};

export function ChipView({ def, label, size = "md", dashed = false, inert = false, tone }: { def: ChipDef; label?: string; size?: "sm" | "md"; dashed?: boolean; inert?: boolean; tone?: ToneStatus }) {
  const [open, setOpen] = useState(false);
  // Inside a link or button the chip must not be a nested control; the text still carries the meaning.
  if (inert) {
    return (
      <span className={`pj-chip pj-chip-${def.cls} pj-chip-${size} ${dashed ? "pj-chip-dashed" : ""}`} data-tone={tone}>
        <Icon name={def.icon} size={size === "sm" ? 13 : 15} />
        <span>{label ?? def.label}</span>
      </span>
    );
  }
  return (
    <span className="pj-chipwrap">
      <button type="button" className={`pj-chip pj-chip-${def.cls} pj-chip-${size} ${dashed ? "pj-chip-dashed" : ""}`} data-tone={tone} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={def.icon} size={size === "sm" ? 13 : 15} />
        <span>{label ?? def.label}</span>
      </button>
      {open && <span className="pj-chip-pop" role="status">{def.hint}</span>}
    </span>
  );
}

export function CertaintyChip({ kind, label, size, inert }: { kind: Certainty; label?: string; size?: "sm" | "md"; inert?: boolean }) {
  return <ChipView def={CERTAINTY[kind]} label={label} size={size} inert={inert} dashed={kind === "to_date" || kind === "projected"} />;
}
export function StatusChip({ status, size, inert }: { status: BudgetStatus; size?: "sm" | "md"; inert?: boolean }) {
  return <ChipView def={STATUS_CHIP[status]} size={size} inert={inert} />;
}

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "primary" | "source" }) {
  return <span className={`pj-tag pj-tag-${tone}`}>{children}</span>;
}

export function Unknown({ compact = false }: { compact?: boolean }) {
  return (
    <span className="pj-unknown">
      <Icon name="help-circle" size={compact ? 13 : 15} />
      <span>לא ידוע</span>
    </span>
  );
}

interface MoneyProps {
  v: number | null | undefined;
  size?: "hero" | "kpi" | "body" | "dense";
  dir?: Direction;
  exact?: boolean;
  signed?: boolean;
  marker?: "estimated" | "projected";
  unmasked?: boolean;
  tone?: "auto";
}

/** One amount: null is "לא ידוע" (never ₪0); masked glyphs follow the product's privacy mode. */
export function Money({ v, size = "body", dir, exact, signed, marker, unmasked, tone }: MoneyProps) {
  const { hidden } = useApp();
  if (v === null || v === undefined || !Number.isFinite(v)) return <Unknown compact={size === "dense"} />;
  const sign = dir === "income" ? "plus" : dir === "expense" ? "minus" : signed ? "auto" : "none";
  const amount = dir ? Math.abs(v) : v;
  const arrow = dir === "income" ? "arrow-down-left" : dir === "expense" ? "arrow-up-right" : dir === "transfer" ? "arrows-horizontal" : null;
  const cls = ["pj-money", `pj-money-${size}`, dir ? `pj-dir-${dir}` : "", tone === "auto" && v !== 0 ? (v > 0 ? "pj-pos" : "pj-neg") : "", marker ? `pj-mk-${marker}` : ""].filter(Boolean).join(" ");
  const masked = hidden && !unmasked;
  return (
    <span className={cls}>
      {arrow && <Icon name={arrow} size={size === "dense" ? 14 : 16} />}
      {masked ? <bdi className="pj-num pj-masked" role="img" aria-label="סכום מוסתר">{MASKED}</bdi> : <bdi className="pj-num">{formatMoney(amount, { exact, sign })}</bdi>}
      {marker && <small className="pj-mk-label">{marker === "projected" ? "תחזית" : "הערכה"}</small>}
      {dir && <span className="pj-sr">{dir === "income" ? "הכנסה" : dir === "expense" ? "הוצאה" : "העברה"}</span>}
    </span>
  );
}

export function Num({ children }: { children: ReactNode }) {
  return <bdi className="pj-num">{children}</bdi>;
}

export function ProgressBar({ pct, tone = "primary", label, toneId }: { pct: number | null; tone?: "primary" | "alert" | "verified"; label: string; toneId?: ToneStatus }) {
  if (pct === null) return <span className="pj-progress pj-progress-none" role="img" aria-label={`${label}: לא ידוע`} />;
  const width = Math.max(0, Math.min(100, pct));
  return (
    <span className="pj-progress" data-tone={toneId} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width)}>
      <span className={`pj-progress-fill pj-fill-${tone}`} style={{ width: `${width}%` }} />
    </span>
  );
}

export function KpiTile({ label, value, sub, chip, to, onClick, state, delta }: { label: string; value: ReactNode; sub?: ReactNode; chip?: Certainty; to?: string; onClick?: () => void; state?: unknown; delta?: ReactNode }) {
  const body = (
    <>
      <span className="pj-kpi-label">{label}{chip && <CertaintyChip kind={chip} size="sm" inert={!!(to || onClick)} />}</span>
      <span className="pj-kpi-value">{value}</span>
      {delta && <span className="pj-kpi-sub">{delta}</span>}
      {sub && <span className="pj-kpi-sub">{sub}</span>}
    </>
  );
  if (to) return <Link className="pj-kpi pj-kpi-link" to={to} state={state}>{body}<Icon name="chevron-left" size={16} /></Link>;
  if (onClick) return <button type="button" className="pj-kpi pj-kpi-link" onClick={onClick}>{body}<Icon name="chevron-left" size={16} /></button>;
  return <div className="pj-kpi">{body}</div>;
}

export function KpiRow({ children, cols = 4 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  return <div className={`pj-kpirow pj-cols-${cols}`}>{children}</div>;
}

