import { prisma } from "../../config/database";
import { buildUpcoming } from "../dashboard/cashflow.service";
import { cashFlowCredit } from "../dashboard/dashboard.repository";
import { businessDate, fingerprint, json } from "./journey.utils";
import { creditCardRefOf } from "../bank/bankParser.service";
import { CHARGE_MATCH_DAYS, ISSUER_ONLY_MATCH_DAYS } from "../bank/creditCoverage.service";
import { decimalToNumber, sumKnown, type KnownSum } from "../../utils/money.utils";
import { CARD_ROWS_META, decisionOriginOf, eventMeta, historyMeta, type DecisionOrigin, type EventCertainty, type EventMeta, type EventSource } from "./eventMeta";
import type { Commitment } from "../../types/journey.types";
export type { Commitment } from "../../types/journey.types";
/** UX2: a commitment as served — the same row, plus what the obligations event that produced it says about it (read-only). */
export type CommitmentView = Commitment & { certainty: EventCertainty; source?: EventSource; decisionOrigin: DecisionOrigin; cardId?: number | null };
const DAY_MS = 24 * 60 * 60 * 1000;

// Before ever asking the user to resolve an overdue card bill, check whether
// the bank side already proves it was paid — reusing the same reconciliation
// signal (BankTransaction.resolution === "credit_card_settled") bank import
// already computed, never inferring "paid" from the date alone. A match is
// only applied when it is unambiguous; everything else is left for the user.
async function autoVerifyCardBills(userId: number, today: string, bills: Map<string, { key: string; date: string; name: string; amount: number; kind: string; to: string; cardId: number | null; cardLastFour: string | null }>, decisions: Array<{ eventKey: string; decision: string; bankTransactionId: number | null }>) {
  const undecided = [...bills.values()].filter(b => b.cardId !== null && !decisions.some(d => d.eventKey === b.key)).sort((a, b) => a.date.localeCompare(b.date));
  if (!undecided.length) return [] as Awaited<ReturnType<typeof prisma.commitmentDecision.create>>[];
  const alreadyLinked = new Set(decisions.filter(d => d.decision === "paid" && d.bankTransactionId !== null).map(d => d.bankTransactionId!));
  const settled = await prisma.bankTransaction.findMany({ where: { userId, resolution: "credit_card_settled", type: { not: "deposit" }, transactionDate: { lte: new Date(today) } }, orderBy: { transactionDate: "asc" } });
  const claimed = new Set<number>();
  const created: Awaited<ReturnType<typeof prisma.commitmentDecision.create>>[] = [];
  for (const bill of undecided) {
    const cents = Math.round(bill.amount * 100);
    const billTime = new Date(bill.date).getTime();
    const candidates = settled.filter(bt => {
      if (claimed.has(bt.id) || alreadyLinked.has(bt.id)) return false;
      if (Math.round(Number(bt.amount) * 100) !== cents) return false;
      const ref = creditCardRefOf(bt.description);
      const cardMatches = ref.last4 !== null && ref.last4 === bill.cardLastFour;
      const noCardNamed = ref.last4 === null;
      if (!cardMatches && !noCardNamed) return false; // names a different card
      const tolerance = cardMatches ? CHARGE_MATCH_DAYS : ISSUER_ONLY_MATCH_DAYS;
      return Math.abs(bt.transactionDate.getTime() - billTime) <= tolerance * DAY_MS;
    });
    if (candidates.length !== 1) continue; // no evidence, or ambiguous — ask the user instead
    const payment = candidates[0];
    claimed.add(payment.id);
    const hash = fingerprint({ key: bill.key, date: bill.date, name: bill.name, amount: bill.amount, kind: bill.kind, to: bill.to });
    const note = `אומת אוטומטית מול תנועת בנק ב-${payment.transactionDate.toISOString().slice(0, 10)} על ${bill.amount} ₪ שסווגה כסילוק כרטיס`;
    const snapshot = { key: bill.key, date: bill.date, name: bill.name, amount: bill.amount, kind: bill.kind, to: bill.to, fingerprint: hash, decision: "paid", note };
    try {
      created.push(await prisma.commitmentDecision.create({ data: { userId, eventKey: bill.key, fingerprint: hash, decision: "paid", note, bankTransactionId: payment.id,
        eventSnapshot: json(snapshot), history: json([{ at: new Date().toISOString(), before: null, after: { decision: "paid", note, bankTransactionId: payment.id } }]) } }));
    } catch (err) {
      // Unique constraint race: a concurrent request (or the user) already decided this bill first. Leave it — the next read reflects whatever won.
      if (!(err && typeof err === "object" && "code" in err && err.code === "P2002")) throw err;
    }
  }
  return created;
}

