import { prisma } from "../../config/database";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { isChargedType } from "../credit/creditParser.service";
import { creditCardRefOf } from "./bankParser.service";
import { buildCreditCoverage, cardLabelOf, CHARGE_MATCH_DAYS } from "./creditCoverage.service";

/**
 * Read-only report: bank card charges the reconciliation counted as un-itemized spending, set beside the
 * itemized card charges of the same days. It explains a possible double count; it never deducts, reclassifies
 * or writes anything. Coverage is the reconciliation's own (buildCreditCoverage), the window its CHARGE_MATCH_DAYS.
 */

const DAY_MS = 86_400_000;
/** A charge cycle within this share of the bank amount is a partial match, not a coincidence of the same day. */
export const PARTIAL_SHARE = 0.15;
const day = (d: Date) => d.toISOString().slice(0, 10);

export type ChargeMatch = "exact" | "partial" | "ambiguous" | "unmatched";

export interface ChargeCycle {
  cardId: number | null;
  /** The card as the card file printed it (last four digits of each label seen in the cycle). */
  fileCards: string[];
  cardLastFour: string | null;
  chargeDate: string;
  billingFrom: string;
  billingTo: string;
  creditTransactionIds: number[];
  total: number;
}

/** A cycle shown as a candidate, with the bank row it was assigned to (if any). */
export interface CandidateCycle extends ChargeCycle {
  claimedBy: number | null;
  /** Bank amount − cycle total. */
  difference: number;
}

export interface CardChargeRow {
  bankTransactionId: number;
  date: string;
  month: string;
  amount: number;
  /** The card the bank line names; null when it names none. */
  bankCard: { lastFour: string | null; issuer: string | null };
  /** What the reconciliation decides for this line today, in its own words. */
  coverage: { covered: boolean; reason: string };
  match: ChargeMatch;
  /** The cycle assigned to this row (exact/partial only). */
  cycle: ChargeCycle | null;
  /** Bank amount − cycle total; 0 for an exact match; null without an assigned cycle. */
  difference: number | null;
  /** Cycles that fit as well (ambiguous), or that fit but were assigned to another row (unmatched) — never chosen. */
  alternatives: CandidateCycle[];
  /** Another bank row fits the same cycle, so neither is assigned it — left for her review. */
  contested: boolean;
  /** The closest cycle in the window when nothing matches — context only, not a match. */
  nearest: CandidateCycle | null;
  /** The bank names a card whose digits differ from the matched cycle's card. */
  cardIdentityDiffers: boolean;
}

type Cycle = ChargeCycle & { key: string; time: number };

