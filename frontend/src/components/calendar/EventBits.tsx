import type { Commitment } from "../../types/journey.types";
import type { AmountBasis } from "../../types/models";
import { amountBasisNote } from "../../utils/format";
import { CertaintyChip } from "../common/CertaintyChip";
import { Icon } from "../common/Icon";
import { MoneyValue } from "../common/MoneyValue";
import { chipLabel, decisionView, kindMeta, levelOf } from "./calendarModel";

/** An event amount: privacy-aware, and a missing amount says so in words — never ₪0. */
export function EventAmount({ amount, basis }: { amount: number | null; basis?: AmountBasis }) {
  const note = basis ? amountBasisNote(basis) : null;
  return (
    <span className="cal-amount">
      {amount === null || !Number.isFinite(amount) ? (
        <span className="uncert-value uncert-value-unknown money-unknown">
          <span className="uncert-badge uncert-badge-unknown" title="הסכום עוד לא ידוע — לא מוצג 0 כדי לא להטעות">
            סכום לא ידוע
          </span>
        </span>
      ) : (
        <MoneyValue amount={amount} className="cal-amount-value" />
      )}
      {note && <small className="cal-basis"> · {note}</small>}
    </span>
  );
}

/** The certainty chip for an event; nothing when the server did not send one. */
export function EventChip({ event }: { event: Pick<Commitment, "certainty" | "source"> }) {
  const level = levelOf(event);
  if (!level) return null;
  return <CertaintyChip level={level} label={chipLabel(event)} />;
}

export function KindIcon({ kind }: { kind: string }) {
  const meta = kindMeta(kind);
  return (
    <span className={`cal-kind cal-kind-${kind}`} title={meta.label}>
      <Icon name={meta.icon} size={16} />
      <span className="sr-only">{meta.label}</span>
    </span>
  );
}

export function DecisionState({ event }: { event: Pick<Commitment, "decision" | "decisionOrigin" | "kind"> }) {
  const view = decisionView(event);
  return <span className={`cal-decision cal-decision-${view.tone}`}>{view.text}</span>;
}
