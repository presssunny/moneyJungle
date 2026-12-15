import { useEffect, useState } from "react";
import type { Commitment } from "../../types/journey.types";
import { apiErrorMessage } from "../../services/api";
import { decideCommitment } from "../../services/journey.service";
import { formatDate } from "../../utils/format";
import { Button } from "../common/Button";
import { Input } from "../common/Input";
import { Modal } from "../common/Modal";
import { Select } from "../common/Select";

interface CommitmentDecisionDialogProps {
  /** The event being checked; null = closed. */
  commitment: Commitment | null;
  /** Events a "duplicate" may point at (only unpaid ones are offered). */
  candidates: readonly Commitment[];
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Her check of one commitment (paid / unpaid / inside another charge). Shared by the
 * agenda tab and the calendar so both save the same decision the same way.
 */
export function CommitmentDecisionDialog({ commitment, candidates, onClose, onSaved }: CommitmentDecisionDialogProps) {
  const [decision, setDecision] = useState("unpaid");
  const [note, setNote] = useState("");
  const [related, setRelated] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!commitment) return;
    setDecision(commitment.decision ?? "unpaid");
    setNote(commitment.note ?? "");
    setRelated("");
    setError("");
  }, [commitment]);

  async function save() {
    if (!commitment) return;
    setBusy(true);
    setError("");
    try {
      await decideCommitment({
        key: commitment.key,
        fingerprint: commitment.fingerprint,
        decision,
        note,
        ...(decision === "duplicate" ? { relatedEventKey: related } : {}),
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={commitment?.name ?? "בדיקת התחייבות"} open={!!commitment} onClose={() => !busy && onClose()}>
      <p>סימון כשולם מציין שהסכום כבר משתקף ביתרת הבנק. הוא לא יוצר תשלום ולא משנה את היתרה.</p>
      {commitment?.decisionOrigin === "auto" && (
        <p className="text-muted">המצב הנוכחי נקבע אוטומטית לפי התאמת תאריך בלבד, ולא לפי השוואת סכום. אפשר לשנות אותו כאן.</p>
      )}
      <Select
        label="מצב"
        value={decision}
        options={[
          { value: "unpaid", label: "טרם שולם — יש לשריין את הסכום" },
          { value: "paid", label: "כבר שולם ונכלל ביתרת הבנק" },
          { value: "duplicate", label: "כלול בחיוב אחר" },
        ]}
        onChange={(e) => setDecision(e.target.value)}
      />
      {decision === "duplicate" && (
        <Select
          label="החיוב שכולל סכום זה"
          value={related}
          placeholder="בחירת חיוב"
          options={candidates
            .filter((e) => e.key !== commitment?.key && e.decision === "unpaid")
            .map((e) => ({ value: e.key, label: `${e.name} · ${formatDate(e.date)}` }))}
          onChange={(e) => setRelated(e.target.value)}
        />
      )}
      <Input label="הסבר / מקור הבדיקה" value={note} onChange={(e) => setNote(e.target.value)} maxLength={255} />
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy || note.trim().length < 3 || (decision === "duplicate" && !related)} onClick={() => void save()}>
        שמירת הבדיקה
      </Button>
    </Modal>
  );
}
