import type { FinancialStatus } from "../../types/journey.types";
import type { CardChargeReport, CardChargeRow, ChargeCycle, WalletNextDebit, WalletResponse, WalletTransaction } from "../../types/models";

/**
 * Display-only helpers for the credit wallet. Nothing here computes a financial figure: every amount shown comes
 * from the server (nextDebits, nextCharge, a card-file cycle total, a bank row). Grouping by charge date only
 * arranges server rows for display; where the server gives no sum for a date we show a row count, never a browser total.
 */
export type WalletCard = WalletResponse["cards"][number];

/** "YYYY-MM-DD…" → "YYYY-MM-DD". */
export const dayKey = (date: string) => date.slice(0, 10);

export interface NextDebitView {
  date: string;
  amount: number | null;
  certainty: WalletNextDebit["certainty"];
  /** "next_charge" = the older per-card nextCharge (raw card rows on the earliest charge date), always an estimate. */
  source: WalletNextDebit["source"] | "next_charge";
}

export const SOURCE_TEXT: Record<NextDebitView["source"], string> = {
  statement: "לפי דף החיוב",
  fixed_terms: "לפי תנאי ההחזר",
  card_rows: "הערכה לפי חיובי הכרטיס",
  next_charge: "הערכה לפי חיובי הכרטיס",
};

/** The next debit for one card (or for rows without a card when cardId is null): the projection first, nextCharge as an estimate. */
export function nextDebitFor(data: WalletResponse, cardId: number | null, fallback: WalletResponse["all"]["nextCharge"]): NextDebitView | null {
  const server = (data.nextDebits ?? []).find((d) => d.cardId === cardId);
  if (server) return { date: dayKey(server.date), amount: server.amount, certainty: server.certainty, source: server.source };
  if (fallback) return { date: dayKey(fallback.date), amount: fallback.amount, certainty: "estimated", source: "next_charge" };
  return null;
}

/** Identity notes for a card, as she recorded it. Warnings only — nothing is blocked, merged or inferred. */
export function identityWarnings(card: WalletCard, cards: WalletCard[]): string[] {
  const notes: string[] = [];
  if (card.lastFour && card.lastFourStatus === "unverified") notes.push("ספרות לא אומתו");
  const shares = card.sharesLastFourWith ?? [];
  if (shares.length) {
    const names = shares.map((id) => cards.find((c) => c.id === id)?.name ?? `כרטיס ${id}`).join(", ");
    notes.push(`אותן 4 ספרות כמו כרטיס ${names} — לא מזהים כרטיס לפי הספרות`);
  }
  return notes;
}

