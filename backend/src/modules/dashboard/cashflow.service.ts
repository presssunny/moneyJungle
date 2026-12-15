import { sumKnown, type KnownSum } from "../../utils/money.utils";
import type { AmountBasis } from "../../types/money.types";
import { businessDate } from "../journey/journey.utils";
import type { Certainty } from "../credit/creditBilling.service";
import { obligations, type Coverage, type Suppressed } from "../finance/obligations.service";

/**
 * Forward-looking cash-flow: projects dated obligations (recurring payments,
 * subscriptions, loan installments, card debits, reminders) across the next N days so the user
 * can see pressure BEFORE it arrives — "on the 15th three charges land together".
 * All computed on the fly from existing data; no new tables. Since M7.5 the projection itself
 * lives in finance/obligations.service — one source for every cash-flow consumer.
 */

export type UpcomingKind = "recurring" | "subscription" | "loan" | "reminder" | "credit";

export interface UpcomingEvent {
  key?: string;
  date: string; // ISO date
  kind: UpcomingKind;
  name: string;
  /** null = unknown, never 0. */
  amount: number | null;
  basis: AmountBasis;
  icon: string;
  /** How sure the amount is (M7.5): verified, user_reported, estimated or unknown. */
  certainty?: Certainty;
}

export interface UpcomingResponse {
  windowDays: number;
  from: string;
  to: string;
  total: KnownSum;
  /** Per calendar month (YYYY-MM) of the events in the window. */
  months: Array<{ monthKey: string; total: KnownSum }>;
  events: UpcomingEvent[];
  heaviestDay: { date: string; total: KnownSum; count: number } | null;
  /** Which sources answered and how many amounts are unknown — a forecast with gaps says so. */
  coverage?: Coverage;
  /** Projections replaced by a better source (statement, verified loan payment…), kept for transparency. */
  suppressed?: Suppressed[];
}

function businessDayStart(): Date {
  return new Date(businessDate());
}

/** The single day most charges land on — the "pressure" moment worth warning about. */
export function heaviestDayOf(events: Array<{ date: string; amount: number | null }>): UpcomingResponse["heaviestDay"] {
  const byDay = new Map<string, Array<number | null>>();
  for (const e of events) {
    const key = e.date.slice(0, 10);
    byDay.set(key, [...(byDay.get(key) ?? []), e.amount]);
  }
  let heaviest: UpcomingResponse["heaviestDay"] = null;
  for (const [date, amounts] of byDay) {
    const total = sumKnown(amounts);
    if (!heaviest || total.knownTotal > heaviest.total.knownTotal) heaviest = { date: `${date}T00:00:00.000Z`, count: amounts.length, total };
  }
  return heaviest;
}

// Journey review includes historical occurrences because a past date alone is
// not payment evidence. Dashboard callers keep the forward-only default.
// `credit: false` leaves card bills out (no caller needs it since M7.5b: the commitments agenda takes them from here too).
export async function buildUpcoming(userId: number, windowDays: number, anchor = businessDayStart(), includeOverdue = false, opts: { credit?: boolean } = {}): Promise<UpcomingResponse> {
  const from = anchor;
  const to = new Date(from);
  to.setUTCDate(to.getUTCDate() + windowDays);
  const { events, coverage, suppressed } = await obligations(userId, { from, to, includeOverdue, ...(opts.credit === false ? { credit: false } : {}) });
  const byMonth = new Map<string, Array<number | null>>();
  for (const e of events) {
    const key = e.date.slice(0, 7);
    byMonth.set(key, [...(byMonth.get(key) ?? []), e.amount]);
  }
  return {
    windowDays,
    from: from.toISOString(),
    to: to.toISOString(),
    total: sumKnown(events.map((e) => e.amount)),
    months: [...byMonth].map(([monthKey, amounts]) => ({ monthKey, total: sumKnown(amounts) })),
    events,
    heaviestDay: heaviestDayOf(events),
    coverage,
    suppressed,
  };
}
