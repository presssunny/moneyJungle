import { useState, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import { Button } from "../components/ui";
import { useDialogs } from "../state/dialogs";

export interface WizardStep { id: string; label: string; content: ReactNode; skippable?: boolean; blockReason?: string }

function readStep(key: string, max: number): number {
  try {
    const n = Number(sessionStorage.getItem(key));
    return Number.isInteger(n) && n >= 0 && n <= max ? n : 0;
  } catch {
    return 0;
  }
}

/** Linear stepper: resumable per session, back never drops input (steps stay mounted), exit asks first. */
export function Wizard({ id, steps, finishLabel, onFinish, onExit, exitText }: { id: string; steps: WizardStep[]; finishLabel: string; onFinish: () => void; onExit: () => void; exitText: string }) {
  const key = `pj_wiz_${id}`;
  const [cur, setCur] = useState<number>(() => readStep(key, steps.length - 1));
  const { open } = useDialogs();
  const go = (n: number): void => {
    setCur(n);
    try { sessionStorage.setItem(key, String(n)); } catch { /* resume is best effort */ }
  };
  const step = steps[cur];
  const last = cur === steps.length - 1;
  return (
    <div className="pj-wizard">
      <ol className="pj-stepper" aria-label="שלבים">
        {steps.map((s, i) => (
          <li key={s.id} className={`pj-step ${i === cur ? "pj-step-cur" : i < cur ? "pj-step-done" : ""}`} aria-current={i === cur ? "step" : undefined}>
            <span className="pj-step-dot">{i < cur ? <Icon name="check" size={14} /> : i + 1}</span>
            <span className="pj-step-label">{s.label}</span>
            <span className="pj-sr">{i < cur ? "הושלם" : i === cur ? "השלב הנוכחי" : "ממתין"}</span>
          </li>
        ))}
      </ol>
      <div className="pj-wizard-body">
        {steps.map((s, i) => <div key={s.id} hidden={i !== cur}>{s.content}</div>)}
      </div>
      <div className="pj-wizard-bar">
        <Button variant="ghost" onClick={() => open("confirm", { title: "יציאה מהאשף", message: exitText, impact: "ההתקדמות נשמרת בדפדפן הזה ואפשר להמשיך אחר כך.", confirmLabel: "יציאה", tone: "primary", onConfirm: onExit })}>יציאה</Button>
        <span className="pj-spacer" />
        {cur > 0 && <Button icon="arrow-right" onClick={() => go(cur - 1)}>הקודם</Button>}
        {step.skippable && !last && <Button variant="ghost" onClick={() => go(cur + 1)}>דילוג</Button>}
        {last
          ? <Button variant="primary" icon="check" onClick={onFinish} disabled={!!step.blockReason} reason={step.blockReason}>{finishLabel}</Button>
          : <Button variant="primary" onClick={() => go(cur + 1)} disabled={!!step.blockReason} reason={step.blockReason}>הבא<Icon name="arrow-left" size={18} /></Button>}
      </div>
    </div>
  );
}
