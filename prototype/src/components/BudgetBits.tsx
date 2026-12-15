import { EVIDENCE_LABEL } from "../data/base";
import type { CategoryRow, Evidence } from "../data/types";
import { Icon } from "./Icon";
import { ChipView, STATUS_CHIP, type ChipDef } from "./ui";
import { toneStatusOf } from "./tone";

export function CatIcon({ icon }: { icon: string }) {
  return <span className="pj-cat-icon" aria-hidden="true">{icon}</span>;
}

/** A zero target gets two different chips: spending against it is an overrun, no spending is just a zero budget. */
function chipOf(c: Pick<CategoryRow, "status" | "spentCents">): { def: ChipDef; label: string } {
  if (c.status === "zero") {
    return (c.spentCents ?? 0) > 0
      ? { def: STATUS_CHIP.zero, label: "תקציב אפס: חריגה" }
      : { def: { ...STATUS_CHIP.zero, cls: "missing", icon: "info" }, label: "תקציב אפס, אין הוצאה" };
  }
  return { def: STATUS_CHIP[c.status], label: STATUS_CHIP[c.status].label };
}

export function CategoryStatus({ c, size = "sm", inert = false }: { c: Pick<CategoryRow, "status" | "spentCents">; size?: "sm" | "md"; inert?: boolean }) {
  const v = chipOf(c);
  return <ChipView def={v.def} label={v.label} size={size} inert={inert} tone={toneStatusOf(c)} />;
}

export function evidenceText(evidence: Evidence | null): string {
  if (evidence === null) return "אין ראיה מאומתת";
  return evidence.verified ? `ראיה: ${EVIDENCE_LABEL[evidence.kind]}` : `לא מאומת: ${EVIDENCE_LABEL[evidence.kind]}`;
}

export function EvidenceTag({ id, evidence }: { id: string; evidence: Evidence | null }) {
  const verified = evidence?.verified === true;
  const tip = evidence ? evidence.source : "אין הוראת קבע, חוזה, לוח סילוקין או אישור שלך. חוסר סיווג אינו הוכחה להוצאה משתנה.";
  return (
    <span className={`pj-tag pj-evidence ${verified ? "pj-evidence-ok" : ""}`} data-testid={`evidence-${id}`} data-verified={verified ? "true" : "false"} title={tip}>
      <Icon name={verified ? "shield" : "help-circle"} size={12} />
      {evidenceText(evidence)}
    </span>
  );
}