/**
 * A due loan instalment is paid when a bank debit the user linked to that same loan (linkedLoanId — her own link,
 * never a guess from wording) carries its exact amount within LOAN_MATCH_DAYS. Exactly one such debit, not yet
 * claimed by another decision, is the evidence; none or several leave the instalment for her to decide. Without this,
 * money that already left the account still shows as owed — the same repayment twice.
 */
const LOAN_MATCH_DAYS = 3;
async function autoVerifyLoanPayments(userId: number, today: string, rows: Array<Pick<Commitment, "key" | "date" | "name" | "amount" | "kind" | "to">>, decisions: Array<{ eventKey: string; decision: string; bankTransactionId: number | null }>) {
  const due = rows.filter(r => r.kind === "loan" && r.amount !== null && r.date <= today && !decisions.some(d => d.eventKey === r.key)).sort((a, b) => a.date.localeCompare(b.date));
  if (!due.length) return [] as Awaited<ReturnType<typeof prisma.commitmentDecision.create>>[];
  const linked = await prisma.bankTransaction.findMany({ where: { userId, linkedLoanId: { not: null }, type: { not: "deposit" }, transactionDate: { lte: new Date(today) } }, orderBy: { transactionDate: "asc" } });
  const claimed = new Set(decisions.filter(d => d.bankTransactionId !== null).map(d => d.bankTransactionId!));
  const created: Awaited<ReturnType<typeof prisma.commitmentDecision.create>>[] = [];
  for (const event of due) {
    const loanId = Number(event.key.split(":")[1]);
    const time = new Date(event.date).getTime();
    const candidates = linked.filter(bt => !claimed.has(bt.id) && bt.linkedLoanId === loanId && Math.round(Number(bt.amount) * 100) === Math.round(event.amount! * 100)
      && Math.abs(bt.transactionDate.getTime() - time) <= LOAN_MATCH_DAYS * DAY_MS);
    if (candidates.length !== 1) continue;
    const payment = candidates[0];
    claimed.add(payment.id);
    const hash = fingerprint({ key: event.key, date: event.date, name: event.name, amount: event.amount, kind: event.kind, to: event.to });
    const note = `אומת אוטומטית מול תנועת בנק ב-${payment.transactionDate.toISOString().slice(0, 10)} על ${event.amount} ₪ שקושרה להלוואה הזו`;
    const snapshot = { ...event, fingerprint: hash, decision: "paid", note };
    try {
      created.push(await prisma.commitmentDecision.create({ data: { userId, eventKey: event.key, fingerprint: hash, decision: "paid", note, bankTransactionId: payment.id,
        eventSnapshot: json(snapshot), history: json([{ at: new Date().toISOString(), before: null, after: { decision: "paid", note, bankTransactionId: payment.id } }]) } }));
    } catch (err) {
      if (!(err && typeof err === "object" && "code" in err && err.code === "P2002")) throw err;
    }
  }
  return created;
}

/**
 * The agenda: overdue and the next 62 days. With `month` (YYYY-MM), the same list for that
 * calendar month instead — what the calendar shows, from the same projection and decisions.
 */
