import type { AmountBasis } from "../../types/money.types";

/**
 * UX2 — where a commitment's amount comes from and how sure it is, read off the obligations event that produced it.
 * Pure and read-only: this never changes an amount, a total or a decision; it only names what
 * obligations.service already decided when it built the event (see creditObligations and the loan/recurring pushes).
 */
export type EventCertainty = "verified" | "user_reported" | "estimated" | "unknown";
export type EventSource = "statement" | "fixed_terms" | "card_rows" | "loan_schedule" | "loan_estimate" | "recurring" | "subscription" | "reminder" | "history";
export type DecisionOrigin = "user" | "auto" | null;
export interface EventMeta { certainty: EventCertainty; source: EventSource | null }

const CERTAINTIES: readonly EventCertainty[] = ["verified", "user_reported", "estimated", "unknown"];
function certaintyOf(value: unknown): EventCertainty {
  return CERTAINTIES.find((c) => c === value) ?? "unknown";
}

/**
 * The obligations event → {certainty, source}. Card bills are told apart by the basis obligations.service gives each:
 *  - statement:   basis "schedule" (or "estimate" when the statement's own amount is an estimate), certainty from the statement;
 *  - fixed terms: basis "stated", certainty from the terms;
 *  - card rows:   basis "schedule" with certainty "estimated" (a statement with basis "schedule" is never "estimated" —
 *                 an estimated statement gets basis "estimate").
 * Loans: the bank's schedule (basis "schedule") vs. monthlyPayment (basis "stated"/"last_debit", always estimated).
 */
export function eventMeta(event: { kind: string; basis?: AmountBasis | null; certainty?: string | null }): EventMeta {
  const certainty = certaintyOf(event.certainty);
  switch (event.kind) {
    case "credit":
      if (event.basis === "stated") return { certainty, source: "fixed_terms" };
      if (event.basis === "estimate") return { certainty, source: "statement" };
      if (event.basis === "schedule") return { certainty, source: certainty === "estimated" ? "card_rows" : "statement" };
      return { certainty, source: null };
    case "loan":
      return { certainty, source: event.basis === "schedule" ? "loan_schedule" : "loan_estimate" };
    case "recurring":
      return { certainty, source: "recurring" };
    case "subscription":
      return { certainty, source: "subscription" };
    case "reminder":
      return { certainty, source: "reminder" };
    default:
      return { certainty, source: null };
  }
}

/** A card bill summed from her card rows before the projection window (her repayment history), or a saved event no longer projected. */
export function historyMeta(amount: number | null): EventMeta {
  return { certainty: amount === null ? "unknown" : "estimated", source: "history" };
}

/** A card bill inside the window whose amount is still the card rows' own sum (the projection gave no amount for it). */
export const CARD_ROWS_META: EventMeta = { certainty: "estimated", source: "card_rows" };

/**
 * Who made a stored commitment decision, read from its history only:
 *  - POST /journey/commitments/decision appends `after: body`, and body always carries her `fingerprint` → "user";
 *  - autoVerifyCardBills / autoVerifyLoanPayments write exactly one entry, `before: null`, whose `after` holds only
 *    decision/note/bankTransactionId (no fingerprint), with decision "paid" and a linked bank row → "auto";
 *  - anything else (no history, a shape neither writer produces) → null: not guessed.
 */
export function decisionOriginOf(record: { decision: string; bankTransactionId: number | null; history: unknown } | undefined): DecisionOrigin {
  if (!record || !Array.isArray(record.history) || record.history.length === 0) return null;
  const history: unknown[] = record.history;
  const last = history[history.length - 1];
  if (!last || typeof last !== "object") return null;
  const entry = last as { before?: unknown; after?: unknown };
  const after = entry.after;
  if (!after || typeof after !== "object") return null;
  if (typeof (after as { fingerprint?: unknown }).fingerprint === "string") return "user";
  if (history.length === 1 && entry.before === null && record.decision === "paid" && record.bankTransactionId !== null
    && (after as { decision?: unknown }).decision === "paid") return "auto";
  return null;
}
