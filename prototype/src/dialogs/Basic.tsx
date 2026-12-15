import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MORE_SHEET, PALETTE } from "../app/registry";
import { Icon } from "../components/Icon";
import { Overlay } from "../components/Overlay";
import { Button } from "../components/ui";
import { formatMoney } from "../lib/format";
import { useApp } from "../state/AppState";
import { useAct } from "../state/actions";
import { useDialogs, type ConfirmSpec } from "../state/dialogs";
import type { Result } from "../state/mockServer";

export function ConfirmDialog({ spec }: { spec: ConfirmSpec }) {
  const { close } = useDialogs();
  const act = useAct();
  const danger = spec.tone !== "primary";
  return (
    <Overlay title={spec.title} onClose={close} footer={
      <>
        <Button data-autofocus onClick={close}>ביטול</Button>
        <Button variant={danger ? "danger" : "primary"} onClick={() => {
          close();
          if (spec.run) act(spec.run(), spec.done ?? "הפעולה בוצעה.");
          spec.onConfirm?.();
        }}>{spec.confirmLabel}</Button>
      </>
    }>
      <p>{spec.message}</p>
      {spec.impact && <p className="pj-impact"><Icon name="info" size={16} />{spec.impact}</p>}
    </Overlay>
  );
}

/** Opt-in live read-back of a number field. The 10x warning is a soft question: it never blocks saving. */
export interface FieldPreview {
  parse: (raw: string) => number | null;
  baseline?: { value: number; phrase: string };
}

export interface FieldDef {
  id: string;
  label: string;
  kind?: "text" | "number" | "select" | "textarea";
  options?: { value: string; label: string }[];
  initial?: string;
  required?: boolean;
  hint?: string;
  placeholder?: string;
  preview?: FieldPreview;
}

type Values = Record<string, string>;

function PreviewLine({ id, raw, preview }: { id: string; raw: string; preview: FieldPreview }) {
  const n = raw.trim() === "" ? null : preview.parse(raw);
  const base = preview.baseline;
  const ratio = n !== null && base !== undefined && base.value > 0 ? n / base.value : null;
  return (
    <>
      <small className="pj-preview-line" aria-live="polite" data-testid={`preview-${id}`}>{n === null ? "" : `נקלט: ${formatMoney(n, { exact: !Number.isInteger(n), sign: "auto" })}`}</small>
      {ratio !== null && ratio >= 10 && base !== undefined && (
        <small className="pj-soft-warn" role="status" data-testid={`preview-warn-${id}`}>{`הסכום גדול פי ${Math.floor(ratio).toLocaleString("en-US")} ${base.phrase}. לוודא?`}</small>
      )}
    </>
  );
}

