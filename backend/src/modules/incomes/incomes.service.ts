import { prisma } from "../../config/database";
import type { Prisma } from "../../../generated/prisma/client";
import { ApiError } from "../../utils/ApiError";
import { clampPage, filteredSummary, ledgerPeriod, orderLedgerKeys } from "../../utils/ledger.utils";
import { monthTotals } from "../dashboard/dashboard.service";
import { monthRange } from "../../utils/date.utils";
import { decimalToNumber, sumDecimals } from "../../utils/money.utils";
import { incomesRepository } from "./incomes.repository";
import { CreateIncomeBody, INCOME_TYPE_LABELS, IncomeLedgerQuery, UpdateIncomeBody } from "./incomes.validation";

type IncomeRecord = NonNullable<Awaited<ReturnType<typeof incomesRepository.findById>>>;

const serialize = (income: IncomeRecord) => ({
  ...income,
  amount: decimalToNumber(income.amount),
});

/** An income category must be hers or a system one, and of type income — never an expense category or another user's. */
export async function incomeCategoryId(userId: number, id: number | null | undefined): Promise<number | null> {
  if (id == null) return null;
  const category = await prisma.category.findFirst({ where: { id, type: "income", OR: [{ userId }, { userId: null }] }, select: { id: true } });
  if (!category) throw ApiError.badRequest("קטגוריית ההכנסה לא נמצאה");
  return category.id;
}

export const incomesService = {
  async list(userId: number, year: number, month: number) {
    const { start, end } = monthRange(year, month);
    const incomes = await incomesRepository.findByMonth(userId, start, end);
    return {
      incomes: incomes.map(serialize),
      total: sumDecimals(incomes.map((i) => i.amount)),
    };
  },

  /** One page of the month's incomes, filtered on the server; the month total stays monthTotals' figure. */
  async ledger(userId: number, year: number, month: number, query: IncomeLedgerQuery) {
    const { start, end } = monthRange(year, month);
    const { where: range, range: effective } = ledgerPeriod(year, month, query);
    const q = query.q?.trim();
    // Searching "משכורת" should find salaries whose description never says so.
    const typesByLabel = q ? Object.entries(INCOME_TYPE_LABELS).filter(([, label]) => label.includes(q)).map(([type]) => type) : [];
    const where: Prisma.IncomeWhereInput = {
      userId, incomeDate: range, ...(query.type ? { type: query.type } : {}), ...(query.uncat ? { categoryId: null } : query.category ? { categoryId: query.category } : {}),
      ...(q ? { OR: [{ description: { contains: q } }, { category: { name: { contains: q } } }, ...(typesByLabel.length ? [{ type: { in: typesByLabel } }] : [])] } : {}),
    };
    const [keys, byType, totals, monthCount, recurringCount] = await Promise.all([
      prisma.income.findMany({ where, select: { id: true, incomeDate: true, amount: true } }),
      prisma.income.groupBy({ by: ["type"], where, _sum: { amount: true } }),
      monthTotals(userId, year, month),
      prisma.income.count({ where: { userId, incomeDate: { gte: start, lt: end } } }),
      prisma.income.count({ where: { userId, incomeDate: { gte: start, lt: end }, isRecurring: true } }),
    ]);
    const ordered = orderLedgerKeys(keys.map((k) => ({ source: "income", id: k.id, date: k.incomeDate, amount: decimalToNumber(k.amount) })));
    const pageNumber = clampPage(query.page, query.pageSize, ordered.length);
    const pageIds = ordered.slice((pageNumber - 1) * query.pageSize, pageNumber * query.pageSize).map((k) => k.id);
    const rows = await prisma.income.findMany({ where: { userId, id: { in: pageIds } }, include: { category: true } });
    const byId = new Map(rows.map((row) => [row.id, serialize(row)]));
    return {
      items: pageIds.map((id) => byId.get(id)!),
      page: pageNumber, pageSize: query.pageSize, range: effective,
      ...filteredSummary(ordered),
      /** The filtered rows grouped by kind, for the breakdown beside the table. */
      byType: byType.map((g) => ({ type: g.type, label: INCOME_TYPE_LABELS[g.type] ?? g.type, amount: decimalToNumber(g._sum.amount) })),
      monthTotal: totals.incomeTotal, monthCount, recurringCount,
    };
  },

  async create(userId: number, body: CreateIncomeBody) {
    // The same money twice: a deposit within three days, same amount, already counted (or waiting) as income.
    if (!body.confirmNotDuplicate) {
      const from = new Date(body.incomeDate.getTime() - 3 * 864e5), to = new Date(body.incomeDate.getTime() + 3 * 864e5);
      const twin = await prisma.bankTransaction.findFirst({ where: { userId, type: "deposit", amount: body.amount, transactionDate: { gte: from, lte: to }, resolution: { in: ["income", "income_review"] } }, select: { id: true, transactionDate: true, description: true } });
      if (twin) throw ApiError.conflict(`בתאריך ${twin.transactionDate.toISOString().slice(0, 10)} נכנס לבנק אותו סכום ("${twin.description ?? ""}"). כדי לא לספור את ההכנסה פעמיים יש לסווג את התקבול במסך התקבולים, או לאשר שזו הכנסה אחרת.`);
    }
    return incomesRepository
      .create(userId, {
        amount: body.amount,
        type: body.type,
        description: body.description ?? null,
        incomeDate: body.incomeDate,
        categoryId: await incomeCategoryId(userId, body.categoryId),
        isRecurring: body.isRecurring ?? false,
      })
      .then(serialize);
  },

  async update(userId: number, id: number, body: UpdateIncomeBody) {
    const existing = await incomesRepository.findById(userId, id);
    if (!existing) throw ApiError.notFound("ההכנסה לא נמצאה");
    if (body.categoryId !== undefined) body = { ...body, categoryId: await incomeCategoryId(userId, body.categoryId) };
    return incomesRepository.update(id, body).then(serialize);
  },

  async remove(userId: number, id: number) {
    const existing = await incomesRepository.findById(userId, id);
    if (!existing) throw ApiError.notFound("ההכנסה לא נמצאה");
    await incomesRepository.delete(id);
  },
};
