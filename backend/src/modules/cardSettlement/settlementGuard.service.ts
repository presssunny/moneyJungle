import { createHash } from "node:crypto";
import { prisma } from "../../config/database";
import { Prisma } from "../../../generated/prisma/client";
import { ApiError } from "../../utils/ApiError";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { NOT_CHARGED_TYPES } from "../credit/creditParser.service";

/**
 * C2: keeping every card-settlement match true to the rows it stands on.
 *
 * An approved match hides one bank-derived expense from the money figures because a card cycle itemizes the same
 * money. The moment any row it stands on is deleted or changes — the bank line, its expense, a credit row of the
 * cycle, an explaining credit row, the card — the match is no longer proven. `invalidateBrokenSettlements` then
 * marks it `stale`, releases its one-to-one keys and makes the expense count again, inside the caller's own
 * transaction, so no state exists in which the support is gone but the expense is still hidden.
 *
 * It re-checks every live match of the user after each change instead of following references, so a path that
 * was not wired by hand is still caught the next time any guarded path runs (and verifyMoney reports it). The
 * foreign keys are SET NULL: a deleted row leaves a NULL behind, which is itself a detectable break, never a
 * cascade that would erase the audit history.
 */

/**
 * Whether the generated client knows the C1/C2 tables. The running backend still uses the client generated before
 * C1 against a database without them; there every function here is a no-op, so a restart cannot reach for a table
 * that does not exist. After the C5 order (migrate → generate → restart) this is true.
 */
export const settlementStoreReady = Object.hasOwn(Prisma.ModelName, "CardSettlementMatch");

type Db = Prisma.TransactionClient;

const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** The one-to-one key of a card cycle: one approved match per card and charge date. */
export function cycleKey(cardId: number, chargeDate: Date): string {
  return `${cardId}|${day(chargeDate)}`;
}

/**
 * What a cycle consisted of: every charged credit row of the card on that charge date. Any row added, removed,
 * re-carded, re-dated or re-priced changes the hash. C3 stores this hash when she approves a match.
 */
export async function cycleFingerprint(db: Db, userId: number, cardId: number, chargeDate: Date) {
  const rows = await db.creditTransaction.findMany({
    where: { userId, cardId, chargeDate, transactionType: { notIn: [...NOT_CHARGED_TYPES] } },
    select: { id: true, amount: true, transactionType: true },
    orderBy: { id: "asc" },
  });
  const lines = rows.map((r) => `${r.id}|${decimalToNumber(r.amount).toFixed(2)}|${r.transactionType}`);
  return {
    hash: createHash("sha256").update(lines.join("\n")).digest("hex"),
    total: round2(rows.reduce((sum, r) => sum + decimalToNumber(r.amount), 0)),
    count: rows.length,
  };
}

export type SettlementProblem =
  | "bank_row_missing" | "bank_row_resolution" | "bank_amount_changed"
  | "expense_missing" | "expense_amount_changed" | "expense_not_excluded" | "foreign_exclusion"
  | "card_missing" | "cycle_changed" | "explanation_row_missing" | "explanation_row_changed" | "keys_inconsistent";

type LiveMatch = Prisma.CardSettlementMatchGetPayload<{ include: { explanations: true; expenses: { select: { id: true } } } }>;

async function problemsOf(db: Db, userId: number, m: LiveMatch): Promise<SettlementProblem[]> {
  const problems = new Set<SettlementProblem>();
  const bankAmount = decimalToNumber(m.bankAmount);
  const bank = m.bankTransactionId === null ? null
    : await db.bankTransaction.findFirst({ where: { id: m.bankTransactionId, userId }, select: { amount: true, resolution: true, linkedExpenseId: true } });
  if (!bank) problems.add("bank_row_missing");
  else {
    if (bank.resolution !== "credit_card_settled") problems.add("bank_row_resolution");
    if (!near(decimalToNumber(bank.amount), bankAmount)) problems.add("bank_amount_changed");
  }
  // The only expense a match may hide is its own bank line's expense.
  const own = bank?.linkedExpenseId ?? null;
  if (m.expenses.some((e) => e.id !== own)) problems.add("foreign_exclusion");
  if (own !== null) {
    const expense = await db.expense.findFirst({ where: { id: own, userId }, select: { amount: true, settlementMatchId: true } });
    if (!expense) problems.add("expense_missing");
    else {
      if (expense.settlementMatchId !== m.id) problems.add("expense_not_excluded");
      if (!near(Math.abs(decimalToNumber(expense.amount)), Math.abs(bankAmount))) problems.add("expense_amount_changed");
    }
  }
  if (m.cardId === null || !await db.creditCard.findFirst({ where: { id: m.cardId, userId }, select: { id: true } })) problems.add("card_missing");
  else if ((await cycleFingerprint(db, userId, m.cardId, m.chargeDate)).hash !== m.cycleHash) problems.add("cycle_changed");
  for (const x of m.explanations) {
    const row = x.creditTransactionId === null ? null
      : await db.creditTransaction.findFirst({ where: { id: x.creditTransactionId, userId }, select: { amount: true, cardId: true, chargeDate: true } });
    if (!row) { problems.add("explanation_row_missing"); continue; }
    // An explaining row has no charge date of its own (C3); once it gains one it belongs to a cycle, and counting it
    // here as well would allocate the same money twice.
    if (!near(decimalToNumber(row.amount), decimalToNumber(x.amount)) || row.cardId !== m.cardId || row.chargeDate !== null) problems.add("explanation_row_changed");
    if (x.activeCreditKey !== x.creditTransactionId) problems.add("keys_inconsistent");
  }
  if (m.activeBankKey !== m.bankTransactionId || m.cardId === null || m.activeCycleKey !== cycleKey(m.cardId, m.chargeDate)) problems.add("keys_inconsistent");
  return [...problems];
}