/** Form modal: validation blocks saving and names the field, cancel changes nothing, the success toast needs a real state change. */
export function FormDialog({ title, fields, saveLabel = "שמירה", done, variant = "modal", intro, children, validate, submit, onSaved }: {
  title: string; fields: FieldDef[]; saveLabel?: string; done: string; variant?: "modal" | "drawer"; intro?: ReactNode; children?: ReactNode | ((values: Values) => ReactNode);
  validate?: (values: Values) => Values; submit: (values: Values) => Result; onSaved?: (values: Values) => void;
}) {
  const { close, toast } = useDialogs();
  const { dirtyRef } = useApp();
  const [values, setValues] = useState<Values>(() => Object.fromEntries(fields.map((f) => [f.id, f.initial ?? ""])));
  const [errors, setErrors] = useState<Values>({});
  const [formError, setFormError] = useState("");
  const formRef = useRef<HTMLDivElement>(null);
  const dirty = fields.some((f) => (values[f.id] ?? "") !== (f.initial ?? ""));
  useEffect(() => { dirtyRef.current = dirty; return () => { dirtyRef.current = false; }; }, [dirty, dirtyRef]);
  const set = (id: string, v: string): void => { setValues({ ...values, [id]: v }); if (errors[id]) setErrors({ ...errors, [id]: "" }); setFormError(""); };

  function save(): void {
    const found: Values = {};
    fields.forEach((f) => { if (f.required && !(values[f.id] ?? "").trim()) found[f.id] = "שדה חובה"; });
    Object.entries(validate?.(values) ?? {}).forEach(([k, v]) => { if (v && !found[k]) found[k] = v; });
    setErrors(found);
    const firstBad = fields.find((f) => found[f.id]);
    if (firstBad) {
      setFormError(`לא נשמר: ${found[firstBad.id]} (${firstBad.label})`);
      formRef.current?.querySelector<HTMLElement>(`[data-field="${firstBad.id}"]`)?.focus();
      return;
    }
    const r = submit(values);
    if (!r.ok) { setFormError(r.reason); return; }
    close();
    onSaved?.(values);
    toast(done, { undo: () => { r.undo(); toast("השינוי בוטל.", { tone: "info" }); } });
  }

  return (
    <Overlay title={title} variant={variant} dirty={dirty} onClose={close} footer={
      <>
        <Button onClick={close}>ביטול</Button>
        <Button variant="primary" icon="check" onClick={save}>{saveLabel}</Button>
      </>
    }>
      {intro}
      <div className="pj-form" ref={formRef}>
        {fields.map((f, i) => {
          const err = errors[f.id];
          const common = { "data-field": f.id, "aria-invalid": err ? true : undefined, "aria-describedby": err ? `err-${f.id}` : undefined, "data-autofocus": i === 0 ? "" : undefined } as const;
          return (
            <label key={f.id} className={`pj-field ${err ? "pj-field-bad" : ""}`}>
              <span>{f.label}{f.required && <em aria-hidden="true"> *</em>}</span>
              {f.kind === "select" ? (
                <select value={values[f.id]} onChange={(e) => set(f.id, e.target.value)} {...common}>
                  <option value="">בחירה...</option>
                  {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : f.kind === "textarea" ? (
                <textarea rows={3} value={values[f.id]} placeholder={f.placeholder} onChange={(e) => set(f.id, e.target.value)} {...common} />
              ) : (
                <input type="text" inputMode={f.kind === "number" ? "decimal" : undefined} dir={f.kind === "number" ? "ltr" : undefined} value={values[f.id]} placeholder={f.placeholder} onChange={(e) => set(f.id, e.target.value)} {...common} />
              )}
              {f.preview && <PreviewLine id={f.id} raw={values[f.id] ?? ""} preview={f.preview} />}
              {err && <small id={`err-${f.id}`} className="pj-field-error"><Icon name="alert" size={14} /> {err}</small>}
              {f.hint && <small>{f.hint}</small>}
            </label>
          );
        })}
      </div>
      {typeof children === "function" ? children(values) : children}
      {formError && <p className="pj-form-error" role="alert"><Icon name="alert" size={16} /> {formError}</p>}
    </Overlay>
  );
}

export function MoreSheet() {
  const { close } = useDialogs();
  return (
    <Overlay title="עוד" variant="sheet" onClose={close}>
      <ul className="pj-more-list">
        {MORE_SHEET.map((item) => (
          <li key={item.label}><Link to={item.path} onClick={close}><Icon name={item.icon} size={22} /><span>{item.label}</span></Link></li>
        ))}
      </ul>
    </Overlay>
  );
}

export function Palette() {
  const { close } = useDialogs();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const items = useMemo(() => PALETTE.filter((p) => p.label.includes(q.trim())), [q]);
  function go(i: number): void {
    const item = items[i];
    if (!item) return;
    close();
    navigate(item.path);
  }
  return (
    <Overlay title="חיפוש וקפיצה למסך" onClose={close}>
      <input className="pj-input" type="search" placeholder="לאן לקפוץ?" aria-label="חיפוש מסך" value={q} data-autofocus=""
        role="combobox" aria-expanded="true" aria-controls="pj-palette-list" aria-activedescendant={items[idx] ? `pal-${idx}` : undefined}
        onChange={(e) => { setQ(e.target.value); setIdx(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setIdx(Math.min(idx + 1, items.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setIdx(Math.max(idx - 1, 0)); }
          else if (e.key === "Enter") { e.preventDefault(); go(idx); }
        }} />
      <p className="pj-sub">{items.length} מתוך {PALETTE.length} יעדים</p>
      <ul id="pj-palette-list" role="listbox" className="pj-palette-list">
        {items.map((p, i) => (
          <li key={p.path} id={`pal-${i}`} role="option" aria-selected={i === idx}>
            <button type="button" className={`pj-palette-item ${i === idx ? "pj-palette-active" : ""}`} tabIndex={-1} onMouseEnter={() => setIdx(i)} onClick={() => go(i)}>
              <Icon name={p.icon} size={19} /><span>{p.label}</span><small>{p.path}</small>
            </button>
          </li>
        ))}
        {items.length === 0 && <li className="pj-sub">לא נמצא מסך בשם הזה.</li>}
      </ul>
    </Overlay>
  );
}
