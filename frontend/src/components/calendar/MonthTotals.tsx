import type { ReactNode } from "react";
import type { CommitmentsMonth } from "../../types/journey.types";
import type { KnownSum } from "../../types/models";
import { CertaintyChip } from "../common/CertaintyChip";
import { DataGapNotice } from "../common/DataGapNotice";
import { MoneyValue } from "../common/MoneyValue";
import { certaintyLevel } from "../common/certainty";

function SplitTile({ title, sum, chip, hint }: { title: string; sum: KnownSum; chip: ReactNode; hint: string }) {
  // Same convention as formatKnownSum: nothing known + something missing = "לא ידוע", never ₪0.
  const shown = sum.unknownCount > 0 && sum.knownTotal === 0 ? null : sum.knownTotal;
  return (
    <div className="bento-tile cal-split-tile">
      <div className="cal-split-head">
        <span className="cal-split-title">{title}</span>
        {chip}
      </div>
      <span className="cal-split-value">
        {sum.unknownCount > 0 && shown !== null && <span className="cal-split-atleast">לפחות </span>}
        <MoneyValue amount={shown} size="lg" />
      </span>
      {sum.unknownCount > 0 && <span className="cal-split-missing">ועוד {sum.unknownCount} בלי סכום</span>}
      <span className="cal-split-hint">{hint}</span>
    </div>
  );
}

/**
 * The month's expected outflow split by how sure it is — exactly the server's
 * `totals`. When the server did not send the split, it says so; nothing is summed here.
 */
export function MonthTotals({ month }: { month: CommitmentsMonth }) {
  const totals = month.totals;
  if (!totals) {
    return (
      <DataGapNotice title="חלוקה לפי ודאות עוד לא זמינה">
        <p>מוצג רק הסכום הצפוי הכולל של החודש, כפי שהתקבל מהשרת.</p>
      </DataGapNotice>
    );
  }
  return (
    <div className="bento cal-split" role="group" aria-label="הסכום הצפוי לפי מידת הוודאות">
      <SplitTile
        title="ידוע ממקור"
        sum={totals.verified}
        chip={<CertaintyChip level={certaintyLevel("verified")} />}
        hint="מדוח בנק או חברת אשראי"
      />
      <SplitTile
        title="דיווח שלך"
        sum={totals.userReported}
        chip={<CertaintyChip level={certaintyLevel("user_reported")} />}
        hint="סכום שהזנת בעצמך"
      />
      <SplitTile
        title="הערכה"
        sum={totals.estimated}
        chip={<CertaintyChip level={certaintyLevel("estimated")} />}
        hint="לפי חיובים קודמים או אומדן — לא סכום שדווח"
      />
      <div className="bento-tile cal-split-tile cal-split-unknown">
        <div className="cal-split-head">
          <span className="cal-split-title">בלי סכום</span>
          <CertaintyChip level={certaintyLevel("unknown")} />
        </div>
        <span className="cal-split-count">{totals.unknownCount}</span>
        <span className="cal-split-hint">אירועים שהסכום שלהם לא ידוע — לא נספרו כ־0</span>
      </div>
    </div>
  );
}
