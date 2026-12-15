import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { businessDate, monthRange } from "../../utils/date.utils";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import type { WalletTransaction } from "../../types/planning.types";
import type { AmountBasis } from "../../types/money.types";
import { isChargedType, isSpendingType } from "./creditParser.service";
import { invalidateBrokenSettlements, settlementStoreReady, withSettlementGuard } from "../cardSettlement/settlementGuard.service";
import { eventMeta, type EventCertainty } from "../journey/eventMeta";

/** UX3: one upcoming card debit as the obligations projection states it. amount null = unknown, never 0. */
export interface WalletNextDebit { cardId: number | null; date: string; amount: number | null; certainty: EventCertainty; source: "statement" | "fixed_terms" | "card_rows" }

/** UX3: per card, the other cards of hers recorded with the same last four digits (never merged, never inferred). */
export function sharedLastFour(cards: Array<{ id: number; lastFour: string | null }>): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const card of cards) out.set(card.id, card.lastFour === null ? [] : cards.filter((other) => other.id !== card.id && other.lastFour === card.lastFour).map((other) => other.id));
  return out;
}

/** UX3: per card key, the first credit event of the projection from today on — read as is (statement → fixed terms → card rows). */
export function firstDebits(events: Array<{ key?: string; kind: string; date: string; amount: number | null; basis: AmountBasis; certainty?: string }>, today: string): WalletNextDebit[] {
  const first = new Map<string, WalletNextDebit>();
  const ordered = events.filter((e) => e.kind === "credit" && e.key?.startsWith("credit:") && e.date.slice(0, 10) >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.key ?? "").localeCompare(b.key ?? ""));
  for (const e of ordered) {
    const cardKey = e.key!.split(":")[1] ?? "";
    if (first.has(cardKey)) continue;
    const meta = eventMeta(e);
    if (meta.source !== "statement" && meta.source !== "fixed_terms" && meta.source !== "card_rows") continue;
    const cardId = cardKey === "unassigned" ? null : Number(cardKey);
    if (cardId !== null && !Number.isInteger(cardId)) continue;
    first.set(cardKey, { cardId, date: e.date.slice(0, 10), amount: e.amount, certainty: meta.certainty, source: meta.source });
  }
  return [...first.values()];
}

type CardInput = { name: string; issuer: string; lastFour: string | null; billingDay?: number | null };
function cardData(input: CardInput): CardInput & { lastFourStatus?: "unverified" | "unknown" } {
  if (!settlementStoreReady) {
    if (input.lastFour === null) throw ApiError.badRequest("שמירת כרטיס בלי ארבע ספרות עדיין אינה זמינה.");
    return input;
  }
  return { ...input, lastFourStatus: input.lastFour === null ? "unknown" : "unverified" };
}

export function summarizeWallet(rows: WalletTransaction[], monthKey: string, previousKey: string, today: string) {
  const spend = rows.filter((row) => isSpendingType(row.transactionType));
  const charged = rows.filter((row) => isChargedType(row.transactionType));
  const transactions = spend.filter((row) => row.billingDate.startsWith(monthKey));
  const previous = spend.filter((row) => row.billingDate.startsWith(previousKey));
  const financing = rows.filter((row) => row.billingDate.startsWith(monthKey) && !isSpendingType(row.transactionType));
  const sum = (items: WalletTransaction[]) => round2(items.reduce((total, row) => total + row.amount, 0));
  const nextDate = charged.map((row) => row.chargeDate).filter((date): date is string => date !== null && date >= today).sort()[0] ?? null;
  const categories = new Map<string, number>();
  for (const row of transactions) categories.set(row.categoryName, (categories.get(row.categoryName) ?? 0) + row.amount);
  return {
    total: transactions.length ? sum(transactions) : null,
    previousTotal: previous.length ? sum(previous) : null,
    // A recorded range does not establish that the two months have comparable coverage.
    delta: null,
    nextCharge: nextDate ? { date: nextDate, amount: sum(charged.filter((row) => row.chargeDate === nextDate)) } : null,
    categories: [...categories].map(([name, amount]) => ({ name, amount: round2(amount) })).sort((a, b) => b.amount - a.amount),
    transactions,
    financingTotal: financing.length ? sum(financing) : null,
  };
}

