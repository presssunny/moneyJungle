import { prisma } from "../../config/database";
import { decimalOrNull, decimalToNumber, round2 } from "../../utils/money.utils";
import type { AmountBasis } from "../../types/money.types";
import type { UpcomingEvent } from "../dashboard/cashflow.service";
import { cashFlowCredit } from "../dashboard/dashboard.repository";
import { firstPaymentDate } from "../loans/loanDates";
import { normalizePayee } from "../bank/statementCommitments.detector";
import { creditBilling, type Certainty } from "../credit/creditBilling.service";

/**
 * M7.5 — the one projection of money that will leave the bank. Every cash-flow consumer (dashboard attention,
 * reports forecast, commitments, alerts) reads it through buildUpcoming. Rules:
 *  - a card statement replaces only the card rows the card company charges on its own due date (M7.5b: exact charge
 *    date, never a purchase date or a nearby day), net of the bank repayments already tied to it; installments in other
 *    cycles stay; fixed-repayment terms do the same on their billing day in months with no statement; with neither,
 *    the card company's own charge rows are the (estimated) debit and coverage names the gap;
 *  - a loan installment verified by M7.4 matches is not forecast again; a partly matched one only for the remainder;
 *  - a recurring debit is dropped as a card or loan bill only when ≥2 recent debits of its payee are each tied to the
 *    same card statement or the same loan, and that card or loan is itself in this projection;
 *  - an unknown amount stays null; a source that fails, unknown card terms, a missing statement, an ambiguous cycle or
 *    card identity keep every known obligation and mark coverage incomplete (`gaps`);
 *  - only outflows: an interest refund or any credit is never assumed.
 */
export type ObligationEvent = UpcomingEvent & { certainty: Certainty };
export interface Suppressed { key: string; kind: string; date: string; amount: number | null; reason: "statement_cycle" | "fixed_repayment_cycle" | "loan_verified" | "recurring_is_card" | "recurring_is_loan"; coveredBy: string }
export interface Coverage { complete: boolean; failed: string[]; gaps: string[]; unknownCount: number }
export interface ObligationsResult { events: ObligationEvent[]; suppressed: Suppressed[]; coverage: Coverage }

const EVIDENCE_DAYS = 120;
const ICON = { recurring: "🔁", subscription: "📺", loan: "📉", reminder: "🔔", credit: "💳" } as const;
const HISTORICAL_LOOKBACK_DAYS = 366;
const DAY = 864e5;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const ym = (d: string) => d.slice(0, 7);

export function historicalFloor(from: Date): Date { return new Date(from.getTime() - HISTORICAL_LOOKBACK_DAYS * DAY); }
const laterOf = (a: Date, b: Date) => (a > b ? a : b);

/** Monthly occurrences on `day` (the anchor's by default, clamped) within [from, to], none before the anchor. */
export function monthlyOccurrences(anchor: Date, from: Date, to: Date, day = anchor.getUTCDate()): Date[] {
  const res: Date[] = [];
  let y = from.getUTCFullYear(), m = from.getUTCMonth();
  while (new Date(Date.UTC(y, m, 1)) <= to) {
    const d = new Date(Date.UTC(y, m, Math.min(day, new Date(Date.UTC(y, m + 1, 0)).getUTCDate())));
    if (d >= from && d >= anchor && d <= to) res.push(d);
    if (++m > 11) { m = 0;y += 1; }
  }
  return res;
}
function yearlyOccurrences(anchor: Date, from: Date, to: Date): Date[] {
  const res: Date[] = [];
  for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear() + 1; y++) {
    const d = new Date(Date.UTC(y, anchor.getUTCMonth(), Math.min(anchor.getUTCDate(), new Date(Date.UTC(y, anchor.getUTCMonth() + 1, 0)).getUTCDate())));
    if (d >= from && d >= anchor && d <= to) res.push(d);
  }
  return res;
}
function weeklyOccurrences(anchor: Date, from: Date, to: Date): Date[] {
  const res: Date[] = [];
  const d = new Date(anchor);
  if (d < from) d.setUTCDate(d.getUTCDate() + Math.ceil((from.getTime() - d.getTime()) / (7 * DAY)) * 7);
  while (d <= to) { res.push(new Date(d));d.setUTCDate(d.getUTCDate() + 7); }
  return res;
}