export async function cardChargeReport(userId: number, range: { from?: Date; to?: Date } = {}): Promise<{ rows: CardChargeRow[]; totals: Record<ChargeMatch, { count: number; sum: number }> }> {
  const dateRange = { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lt: range.to } : {}) };
  const [coverage, bankRows, creditRows] = await Promise.all([
    buildCreditCoverage(userId),
    prisma.bankTransaction.findMany({
      where: { userId, resolution: "credit_card_unitemized", ...(range.from || range.to ? { transactionDate: dateRange } : {}) },
      orderBy: [{ transactionDate: "asc" }, { id: "asc" }],
      select: { id: true, transactionDate: true, description: true, amount: true },
    }),
    prisma.creditTransaction.findMany({
      where: { userId, creditImport: { status: "confirmed" }, chargeDate: { not: null } },
      select: { id: true, cardId: true, chargeDate: true, billingDate: true, amount: true, transactionType: true, rawData: true, card: { select: { lastFour: true } } },
    }),
  ]);

  // One cycle = one card's charged rows on one charge date — what the card company debits in one go.
  const cycles = new Map<string, Cycle>();
  for (const r of creditRows) {
    if (!isChargedType(r.transactionType) || !r.chargeDate) continue;
    const key = `${r.cardId ?? "-"}|${day(r.chargeDate)}`;
    let c = cycles.get(key);
    if (!c) {
      c = { key, cardId: r.cardId, fileCards: [], cardLastFour: r.card?.lastFour ?? null, chargeDate: day(r.chargeDate), billingFrom: day(r.billingDate), billingTo: day(r.billingDate), creditTransactionIds: [], total: 0, time: r.chargeDate.getTime() };
      cycles.set(key, c);
    }
    const label = cardLabelOf(r.rawData);
    const four = label ? creditCardRefOf(label).last4 : null;
    if (four && !c.fileCards.includes(four)) c.fileCards.push(four);
    if (day(r.billingDate) < c.billingFrom) c.billingFrom = day(r.billingDate);
    if (day(r.billingDate) > c.billingTo) c.billingTo = day(r.billingDate);
    c.creditTransactionIds.push(r.id);
    c.total = round2(c.total + decimalToNumber(r.amount));
  }
  const all = [...cycles.values()];
  const plain = (c: Cycle): ChargeCycle => ({
    cardId: c.cardId,
    fileCards: [...c.fileCards].sort(),
    cardLastFour: c.cardLastFour,
    chargeDate: c.chargeDate,
    billingFrom: c.billingFrom,
    billingTo: c.billingTo,
    creditTransactionIds: [...c.creditTransactionIds].sort((a, b) => a - b),
    total: c.total,
  });

  const fits = bankRows.map((b) => {
    const amount = decimalToNumber(b.amount);
    const near = all
      .filter((c) => Math.abs(c.time - b.transactionDate.getTime()) <= CHARGE_MATCH_DAYS * DAY_MS)
      .sort((x, y) => Math.abs(x.total - amount) - Math.abs(y.total - amount) || x.time - y.time);
    return {
      b,
      amount,
      near,
      exact: near.filter((c) => Math.abs(c.total - amount) < 0.005),
      close: near.filter((c) => Math.abs(c.total - amount) <= Math.abs(amount) * PARTIAL_SHARE),
    };
  });

  // One cycle is one debit, so it can explain at most one bank row. Exact fits claim first; a partial fit may
  // only take a cycle no exact fit claimed. Rows that compete for the same cycle get none — ambiguous, for review.
  const claimants = new Map<string, number[]>();
  const claim = (key: string, id: number) => claimants.set(key, [...(claimants.get(key) ?? []), id]);
  for (const f of fits) if (f.exact.length === 1) claim(f.exact[0]!.key, f.b.id);
  const takenByExact = new Set(fits.flatMap((f) => f.exact.map((c) => c.key)));
  const partialPick = new Map<number, Cycle>();
  for (const f of fits) {
    if (f.exact.length) continue;
    const free = f.close.filter((c) => !takenByExact.has(c.key));
    if (free.length === 1) { partialPick.set(f.b.id, free[0]!); claim(free[0]!.key, f.b.id); }
  }
  const owner = (key: string) => { const ids = claimants.get(key) ?? []; return ids.length === 1 ? ids[0]! : null; };

  const rows: CardChargeRow[] = fits.map(({ b, amount, near, exact, close }) => {
    const ref = creditCardRefOf(b.description);
    const verdict = coverage.verdictFor({ transactionDate: b.transactionDate, description: b.description });
    const candidate = (c: Cycle): CandidateCycle => ({ ...plain(c), claimedBy: owner(c.key), difference: round2(amount - c.total) });
    let match: ChargeMatch;
    let picked: Cycle | null = null;
    let alternatives: Cycle[] = [];
    let contested = false;
    const pick = exact.length === 1 ? exact[0]! : partialPick.get(b.id) ?? null;
    if (pick && owner(pick.key) === b.id) { match = exact.length === 1 ? "exact" : "partial"; picked = pick; }
    else if (pick) { match = "ambiguous"; contested = true; alternatives = [pick]; }
    else if (exact.length > 1) { match = "ambiguous"; alternatives = exact; }
    else {
      const free = close.filter((c) => !takenByExact.has(c.key));
      if (free.length > 1) { match = "ambiguous"; alternatives = free; }
      else { match = "unmatched"; alternatives = close; }
    }
    const cycle = picked ? plain(picked) : null;
    const closest = match === "unmatched" ? near[0] : undefined;
    return {
      bankTransactionId: b.id,
      date: day(b.transactionDate),
      month: day(b.transactionDate).slice(0, 7),
      amount,
      bankCard: { lastFour: ref.last4, issuer: ref.issuer },
      coverage: { covered: verdict.covered, reason: verdict.reason },
      match,
      cycle,
      difference: cycle ? round2(amount - cycle.total) : null,
      alternatives: alternatives.map(candidate),
      contested,
      nearest: closest ? candidate(closest) : null,
      cardIdentityDiffers: !!(cycle && ref.last4 && !cycle.fileCards.includes(ref.last4) && cycle.cardLastFour !== ref.last4),
    };
  });

  const totals = { exact: { count: 0, sum: 0 }, partial: { count: 0, sum: 0 }, ambiguous: { count: 0, sum: 0 }, unmatched: { count: 0, sum: 0 } };
  for (const r of rows) { totals[r.match].count += 1; totals[r.match].sum = round2(totals[r.match].sum + r.amount); }
  return { rows, totals };
}
