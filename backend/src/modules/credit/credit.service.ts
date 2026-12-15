import { invalidateImportSessions } from "../imports/importLifecycle.service";
import { prisma } from "../../config/database";
import { Prisma } from "../../../generated/prisma/client";
import { ApiError } from "../../utils/ApiError";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { reconciliationService } from "../bank/reconciliation.service";
import { withSettlementGuard } from "../cardSettlement/settlementGuard.service";
import { extractOrNull, recordImportIdentifiers } from "../cardSettlement/cardIdentity.service";
import { settlementStoreReady } from "../cardSettlement/settlementGuard.service";
import { buildRuleCategorizer } from "../categories/categorization.service";
import { markManualEdit } from "../categories/assignment.service";
import { hashFile } from "../imports/statementDetector.service";
import { isSpendingType, NON_SPENDING_TYPES, ParsedCreditRow, parseCreditFile } from "./creditParser.service";

/**
 * The date an expense is attributed to = when the purchase was actually made
 * (transaction date). A buy on 20/06 is a June expense even if the card only
 * charges it on 15/07. The charge date is still stored separately (chargeDate)
 * so "when it hits the account" isn't lost.
 */
function attributionDateOf(row: ParsedCreditRow): Date {
  return row.transactionDate;
}

/** Label the import by the purchase month that holds the most real-spend transactions. */
function inferImportMonth(rows: ParsedCreditRow[]): { month: number; year: number } {
  const counts = new Map<string, number>();
  const spendRows = rows.filter((r) => isSpendingType(r.transactionType));
  for (const row of spendRows.length > 0 ? spendRows : rows) {
    const d = attributionDateOf(row);
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const [year, month] = best[0].split("-").map(Number);
  return { year, month };
}

/** Group real-spend transactions by purchase month (stored as billingDate) → { "YYYY-MM": {count, total} }. */
function monthlyBreakdown(
  transactions: Array<{ billingDate: Date; amount: number; transactionType: string }>
): Array<{ monthKey: string; count: number; total: number }> {
  const map = new Map<string, { count: number; total: number }>();
  for (const tx of transactions) {
    if (!isSpendingType(tx.transactionType)) continue; // revolving credit and a confirmed card loan are not spending
    const key = `${tx.billingDate.getUTCFullYear()}-${String(tx.billingDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const entry = map.get(key) ?? { count: 0, total: 0 };
    entry.count += 1;
    entry.total += tx.amount;
    map.set(key, entry);
  }
  return [...map.entries()]
    .map(([monthKey, v]) => ({ monthKey, count: v.count, total: round2(v.total) }))
    .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
}

export const creditService = {
  async listImports(userId: number) {
    const imports = await prisma.creditImport.findMany({
      where: { userId },
      orderBy: [{ importYear: "desc" }, { importMonth: "desc" }, { id: "desc" }],
    });
    // One cheap query gives the billing-month span + count per import
    const spans = await prisma.creditTransaction.groupBy({
      by: ["creditImportId"],
      where: { userId },
      _min: { billingDate: true },
      _max: { billingDate: true },
      _count: { _all: true },
    });
    const spanById = new Map(spans.map((s) => [s.creditImportId, s]));
    return imports.map((imp) => {
      const span = spanById.get(imp.id);
      return {
        ...imp,
        totalAmount: decimalToNumber(imp.totalAmount),
        firstBillingDate: span?._min.billingDate ?? null,
        lastBillingDate: span?._max.billingDate ?? null,
      };
    });
  },

  async getImport(userId: number, id: number) {
    const creditImport = await prisma.creditImport.findFirst({
      where: { id, userId },
      include: {
        transactions: {
          include: { category: true },
          orderBy: [{ billingDate: "desc" }, { transactionDate: "desc" }, { id: "desc" }],
        },
      },
    });
    if (!creditImport) throw ApiError.notFound("הייבוא לא נמצא");
    const transactions = creditImport.transactions.map((tx) => ({
      ...tx,
      amount: decimalToNumber(tx.amount),
    }));
    return {
      ...creditImport,
      totalAmount: decimalToNumber(creditImport.totalAmount),
      transactions,
      // The span of purchase months the file holds (rows are ordered by billingDate desc) — same fields as listImports.
      firstBillingDate: transactions.at(-1)?.billingDate ?? null,
      lastBillingDate: transactions[0]?.billingDate ?? null,
      // Per-month breakdown so a multi-month statement reads as multiple months
      monthlyBreakdown: monthlyBreakdown(transactions),
    };
  },

  async createImport(
    userId: number,
    fileName: string,
    buffer: Buffer,
    override?: { importMonth?: number; importYear?: number; cardId?: number; staged?: ParsedCreditRow[]; cardMap?: Record<string, number> }
  ) {
    if (override?.cardId !== undefined && !await prisma.creditCard.findFirst({ where: { id: override.cardId, userId } })) {
      throw ApiError.notFound("הכרטיס לא נמצא");
    }
    // A statement of several cards: every row goes to the card its own "כרטיס" cell names, each one hers.
    const mapped = Object.values(override?.cardMap ?? {});
    if (mapped.length && await prisma.creditCard.count({ where: { userId, id: { in: mapped } } }) !== new Set(mapped).size) throw ApiError.notFound("הכרטיס לא נמצא");
    const parsedRows = override?.staged ?? parseCreditFile(buffer);
    const cardOf = (row: ParsedCreditRow): number | null => {
      if (!mapped.length) return override?.cardId ?? null;
      const id = row.cardLastFour ? override!.cardMap![row.cardLastFour] : undefined;
      if (id === undefined) throw ApiError.badRequest(`לעסקה "${row.businessName}" (${row.cardLabel || "בלי כרטיס"}) לא שויך כרטיס. לא נוסף דבר.`);
      return id;
    };
    parsedRows.forEach(cardOf);
    const fileHash = hashFile(buffer);

    // Same bytes, any file name: this exact statement was already taken in.
    const sameFile = await prisma.creditImport.findFirst({
      where: { userId, fileHash },
      select: { id: true, fileName: true, createdAt: true, totalTransactions: true, status: true },
    });
    if (sameFile) {
      return { alreadyImported: true, skippedDuplicates: parsedRows.length, parsedRows: parsedRows.length,
        previousImport: { id: sameFile.id, fileName: sameFile.fileName, createdAt: sameFile.createdAt } } as const;
    }

    // Keep only transactions not already stored, so re-uploading a statement
    // that overlaps last month's adds the new days and nothing else. Matching
    // is on the statement's own identifying fields — a card re-issues the same
    // business/amount pair often, so the date must take part.
    const existing = await prisma.creditTransaction.findMany({
      where: { userId, ...(mapped.length ? { OR: [{ cardId: { in: mapped } }, { cardId: null }] } : override?.cardId !== undefined ? { OR: [{ cardId: override.cardId }, { cardId: null }] } : {}) },
      select: { transactionDate: true, businessName: true, amount: true, paymentCount: true, installmentNumber: true, cardId: true },
    });
    const keyOf = (date: Date, business: string, amount: number, payments: number, installment: number | null) =>
      `${date.toISOString().slice(0, 10)}|${business.trim()}|${round2(amount)}|${payments}|${installment ?? ""}`;
    if (override?.cardId !== undefined && !override.staged) {
      const unassigned = new Set(existing.filter((row) => row.cardId === null).map((row) => keyOf(row.transactionDate, row.businessName, Number(row.amount), row.paymentCount, row.installmentNumber)));
      if (parsedRows.some((row) => unassigned.has(keyOf(row.transactionDate, row.businessName, row.amount, row.paymentCount, row.installmentNumber)))) {
        throw ApiError.badRequest("נמצאו עסקאות זהות שעדיין לא משויכות לכרטיס. שייכו קודם את העסקאות או הדוח הקודם לכרטיס הנכון, ואז העלו שוב — כדי למנוע ספירה כפולה או השמטה.");
      }
    }
    // Each stored occurrence is used up once, and only by a row of its own card (or a stored row with no card yet):
    // the same purchase on two cards is two purchases.
    const remaining = new Map<string, Array<number | null>>();
    for (const t of existing) {
      const key = keyOf(t.transactionDate, t.businessName, Number(t.amount), t.paymentCount, t.installmentNumber);
      remaining.set(key, [...(remaining.get(key) ?? []), t.cardId]);
    }
    const rows = override?.staged ?? parsedRows.filter(row => {
      const pool = remaining.get(keyOf(row.transactionDate, row.businessName, row.amount, row.paymentCount, row.installmentNumber)) ?? [];
      const card = cardOf(row);
      const at = pool.indexOf(card) >= 0 ? pool.indexOf(card) : pool.findIndex((c) => c === null || card === null);
      if (at < 0) return true;
      pool.splice(at, 1); return false;
    });
    const skippedDuplicates = parsedRows.length - rows.length;

    // Nothing new at all — report it instead of creating an empty import that
    // the user would have to find and delete.
    if (rows.length === 0) {
      return {
        alreadyImported: true,
        skippedDuplicates,
        parsedRows: parsedRows.length,
        previousImport: null,
      } as const;
    }

    const inferred = inferImportMonth(rows);
    // Label uses the newest billing month; each transaction is still attributed
    // to its own billing month everywhere else, so a multi-month file is not
    // collapsed into one month.
    const importMonth = override?.importMonth ?? inferred.month;
    const importYear = override?.importYear ?? inferred.year;
    const categorize = await buildRuleCategorizer(userId);
    // The displayed statement total is real spend — revolving-credit financing excluded
    const totalAmount = round2(
      rows.filter((row) => isSpendingType(row.transactionType)).reduce((sum, row) => sum + row.amount, 0)
    );
    // Read beside the parser, from the same bytes; it never changes a parsed row (C2).
    const identifiers = settlementStoreReady ? extractOrNull(buffer) : [];


    const created = await prisma.$transaction(async (tx) => {
      const creditImport = await tx.creditImport.create({
        data: {
          userId,
          fileName,
          importMonth,
          importYear,
          totalTransactions: rows.length,
          totalAmount,
          status: "pending",
          fileHash,
        },
      });
      await tx.creditTransaction.createMany({
        data: rows.map((row) => ({
          creditImportId: creditImport.id,
          cardId: cardOf(row),
          userId,
          transactionDate: row.transactionDate,
          chargeDate: row.chargeDate,
          billingDate: attributionDateOf(row),
          businessName: row.businessName,
          amount: row.amount,
          categoryId: categorize(row.businessName),
          paymentCount: row.paymentCount,
          installmentNumber: row.installmentNumber,
          transactionType: row.transactionType,
          rawData: row.raw as Prisma.InputJsonValue,
        })),
      });
      // C2: which card the file says it is — suggestions only, with the card each row was assigned to. A title
      // names a card only when the whole file went to one card; otherwise it stays without a card.
      const single = mapped.length ? (new Set(mapped).size === 1 ? mapped[0]! : null) : override?.cardId ?? null;
      await recordImportIdentifiers(tx, userId, creditImport.id, identifiers, (physical) =>
        physical === null ? single : mapped.length ? override?.cardMap?.[physical] ?? null : override?.cardId ?? null);
      return creditImport;
    });
    const detail = await this.getImport(userId, created.id);
    return {
      ...detail,
      alreadyImported: false as const,
      /** Rows this file shared with data already stored — taken in only once. */
      skippedDuplicates,
      parsedRows: parsedRows.length,
      previousImport: null,
    };
  },

  async confirmImport(userId: number, id: number) {
    const creditImport = await prisma.creditImport.findFirst({ where: { id, userId } });
    if (!creditImport) throw ApiError.notFound("הייבוא לא נמצא");
    if (creditImport.status === "confirmed") {
      throw ApiError.badRequest("הייבוא כבר אושר");
    }
    await prisma.creditImport.update({ where: { id }, data: { status: "confirmed" } });
    // A confirmed statement changes what the bank's card settlements mean: charges
    // this file itemizes must stop being counted as lump-sum spend, or the same
    // money is counted twice (CLAUDE.md §4). Re-resolving is what closes that loop.
    await reconciliationService.resolveAll(userId);
    return this.getImport(userId, id);
  },

  async removeImport(userId: number, id: number) {
    const creditImport = await prisma.creditImport.findFirst({ where: { id, userId } });
    if (!creditImport) throw ApiError.notFound("הייבוא לא נמצא");
    // Cascades to its transactions; a match whose cycle or explanation used them goes stale with it (C2).
    await withSettlementGuard(userId, "credit_import_deleted", (db) => db.creditImport.delete({ where: { id } }));
    await invalidateImportSessions(userId,{creditImportId:id});
    // The mirror case: without this file, its card is no longer itemized anywhere,
    // so the bank settlements it silenced have to become visible spend again.
    await reconciliationService.resolveAll(userId);
  },

  /**
   * Re-run category rules over the user's still-uncategorized credit transactions.
   * Useful after adding new rules — assigns categories without touching manual ones.
   */
  async recategorize(userId: number) {
    const categorize = await buildRuleCategorizer(userId);
    const pending = await prisma.creditTransaction.findMany({
      where: { userId, categoryId: null, transactionType: { notIn: [...NON_SPENDING_TYPES] } },
      select: { id: true, businessName: true },
    });
    let updated = 0;
    for (const tx of pending) {
      const categoryId = categorize(tx.businessName);
      if (categoryId !== null) {
        await prisma.creditTransaction.update({ where: { id: tx.id }, data: { categoryId } });
        updated += 1;
      }
    }
    return { scanned: pending.length, categorized: updated };
  },

  async updateTransaction(userId: number, id: number, categoryId: number | null) {
    const transaction = await prisma.creditTransaction.findFirst({ where: { id, userId } });
    if (!transaction) throw ApiError.notFound("העסקה לא נמצאה");
    if (categoryId !== null) {
      const category = await prisma.category.findFirst({
        where: { id: categoryId, OR: [{ userId }, { userId: null }] },
      });
      if (!category) throw ApiError.badRequest("הקטגוריה לא נמצאה");
    }
    const updated = await prisma.creditTransaction.update({
      where: { id },
      data: { categoryId },
      include: { category: true },
    });
    // Her own choice: no rule or later pass replaces it (M7.5b).
    await markManualEdit(userId, { creditId: id }, categoryId);
    return { ...updated, amount: decimalToNumber(updated.amount) };
  },
};
