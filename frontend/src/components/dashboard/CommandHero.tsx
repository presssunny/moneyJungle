import type { ReactNode } from "react";
import type { AsyncResource } from "../../hooks/useAsync";
import type { HomeStatus } from "../../types/journey.types";
import { formatDate, formatMonthKey } from "../../utils/format";

export function CommandHero({ monthKey, state, children }: { monthKey: string; state: AsyncResource<HomeStatus>; children: ReactNode }) {
  return <header className="bento bento-hero-row">
    <div className="bento-tile bento-hero bento-span-12 cc-hero">
      <div className="cc-hero-head">
        <div>
          <h1 className="cc-hero-month">{formatMonthKey(monthKey)}</h1>
          {state.data && <p className="cc-hero-today">היום <time dateTime={state.data.today}>{formatDate(state.data.today)}</time></p>}
        </div>
        <div className="page-toolbar cc-hero-actions">{children}</div>
      </div>
    </div>
  </header>;
}