/**
 * Stale (approved and broken) or released (not approved but still holding a key or an exclusion): the keys are
 * freed, explanations lose their active key, and the expense counts again. The row, its explanations and every
 * earlier history entry stay; one entry is appended. A concurrent change of the same match aborts the caller's
 * transaction rather than leave a half-released match.
 */
async function release(db: Db, m: LiveMatch, reason: string, problems: SettlementProblem[]) {
  const next = m.status === "approved" ? "stale" : m.status;
  const earlier = Array.isArray(m.history) ? m.history : [];
  const entry = { action: m.status === "approved" ? "stale" : "released", at: new Date().toISOString(), by: "system", reason, problems, fromStatus: m.status, version: m.version + 1 };
  const { count } = await db.cardSettlementMatch.updateMany({
    where: { id: m.id, version: m.version },
    data: { status: next, activeBankKey: null, activeCycleKey: null, version: { increment: 1 }, history: [...earlier, entry] },
  });
  if (count !== 1) throw ApiError.conflict("התאמת חיוב אשראי השתנתה במקביל. לא בוצע שינוי — יש לנסות שוב.");
  await releaseHoldings(db, m.userId, m);
}

/** What the bank line meant before she approved the match (C3 records it in the "approved" history entry). */
export function approvedFrom(history: Prisma.JsonValue | null): { resolution: string; reconcileStatus: string; reconcileNote: string | null } | null {
  const entries = Array.isArray(history) ? history : [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e === null || typeof e !== "object" || Array.isArray(e) || e.action !== "approved") continue;
    const b = e.before;
    if (b === null || typeof b !== "object" || Array.isArray(b)) return null;
    const { resolution, reconcileStatus, reconcileNote } = b;
    if (typeof resolution !== "string" || typeof reconcileStatus !== "string" || !(reconcileNote === null || typeof reconcileNote === "string")) return null;
    return { resolution, reconcileStatus, reconcileNote };
  }
  return null;
}

/**
 * Free everything a match holds, in the caller's transaction: explanation keys, the excluded expense (which counts
 * again) and — when the bank line still carries the meaning the approval gave it — the bank line's own earlier
 * meaning, so the resolver and every figure see exactly what they saw before the approval.
 */
export async function releaseHoldings(db: Db, userId: number, m: { id: number; bankTransactionId: number | null; history: Prisma.JsonValue | null }) {
  await db.cardSettlementExplanation.updateMany({ where: { matchId: m.id, activeCreditKey: { not: null } }, data: { activeCreditKey: null } });
  await db.expense.updateMany({ where: { settlementMatchId: m.id }, data: { settlementMatchId: null } });
  const before = approvedFrom(m.history);
  if (before && m.bankTransactionId !== null) {
    await db.bankTransaction.updateMany({
      where: { id: m.bankTransactionId, userId, resolution: "credit_card_settled" },
      data: { resolution: before.resolution, reconcileStatus: before.reconcileStatus, reconcileNote: before.reconcileNote },
    });
  }
}

/** Bank lines an approved match holds: the resolver leaves them exactly as they are (C3 blocker). */
export async function heldBankRowIds(db: Db, userId: number): Promise<Set<number>> {
  if (!settlementStoreReady) return new Set();
  const held = await db.cardSettlementMatch.findMany({ where: { userId, status: "approved", activeBankKey: { not: null } }, select: { activeBankKey: true } });
  return new Set(held.flatMap((m) => (m.activeBankKey === null ? [] : [m.activeBankKey])));
}

/** Re-check every live match of the user and release each one whose support is gone or changed. */
export async function invalidateBrokenSettlements(db: Db, userId: number, reason: string): Promise<{ stale: number[]; released: number[] }> {
  const out = { stale: [] as number[], released: [] as number[] };
  if (!settlementStoreReady) return out;
  const live = await db.cardSettlementMatch.findMany({
    where: { userId, OR: [
      { status: "approved" }, { activeBankKey: { not: null } }, { activeCycleKey: { not: null } },
      { expenses: { some: {} } }, { explanations: { some: { activeCreditKey: { not: null } } } },
    ] },
    include: { explanations: true, expenses: { select: { id: true } } },
    orderBy: { id: "asc" },
  });
  for (const m of live) {
    if (m.status !== "approved") { await release(db, m, reason, []); out.released.push(m.id); continue; }
    const problems = await problemsOf(db, userId, m);
    if (problems.length) { await release(db, m, reason, problems); out.stale.push(m.id); }
  }
  return out;
}

/**
 * Run a change and the integrity pass in one transaction (or inside the financial transaction already open):
 * either the change and every release it causes commit together, or neither does.
 */
export function withSettlementGuard<T>(userId: number, reason: string, change: (db: Db) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (db) => {
    const result = await change(db);
    await invalidateBrokenSettlements(db, userId, reason);
    return result;
  });
}