export const walletService = {
  cards(userId: number) {
    return prisma.creditCard.findMany({ where: { userId }, orderBy: { id: "asc" } });
  },
  async list(userId: number, year: number, month: number) {
    const { start } = monthRange(year, month);
    const previous = new Date(Date.UTC(year, month - 2, 1));
    const today = businessDate();
    // Loaded on use: the projection's module graph (env, activity…) stays out of this module's pure unit tests.
    const { buildUpcoming } = await import("../dashboard/cashflow.service");
    const [cards, rows, pendingCount, lastImport, upcoming] = await Promise.all([
      prisma.creditCard.findMany({ where: { userId }, orderBy: { id: "asc" } }),
      prisma.creditTransaction.findMany({
        where: { userId, creditImport: { status: "confirmed" }, OR: [
          { billingDate: { gte: previous, lt: new Date(Date.UTC(year, month, 1)) } },
          { chargeDate: { gte: new Date(today) } },
        ] },
        include: { category: true }, orderBy: [{ billingDate: "desc" }, { id: "desc" }],
      }),
      prisma.creditTransaction.count({ where: { userId, creditImport: { status: "pending" } } }),
      prisma.creditImport.aggregate({ where: { userId, status: "confirmed" }, _max: { createdAt: true } }),
      // UX3: the same one projection the calendar reads (no overdue: only debits from today on).
      buildUpcoming(userId, 62, new Date(today), false),
    ]);
    const shares = sharedLastFour(cards);
    const transactions: WalletTransaction[] = rows.map((row) => ({
      id: row.id, cardId: row.cardId, amount: decimalToNumber(row.amount), businessName: row.businessName,
      billingDate: row.billingDate.toISOString().slice(0, 10), transactionDate: row.transactionDate.toISOString().slice(0, 10),
      chargeDate: row.chargeDate?.toISOString().slice(0, 10) ?? null, categoryName: row.category?.name ?? "לא מסווג",
      transactionType: row.transactionType, paymentCount: row.paymentCount,
    }));
    const summary = (items: WalletTransaction[]) => summarizeWallet(items, start.toISOString().slice(0, 7), previous.toISOString().slice(0, 7), today);
    return { updatedAt: new Date().toISOString(), lastConfirmedImportAt: lastImport._max.createdAt?.toISOString() ?? null,
      pendingCount, cards: cards.map((card) => ({ ...card, ...summary(transactions.filter((row) => row.cardId === card.id)),
        lastFourStatus: card.lastFourStatus, sharesLastFourWith: shares.get(card.id) ?? [] })),
      nextDebits: firstDebits(upcoming.events, today),
      all: summary(transactions), unassigned: summary(transactions.filter((row) => row.cardId === null)) };
  },
  /**
   * C2: `lastFour` may be null — she does not know the digits. Typed digits are `unverified` (B7: a typed value is
   * not proof) and only her explicit confirmation, never this form, makes them `confirmed`. Until the C2 schema is
   * live a card cannot be saved without digits, and the status column is not written.
   */
  create(userId: number, input: CardInput) {
    return prisma.creditCard.create({ data: { userId, ...cardData(input) } });
  },
  async update(userId: number, id: number, input: CardInput) {
    const current = await prisma.creditCard.findFirst({ where: { id, userId }, select: { lastFour: true } });
    if (!current) throw ApiError.notFound("הכרטיס לא נמצא");
    const digitsChanged = current.lastFour !== input.lastFour;
    const { lastFourStatus, ...rest } = cardData(input);
    const result = await prisma.creditCard.updateMany({ where: { id, userId }, data: digitsChanged ? { ...rest, lastFourStatus } : rest });
    if (!result.count) throw ApiError.notFound("הכרטיס לא נמצא");
    return { id };
  },
  async assign(userId: number, importId: number, cardId: number | null) {
    return prisma.$transaction(async (tx) => {
      if (!await tx.creditImport.findFirst({ where: { id: importId, userId } })) throw ApiError.notFound("הייבוא לא נמצא");
      if (cardId !== null && !await tx.creditCard.findFirst({ where: { id: cardId, userId } })) throw ApiError.notFound("הכרטיס לא נמצא");
      const result = await tx.creditTransaction.updateMany({ where: { creditImportId: importId, userId }, data: { cardId } });
      // Moving rows to another card changes the cycles a match stands on (C2).
      await invalidateBrokenSettlements(tx, userId, "credit_rows_reassigned");
      return result;
    });
  },
  async assignTransaction(userId: number, id: number, cardId: number | null) {
    if (cardId !== null && !await prisma.creditCard.findFirst({ where: { id: cardId, userId } })) throw ApiError.notFound("הכרטיס לא נמצא");
    const result = await withSettlementGuard(userId, "credit_row_reassigned", (db) => db.creditTransaction.updateMany({ where: { id, userId }, data: { cardId } }));
    if (!result.count) throw ApiError.notFound("העסקה לא נמצאה");
    return result;
  },
};