export async function commitments(userId: number, month?: string): Promise<CommitmentView[]> {
  const today = businessDate();
  const monthStart = month ? new Date(`${month}-01T00:00:00.000Z`) : null;
  const monthDays = monthStart ? new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate() - 1 : 0;
  const [upcoming, cards, decisions] = await Promise.all([
    // Card bills: past ones from the card rows (their decisions are keyed to them); future ones from the one projection (M7.5b).
    monthStart ? buildUpcoming(userId, monthDays, monthStart, false) : buildUpcoming(userId, 62, new Date(today), true),
    prisma.creditTransaction.findMany({ where: { userId, ...cashFlowCredit }, include: { card: true }, orderBy: { id: "asc" } }),
    prisma.commitmentDecision.findMany({ where: { userId } }),
  ]);
  const rows: Array<Pick<Commitment, "key" | "date" | "name" | "amount" | "kind" | "to" | "basis">> = upcoming.events.filter(e => e.kind !== "credit").map(e => ({ key: e.key!, date: e.date.slice(0, 10), name: e.name,
    amount: e.amount, kind: e.kind, basis: e.basis,
    to: e.kind === "loan" ? "/accounts?tab=loans" : `/commitments?tab=${e.kind === "subscription" ? "subscriptions" : e.kind === "recurring" ? "recurring" : "calendar"}` }));
  // UX2: certainty/source of each row, copied from the obligations event whose amount the row shows (never recomputed).
  const metaByKey = new Map<string, EventMeta>();
  for (const e of upcoming.events) if (e.kind !== "credit" && e.key) metaByKey.set(e.key, eventMeta(e));
  const bills = new Map<string, { key: string; date: string; name: string; amount: number; kind: string; to: string; cardId: number | null; cardLastFour: string | null }>();
  for (const tx of cards) {
    const date = tx.chargeDate!.toISOString().slice(0, 10);
    const key = `credit:${tx.cardId ?? "unassigned"}:${date}`;
    const bill = bills.get(key) ?? { key, date, name: tx.card?.name ?? "אשראי ללא כרטיס משויך", amount: 0, kind: "credit", to: "/accounts?tab=credit", cardId: tx.cardId, cardLastFour: tx.card?.lastFour ?? null };
    bill.amount = Math.round((bill.amount + Number(tx.amount)) * 100) / 100; bills.set(key, bill);
  }
  // From the projection window on, the card bill is what obligations.service says — a statement or fixed repayment
  // replaces exactly the cycle it covers. Name and link stay those of the row-built bill, so a decision she already
  // made on that bill keeps matching whenever the amount is unchanged. Earlier bills (her repayment history) are untouched.
  const windowStart = (monthStart ? monthStart.toISOString() : new Date(today).toISOString()).slice(0, 10);
  for (const s of upcoming.suppressed ?? []) {
    if (s.kind !== "credit" || !s.key.startsWith("credit-rows:") || s.date.slice(0, 10) < windowStart) continue;
    const key = `credit:${s.key.slice("credit-rows:".length)}`;
    if (!upcoming.events.some(e => e.key === key)) bills.delete(key);
  }
  for (const e of upcoming.events) {
    if (e.kind !== "credit" || !e.key || e.date.slice(0, 10) < windowStart || e.amount === null) continue;
    metaByKey.set(e.key, eventMeta(e));
    const bill = bills.get(e.key);
    if (bill) bill.amount = e.amount;
    else {
      const cardId = Number(e.key.split(":")[1]);
      bills.set(e.key, { key: e.key, date: e.date.slice(0, 10), name: e.name, amount: e.amount, kind: "credit", to: "/accounts?tab=credit", cardId: Number.isFinite(cardId) ? cardId : null, cardLastFour: null });
    }
  }
  decisions.push(...await autoVerifyCardBills(userId, today, bills, decisions));
  decisions.push(...await autoVerifyLoanPayments(userId, today, rows, decisions));
  // Advancing or removing a schedule is not evidence that its acknowledged debt was paid.
  const restored = new Set<string>();
  for (const decision of decisions) {
    const saved = decision.eventSnapshot as unknown as Commitment | null;
    if (decision.decision === "unpaid" && saved && saved.date < today && !rows.some(r => r.key === saved.key) && !bills.has(saved.key)) { rows.push(saved); restored.add(saved.key); }
  }
  // UX2: a saved event no longer projected, or a card bill before the window (summed from her rows) → history. A bill
  // inside the window whose amount is still the rows' own sum (the projection gave it no amount) → card rows, estimated.
  const metaOf = (row: { key: string; kind: string; date: string; amount: number | null }): EventMeta =>
    restored.has(row.key) ? historyMeta(row.amount)
      : metaByKey.get(row.key) ?? (row.kind === "credit" && row.date >= windowStart ? CARD_ROWS_META : historyMeta(row.amount));
  const result = [...rows, ...bills.values()].map(row => {
    const { key, date, name, amount, kind, to } = row;
    const hash = fingerprint({ key, date, name, amount, kind, to });
    const match = decisions.find(d => d.eventKey === row.key && d.fingerprint === hash);
    const meta = metaOf(row);
    // A stored snapshot may carry older meta fields: these always win. The fingerprint above never includes them.
    return { ...row, fingerprint: hash, decision: match?.decision ?? null, note: match?.note ?? null,
      certainty: meta.certainty, source: meta.source ?? undefined, decisionOrigin: null as DecisionOrigin };
  }).sort((a,b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
  const decisionByKey = new Map(decisions.map(d => [d.eventKey, d]));
  const paymentIds = decisions.filter(d => d.decision === "paid" && d.bankTransactionId !== null).map(d => d.bankTransactionId!);
  const payments = paymentIds.length ? await prisma.bankTransaction.findMany({ where: { userId, id: { in: paymentIds } } }) : [];
  const paymentById = new Map(payments.map(p => [p.id, p]));
  const paymentUses = new Map<number, number>();
  for (const row of result) {
    const record = decisionByKey.get(row.key);
    if (row.decision === "paid" && record?.bankTransactionId != null) {
      paymentUses.set(record.bankTransactionId, (paymentUses.get(record.bankTransactionId) ?? 0) + 1);
    }
  }
  for (const row of result) {
    const record = decisionByKey.get(row.key);
    if (row.decision !== "paid" || record?.bankTransactionId == null) continue;
    const payment = paymentById.get(record.bankTransactionId);
    // A linked payment is evidence only while the original debit still exists
    // unchanged. Manual declarations have no linked transaction to validate.
    if (!payment || payment.type === "deposit" || row.amount === null ||
        Number(payment.amount) !== row.amount || payment.transactionDate > new Date(today) ||
        payment.updatedAt > record.createdAt || paymentUses.get(payment.id)! > 1) row.decision = null;
  }
  const allocations = new Map<string, Commitment[]>();
  for (const row of result) {
    if (row.decision !== "duplicate") continue;
    const record = decisionByKey.get(row.key);
    const target = result.find(r => r.key === record?.relatedEventKey);
    if (!target || target.decision !== "unpaid" || target.amount === null || row.amount === null || row.amount <= 0 || target.amount < row.amount) {
      row.decision = null;
      continue;
    }
    allocations.set(target.key, [...(allocations.get(target.key) ?? []), row]);
  }
  for (const [key, rows] of allocations) {
    const target = result.find(r => r.key === key)!;
    if (rows.reduce((sum, row) => sum + Math.round(row.amount! * 100), 0) > Math.round(target.amount! * 100)) {
      for (const row of rows) row.decision = null;
    }
  }
  // UX2: who made the decision that still stands after the checks above; no decision → null.
  for (const row of result) row.decisionOrigin = row.decision === null ? null : decisionOriginOf(decisionByKey.get(row.key));
  return month ? result.filter((row) => row.date.startsWith(month)) : result;
}

/** UX2: the month total split by the certainty of the same events (same KnownSum rule: null is counted, never added).
 * unknownCount is every event without an amount, whatever its certainty ("בלי סכום"). */
export function splitByCertainty(events: Array<{ amount: number | null; certainty?: EventCertainty }>): { verified: KnownSum; estimated: KnownSum; userReported: KnownSum; unknownCount: number } {
  const of = (certainty: EventCertainty) => events.filter(e => (e.certainty ?? "unknown") === certainty);
  return { verified: sumKnown(of("verified").map(e => e.amount)), estimated: sumKnown(of("estimated").map(e => e.amount)),
    userReported: sumKnown(of("user_reported").map(e => e.amount)), unknownCount: events.filter(e => e.amount === null).length };
}

export interface ExpectedIncome { key: string; date: string; name: string; amount: number | null; certainty: "estimated" | "unknown"; basis: "last_record"; lastDate: string }

/** Same day next month, clamped to that month's last day (Jan 31 → Feb 28/29). */
function plusOneMonth(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const daysInNext = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, daysInNext))).toISOString().slice(0, 10);
}

