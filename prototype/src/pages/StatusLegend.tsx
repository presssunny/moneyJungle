import { CertaintyChip } from "../components/ui";

/** Reference footer legend, mapped to the product states in 03 §2. Always icon + text. */
export function StatusLegend() {
  return (
    <section className="pj-legendbar" aria-label="מקרא סימוני אמינות הנתונים">
      <strong>סימוני אמינות הנתונים</strong>
      <ul>
        <li><CertaintyChip kind="verified" size="sm" /><span>מאומת: כל המקורות אושרו</span></li>
        <li><CertaintyChip kind="partial" size="sm" /><span>חלקי: חסר מקור</span></li>
        <li><CertaintyChip kind="unknown" size="sm" /><span>אין נתונים</span></li>
        <li><CertaintyChip kind="alert" size="sm" label="חריגה / באיחור" /><span>דורש טיפול</span></li>
        <li><CertaintyChip kind="projected" size="sm" /><span>תחזית, לא בפועל</span></li>
      </ul>
    </section>
  );
}