export async function obligations(userId: number, opts: { from: Date; to: Date; includeOverdue?: boolean; credit?: boolean }): Promise<ObligationsResult> {
  const { from, to } = opts, includeOverdue = !!opts.includeOverdue;
  const historicalGte = includeOverdue ? historicalFloor(from) : from;
  const failed: string[] = [];
  const safe = async <T>(name: string, fn: () => Promise<T>, fallback: T): Promise<T> => { try { return await fn(); } catch { failed.push(name);return fallback; } };
  const [recurrings, subscriptions, loans, reminders] = await Promise.all([
    prisma.recurringPayment.findMany({ where: { userId } }),
    prisma.subscription.findMany({ where: { userId, status: "active" } }),
    prisma.loan.findMany({ where: { userId, status: { in: ["active", "overdue"] } }, include: { schedule: { where: { paymentDate: { gte: historicalGte, lte: to } }, orderBy: { paymentDate: "asc" } } } }),
    prisma.reminder.findMany({ where: { userId, isActive: true, eventDate: { gte: historicalGte, lte: to } } }),
  ]);
  const events: ObligationEvent[] = [];
  const suppressed: Suppressed[] = [];
  const push = (e: Omit<ObligationEvent, "icon"> & { icon?: string }) => events.push({ ...e, icon: e.icon ?? ICON[e.kind] });

  for (const s of subscriptions) {
    const anchor = new Date(s.billingDate);
    const occurrenceFrom = includeOverdue ? laterOf(anchor, historicalFloor(from)) : from;
    const dates = s.frequency === "yearly" ? yearlyOccurrences(anchor, occurrenceFrom, to) : monthlyOccurrences(anchor, occurrenceFrom, to);
    for (const d of dates) push({ key: `subscription:${s.id}:${iso(d)}`, date: d.toISOString(), kind: "subscription", name: s.name, amount: decimalToNumber(s.amount), basis: "stated", certainty: "user_reported" });
  }

  // Loans — the bank's own schedule beats monthlyPayment; a verified (M7.4) payment is not forecast twice.
  const matched = loans.some((l) => l.scheduleSource === "bank_file") ? await safe("loan_verification", async () => {
    const rows = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: "loan-match:" }, decision: "matched" }, select: { eventKey: true, eventSnapshot: true } });
    const out = new Map<number, number>();
    for (const r of rows) {
      const snap = r.eventSnapshot as { amount?: unknown } | null;
      if (snap && typeof snap.amount === "number") out.set(Number(r.eventKey.slice("loan-match:".length)), snap.amount);
    }
    return out;
  }, new Map<number, number>()) : new Map<number, number>();
  for (const loan of loans) {
    if (loan.scheduleSource === "bank_file") {
      for (const entry of loan.schedule) {
        const key = `loan:${loan.id}:${iso(entry.paymentDate)}`, total = decimalToNumber(entry.total), paid = matched.get(entry.id) ?? 0;
        if (paid >= total - 0.01) { suppressed.push({ key, kind: "loan", date: entry.paymentDate.toISOString(), amount: total, reason: "loan_verified", coveredBy: `loan-match:${entry.id}` });continue; }
        push({ key, date: entry.paymentDate.toISOString(), kind: "loan", name: loan.loanName, amount: round2(total - paid), basis: "schedule", certainty: "verified" });
      }
      continue;
    }
    const amount = decimalToNumber(loan.monthlyPayment);
    if (amount <= 0) continue;
    const balance = decimalOrNull(loan.currentBalance);
    if (balance !== null && balance <= 0) continue;
    const endDate = loan.endDate ? new Date(loan.endDate) : null;
    const first = firstPaymentDate(loan);
    for (const d of monthlyOccurrences(first, includeOverdue ? laterOf(first, historicalFloor(from)) : from, to, new Date(loan.startDate).getUTCDate())) {
      if (endDate && d > endDate) continue;
      push({ key: `loan:${loan.id}:${iso(d)}`, date: d.toISOString(), kind: "loan", name: loan.loanName, amount, basis: loan.scheduleSource === "statement" ? "last_debit" : "stated", certainty: "estimated" });
    }
  }

  for (const rem of reminders) {
    if (includeOverdue && rem.estimatedAmount === null && rem.type !== "expected_expense") continue;
    const amount = decimalOrNull(rem.estimatedAmount);
    push({ key: `reminder:${rem.id}:${iso(new Date(rem.eventDate))}`, date: new Date(rem.eventDate).toISOString(), kind: "reminder", name: rem.title, amount, basis: "estimate", certainty: amount === null ? "unknown" : "user_reported", ...(rem.icon ? { icon: rem.icon } : {}) });
  }

  const gaps = new Set<string>();
  if (opts.credit !== false) await creditObligations(userId, historicalGte, to, push, suppressed, safe, gaps);

  // Recurring — after cards and loans, so a recurring debit is dropped only in favour of an obligation that is really here.
  // Evidence: ≥2 recent debits of its payee, each tied to the same card statement (M7.1 allocation) or the same loan (M7.4 match).
  const detected = recurrings.some((r) => r.detectedKey);
  const recent = detected ? await safe("recurring_evidence", () => prisma.bankTransaction.findMany({
    where: { userId, type: { not: "deposit" }, transactionDate: { gte: new Date(from.getTime() - EVIDENCE_DAYS * DAY), lt: from } },
    select: { id: true, description: true, amount: true } }), []) : [];
  const recentIds = recent.map((t) => t.id);
  const [cardLinks, loanLinks] = recentIds.length ? await Promise.all([
    safe("recurring_evidence", async () => new Map((await prisma.creditStatementPayment.findMany({ where: { userId, active: true, bankTransactionId: { in: recentIds } }, select: { bankTransactionId: true, statement: { select: { cardId: true } } } }))
      .map((p) => [p.bankTransactionId, p.statement.cardId] as const)), new Map<number, number>()),
    safe("recurring_evidence", async () => {
      const out = new Map<number, number>();
      for (const d of await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: "loan-match:" }, decision: "matched" }, select: { eventSnapshot: true } })) {
        const snap = d.eventSnapshot as { loanId?: unknown; bankTransactionIds?: unknown } | null;
        if (snap && typeof snap.loanId === "number" && Array.isArray(snap.bankTransactionIds)) for (const id of snap.bankTransactionIds) if (typeof id === "number") out.set(id, snap.loanId);
      }
      return out;
    }, new Map<number, number>()),
  ]) : [new Map<number, number>(), new Map<number, number>()];
  const present = (prefix: string) => events.some((e) => e.key?.startsWith(prefix)) || suppressed.some((x) => x.key.startsWith(prefix) || x.key.startsWith(prefix.replace(/^credit:/, "credit-rows:")));
  const sameTarget = (hits: typeof recent, links: Map<number, number>) => { const t = new Set(hits.map((h) => links.get(h.id)));return t.size === 1 && !t.has(undefined) ? [...t][0]! : null; };
  for (const r of recurrings) {
    const amount = decimalToNumber(r.amount);
    const anchor = new Date(r.nextPaymentDate);
    const occurrenceFrom = includeOverdue ? laterOf(anchor, historicalFloor(from)) : from;
    const dates = r.frequency === "weekly" ? weeklyOccurrences(anchor, occurrenceFrom, to) : r.frequency === "yearly" ? yearlyOccurrences(anchor, occurrenceFrom, to) : monthlyOccurrences(anchor, occurrenceFrom, to);
    const stoppedAt = r.bankStatus === "inactive" && r.verifiedAt && !(r.detectedThrough && r.detectedThrough > r.verifiedAt) ? r.verifiedAt : null;
    let reason: Suppressed["reason"] | null = null, coveredBy = "";
    if (r.detectedKey) {
      const key = r.detectedKey.replace(/^recurring:/, ""), m = /^(.*):(\d+)$/.exec(key);
      const payee = m ? m[1]! : key, rounded = m ? Number(m[2]) : null;
      const hits = recent.filter((t) => normalizePayee(t.description ?? "") === payee && (rounded === null || Math.round(Number(t.amount)) === rounded));
      const card = hits.length >= 2 ? sameTarget(hits, cardLinks) : null, loan = hits.length >= 2 ? sameTarget(hits, loanLinks) : null;
      if (card !== null && present(`credit:${card}:`)) { reason = "recurring_is_card";coveredBy = `card:${card}`; }
      else if (loan !== null && present(`loan:${loan}:`)) { reason = "recurring_is_loan";coveredBy = `loan:${loan}`; }
    }
    for (const d of dates) {
      if (stoppedAt && d > stoppedAt) continue;
      const key = `recurring:${r.id}:${iso(d)}`;
      if (reason) { suppressed.push({ key, kind: "recurring", date: d.toISOString(), amount, reason, coveredBy });continue; }
      push({ key, date: d.toISOString(), kind: "recurring", name: r.name, amount, basis: r.detectedKey ? "last_debit" : "stated", certainty: r.detectedKey ? "estimated" : "user_reported" });
    }
  }



  events.sort((a, b) => a.date.localeCompare(b.date));
  const failedList = [...new Set(failed)];
  return { events, suppressed, coverage: { complete: failedList.length === 0 && gaps.size === 0, failed: failedList, gaps: [...gaps].sort(), unknownCount: events.filter((e) => e.amount === null).length } };
}

