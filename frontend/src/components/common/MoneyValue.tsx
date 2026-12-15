import { usePrivacy } from "../../context/privacyState";
import { UNKNOWN_PLACEHOLDER } from "../../utils/certainty";
import { formatCurrencyExact } from "../../utils/format";

interface MoneyValueProps {
  /** null = the amount is not known: shown as "לא ידוע", never as 0. */
  amount: number | null;
  /** Prefix + / − to a non-zero amount. */
  signed?: boolean;
  /** Keep the agorot (₪1,234.50). */
  exact?: boolean;
  size?: "inherit" | "sm" | "md" | "lg" | "xl";
  /** "auto" colors by sign (positive = success, negative = danger); "neutral" (default) never does. */
  tone?: "auto" | "neutral";
  className?: string;
}

/**
 * One amount, bidi-isolated with tabular digits. Privacy-aware: while amounts are
 * hidden it renders "••••" only — the real figure is not in the DOM or any attribute.
 */
export function MoneyValue({ amount, signed = false, exact = false, size = "inherit", tone = "neutral", className = "" }: MoneyValueProps) {
  const { hidden } = usePrivacy();
  const base = ["money", size !== "inherit" ? `money-${size}` : "", className].filter(Boolean).join(" ");

  if (amount === null || !Number.isFinite(amount)) {
    return (
      <span className={`uncert-value uncert-value-unknown money-unknown ${className}`.trim()}>
        <span className="mono" aria-hidden="true">
          {UNKNOWN_PLACEHOLDER}
        </span>
        <span className="uncert-badge uncert-badge-unknown" title="הנתון עוד לא ידוע — לא מוצג 0 כדי לא להטעות">
          לא ידוע
        </span>
      </span>
    );
  }

  if (hidden) {
    return (
      <bdi className={`${base} money-masked`} role="img" aria-label="סכום מוסתר">
        ••••
      </bdi>
    );
  }

  const toneClass = tone === "auto" && amount !== 0 ? (amount > 0 ? "money-positive" : "money-negative") : "";
  return <bdi className={toneClass ? `${base} ${toneClass}` : base}>{formatCurrencyExact(amount, { sign: signed, exact })}</bdi>;
}
