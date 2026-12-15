import type { KnownSum } from "../../types/models";
import { formatCurrency } from "../../utils/format";

/**
 * formatKnownSum split in two spans, so the known part can be large and "· עוד N בלי סכום" small.
 * The textContent is identical to formatKnownSum (tests that match the string still match). Never ₪0 for "unknown".
 */
export function KnownSumText({ sum }: { sum: KnownSum }) {
  const { knownTotal, unknownCount } = sum;
  if (!unknownCount) return <span className="ks-main">{formatCurrency(knownTotal)}</span>;
  const missing = `${unknownCount} בלי סכום`;
  return knownTotal > 0
    ? <><span className="ks-main">לפחות {formatCurrency(knownTotal)}</span><span className="ks-more"> · עוד {missing}</span></>
    : <><span className="ks-main">סכום לא ידוע</span><span className="ks-more"> · {missing}</span></>;
}