type Safe = <T>(name: string, fn: () => Promise<T>, fallback: T) => Promise<T>;
async function creditObligations(userId: number, from: Date, to: Date, push: (e: Omit<ObligationEvent, "icon">) => void, suppressed: Suppressed[], safe: Safe, gaps: Set<string>) {
  const [rows, view] = await Promise.all([
    safe("credit_rows", () => prisma.creditTransaction.findMany({ where: { userId, ...cashFlowCredit, chargeDate: { gte: from, lte: to } }, select: { cardId: true, chargeDate: true, amount: true, card: { select: { name: true, lastFour: true } } } }), []),
    safe<Awaited<ReturnType<typeof creditBilling.overview>> | null>("credit_billing", () => creditBilling.overview(userId, { asOf: iso(from) }), null),
  ]);
  const fromIso = iso(from), toIso = iso(to);
  // The debit dates a known source covers, per card: the statement's own due date, or the fixed repayment's billing day.
  // Only a card row the card company charges on exactly that date belongs to that cycle (M7.5b) — no nearby-day guess.
  const covered = new Map<number, Map<string, { reason: Suppressed["reason"]; by: string }>>();
  const cover = (cardId: number, date: string, reason: Suppressed["reason"], by: string) => { const m = covered.get(cardId) ?? new Map<string, { reason: Suppressed["reason"]; by: string }>();m.set(date, { reason, by });covered.set(cardId, m); };
  for (const c of view?.cards ?? []) {
    for (const s of c.statements) {
      if (!s.dueDate || !s.scheduled || s.dueDate < fromIso || s.dueDate > toIso) continue;
      cover(c.cardId, s.dueDate, "statement_cycle", `statement:${s.id}`);
      const remaining = round2(s.scheduled.amount - s.actual);
      if (remaining > 0.005) push({ key: `credit:${c.cardId}:${s.dueDate}`, date: `${s.dueDate}T00:00:00.000Z`, kind: "credit", name: `${c.name} · ${c.lastFour ?? "ספרות לא ידועות"}`, amount: remaining,
        basis: (s.scheduled.certainty === "estimated" ? "estimate" : "schedule") as AmountBasis, certainty: s.scheduled.certainty });
    }
    const t = c.terms;
    if (t && t.billingModel === "fixed_repayment" && t.fixedRepayment !== null && t.billingDay !== null) {
      for (const d of monthlyOccurrences(new Date(`${t.effectiveFrom}T00:00:00.000Z`), from, to, t.billingDay)) {
        const date = iso(d);
        // A statement for that month is the better source; the fixed amount stands only for months without one.
        if ((t.effectiveTo && date > t.effectiveTo) || c.statements.some((s) => s.dueDate && ym(s.dueDate) === ym(date))) continue;
        cover(c.cardId, date, "fixed_repayment_cycle", `terms:${t.id}`);
        push({ key: `credit:${c.cardId}:${date}`, date: d.toISOString(), kind: "credit", name: `${c.name} · ${c.lastFour ?? "ספרות לא ידועות"}`, amount: t.fixedRepayment, basis: "stated", certainty: t.certainty });
      }
    }
  }
  // The card company's own charge rows: one bill per card and charge date, unless a known debit covers exactly that date.
  const bills = new Map<string, { cardId: number | null; date: string; amount: number; name: string; lastFour: string | null }>();
  for (const r of rows) {
    const date = iso(r.chargeDate!), key = `${r.cardId ?? "unassigned"}:${date}`;
    const b = bills.get(key) ?? { cardId: r.cardId, date, amount: 0, name: r.card?.name ?? "אשראי ללא כרטיס משויך", lastFour: r.card?.lastFour ?? null };
    b.amount = round2(b.amount + Number(r.amount));bills.set(key, b);
  }
  const termsKnown = new Set((view?.cards ?? []).filter((c) => c.terms).map((c) => c.cardId));
  const byLastFour = new Map<string, Set<number>>();
  for (const b of bills.values()) {
    const by = b.cardId === null ? undefined : covered.get(b.cardId)?.get(b.date);
    const key = `credit:${b.cardId ?? "unassigned"}:${b.date}`;
    if (by) { suppressed.push({ key: `credit-rows:${b.cardId}:${b.date}`, kind: "credit", date: `${b.date}T00:00:00.000Z`, amount: b.amount, reason: by.reason, coveredBy: by.by });continue; }
    if (b.lastFour && b.cardId !== null) byLastFour.set(b.lastFour, (byLastFour.get(b.lastFour) ?? new Set<number>()).add(b.cardId));
    if (b.amount <= 0) continue; // a refund-only cycle is not an inflow we count on
    // Kept, as an estimate — and coverage says why it is only an estimate.
    if (b.cardId === null) gaps.add("card_unassigned");
    else {
      const sameMonth = [...(covered.get(b.cardId)?.keys() ?? [])].some((d) => ym(d) === ym(b.date));
      if (sameMonth) gaps.add(`statement_cycle_ambiguous:${b.cardId}:${b.date}`);
      else {
        if (!termsKnown.has(b.cardId)) gaps.add(`card_terms_unknown:${b.cardId}`);
        gaps.add(`statement_missing:${b.cardId}:${ym(b.date)}`);
      }
    }
    push({ key, date: `${b.date}T00:00:00.000Z`, kind: "credit", name: b.name, amount: b.amount, basis: "schedule", certainty: "estimated" });
  }
  // Two cards with the same last four digits are never merged; until she decides which they are, coverage says so.
  for (const ids of byLastFour.values()) if (ids.size > 1) gaps.add(`card_identity_ambiguous:${[...ids].sort((x, y) => x - y).join(",")}`);
}
