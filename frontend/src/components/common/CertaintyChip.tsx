import { CERTAINTY_TEXT, type CertaintyDisplayLevel } from "./certainty";

/**
 * How a figure is known: from the source, by a rule, reported by her, estimated, or not at all.
 * "reported" (UX2) = her own word (server certainty "user_reported") — never shown as verified.
 */
export type CertaintyLevel = CertaintyDisplayLevel | "rule";

const META: Record<CertaintyLevel, { glyph: string; text: string; hint: string }> = {
  verified: { glyph: "✓", text: CERTAINTY_TEXT.verified, hint: "הסכום מגיע ישירות מהמקור — דוח בנק או חברת אשראי" },
  rule: { glyph: "≡", text: "לפי כלל", hint: "נקבע לפי כלל קבוע, לא נמסר כך מהמקור" },
  reported: { glyph: "✎", text: CERTAINTY_TEXT.reported, hint: "הסכום נרשם לפי מה שדיווחת — לא אומת מול דוח" },
  estimated: { glyph: "≈", text: CERTAINTY_TEXT.estimated, hint: "אומדן מחושב — לא סכום שדווח" },
  unknown: { glyph: "?", text: CERTAINTY_TEXT.unknown, hint: "אין מספיק נתונים — לא מוצג 0 כדי לא להטעות" },
};

/** Certainty label: always text + glyph (never color alone), tinted by the --certainty-* tokens. */
export function CertaintyChip({ level, label, hint }: { level: CertaintyLevel; label?: string; hint?: string }) {
  const meta = META[level] ?? META.unknown;
  const shown = META[level] ? level : "unknown";
  return (
    <span className={`certainty-chip certainty-chip-${shown}`} title={hint ?? meta.hint}>
      <span className="certainty-chip-icon" aria-hidden="true">
        {meta.glyph}
      </span>
      {label ?? meta.text}
    </span>
  );
}