/**
 * UX2: incomes she marked recurring, one per (type, description) — her own label for the same income — projected from
 * its latest record only: that date + 1 month, when it falls in `month`, at that record's amount. An estimate shown
 * beside the commitments; it never enters any total.
 */
export function expectedIncomeFor(month: string, incomes: Array<{ id: number; amount: number; type: string; description: string | null; incomeDate: string }>): ExpectedIncome[] {
  const latest = new Map<string, (typeof incomes)[number]>();
  for (const income of incomes) {
    const group = JSON.stringify([income.type, (income.description ?? "").trim()]);
    const current = latest.get(group);
    if (!current || income.incomeDate > current.incomeDate || (income.incomeDate === current.incomeDate && income.id > current.id)) latest.set(group, income);
  }
  const out: ExpectedIncome[] = [];
  for (const last of latest.values()) {
    const date = plusOneMonth(last.incomeDate);
    if (!date.startsWith(month)) continue;
    out.push({ key: `income:${last.id}:${date}`, date, name: last.description?.trim() || last.type, amount: last.amount, certainty: "estimated", basis: "last_record", lastDate: last.incomeDate });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
}

/** UX2 month extras: the server's today, the certainty split of the counted events, and expected recurring income. */
export async function commitmentsMonthExtras(userId: number, month: string, counted: Array<{ amount: number | null; certainty?: EventCertainty }>) {
  const incomes = await prisma.income.findMany({ where: { userId, isRecurring: true }, select: { id: true, amount: true, type: true, description: true, incomeDate: true } });
  return {
    today: businessDate(),
    totals: splitByCertainty(counted),
    expectedIncome: expectedIncomeFor(month, incomes.map(i => ({ id: i.id, amount: decimalToNumber(i.amount), type: i.type, description: i.description, incomeDate: i.incomeDate.toISOString().slice(0, 10) }))),
  };
}