/** The Israel calendar day of a server timestamp (a UTC slice would be yesterday between 00:00 and 02:00/03:00). */
function israelDay(stamp: string): string {
  const t = new Date(stamp);
  return Number.isNaN(t.getTime()) ? dayKey(stamp) : new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

/** Server "today": the financial status date, else the Israel day of the wallet's own server timestamp. Never the browser clock. */
export function serverToday(status: FinancialStatus | null, wallet: WalletResponse): string {
  if (status && typeof status.today === "string" && status.today) return dayKey(status.today);
  return israelDay(wallet.updatedAt);
}

/** The latest date any bank source of hers covers, or null when unknown. */
export function bankDataEnd(status: FinancialStatus | null): string | null {
  const sources = status && Array.isArray(status.sources) ? status.sources : [];
  const ends = sources.filter((s) => s.kind === "bank" && s.observedTo).map((s) => dayKey(s.observedTo as string));
  ends.sort();
  return ends.length ? ends[ends.length - 1] : null;
}

/** The report only when it has the expected shape — a missing endpoint must read as "unknown", not as "no match". */
export function usableReport(report: CardChargeReport | null): CardChargeReport | null {
  return report && Array.isArray(report.rows) ? report : null;
}

const sameCycle = (cycle: ChargeCycle | null | undefined, cardId: number, chargeDate: string) =>
  !!cycle && cycle.cardId === cardId && typeof cycle.chargeDate === "string" && dayKey(cycle.chargeDate) === chargeDate;

export type BankStatus =
  | { kind: "unknown" }
  | { kind: "exact"; row: CardChargeRow }
  | { kind: "partial"; row: CardChargeRow }
  | { kind: "review"; identityDiffers: boolean }
  | { kind: "not_yet"; bankEnd: string }
  | { kind: "not_found"; bankEnd: string | null };

/** How the bank shows one charge cycle of a card (cycle.cardId + chargeDate). Evidence for her — never "paid". */
export function cycleBankStatus(report: CardChargeReport | null, cardId: number, chargeDate: string, bankEnd: string | null): BankStatus {
  if (!report) return { kind: "unknown" };
  const direct = report.rows.filter((r) => sameCycle(r.cycle, cardId, chargeDate));
  const elsewhere = report.rows.filter((r) => !direct.includes(r) && (r.alternatives ?? []).some((a) => sameCycle(a, cardId, chargeDate)));
  if (direct.length === 1 && !elsewhere.length) {
    const row = direct[0];
    if (!row.contested && row.match === "exact") return { kind: "exact", row };
    if (!row.contested && row.match === "partial") return { kind: "partial", row };
  }
  if (direct.length || elsewhere.length) return { kind: "review", identityDiffers: [...direct, ...elsewhere].some((r) => r.cardIdentityDiffers) };
  if (bankEnd && chargeDate > bankEnd) return { kind: "not_yet", bankEnd };
  return { kind: "not_found", bankEnd };
}

/** The one bank row a card transaction's cycle is matched to (exact/partial, uncontested), or null. */
export function bankRowForTransaction(report: CardChargeReport | null, transactionId: number): CardChargeRow | null {
  if (!report) return null;
  const rows = report.rows.filter((r) => !r.contested && (r.match === "exact" || r.match === "partial") && (r.cycle?.creditTransactionIds ?? []).includes(transactionId));
  return rows.length === 1 ? rows[0] : null;
}

export interface CycleView {
  chargeDate: string;
  /** This card's rows with that charge date, among the rows the wallet returned for the selected month. */
  rows: WalletTransaction[];
  /** The server's figure for the date, when it has one. */
  serverAmount: { amount: number | null; certainty: NextDebitView["certainty"]; text: string } | null;
  /** The card file's cycle total from the charge report (server), when the report has that cycle. */
  fileTotal: number | null;
}

/** Charge cycles of one card: dates from its rows, the report's cycles and the next debit — each with the server's own figures. */
export function cyclesForCard(card: WalletCard, report: CardChargeReport | null, next: NextDebitView | null): CycleView[] {
  const byDate = new Map<string, CycleView>();
  const at = (date: string) => {
    let view = byDate.get(date);
    if (!view) { view = { chargeDate: date, rows: [], serverAmount: null, fileTotal: null }; byDate.set(date, view); }
    return view;
  };
  for (const row of card.transactions) if (row.chargeDate) at(dayKey(row.chargeDate)).rows.push(row);
  for (const r of report?.rows ?? []) {
    if (r.cycle && r.cycle.cardId === card.id && typeof r.cycle.chargeDate === "string") {
      const view = at(dayKey(r.cycle.chargeDate));
      if (view.fileTotal === null) view.fileTotal = r.cycle.total;
    }
  }
  if (next) {
    at(next.date).serverAmount = { amount: next.amount, certainty: next.certainty, text: SOURCE_TEXT[next.source] };
  }
  if (card.nextCharge) {
    const view = at(dayKey(card.nextCharge.date));
    if (!view.serverAmount) view.serverAmount = { amount: card.nextCharge.amount, certainty: "estimated", text: "הערכה לפי חיובי הכרטיס" };
  }
  return [...byDate.values()].sort((a, b) => a.chargeDate.localeCompare(b.chargeDate));
}

/** "תשלום k מתוך n" needs k, which the wallet rows do not carry — so only n is said, and k is named as unknown. */
export function installmentText(row: Pick<WalletTransaction, "paymentCount">): string | null {
  return row.paymentCount > 1 ? `עסקה ב־${row.paymentCount} תשלומים · מספר התשלום הנוכחי לא ידוע` : null;
}
