import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { decimalToNumber, percent } from "../../utils/money.utils";
import { monthlyOverview } from "../dashboard/monthlyOverview.service";
import { CopyBudgetsBody, UpsertBudgetBody } from "./budgets.validation";

export const budgetsService = {
  /** Budgets for a month, joined with actual spending (manual + confirmed credit). */
  async list(userId: number, year: number, month: number) {
    const { budgets, budgetOverview, financial } = await monthlyOverview(userId, year, month, { budgets: true });
    if (!budgetOverview) throw new Error("Expected monthly budget overview");
    const byId = new Map(budgetOverview.categories.map(row => [row.budgetId, row]));
    const items = budgets.sort((a, b) => a.id - b.id).map(budget => {
      const row = byId.get(budget.id)!;
      const amount = decimalToNumber(budget.amount);
      const spent = row.spent ?? 0;
      return {
        id: budget.id, categoryId: budget.categoryId, category: budget.category,
        year, month, amount, source: budget.source, planId: budget.planId,
        spent, usedPercent: percent(spent, amount), remaining: row.remaining ?? amount,
      };
    });
    return {
      budgets: items,
      totals: {
        total: budgetOverview.target ?? 0,
        used: budgetOverview.budgetedSpending ?? 0,
        usedPercent: percent(budgetOverview.budgetedSpending ?? 0, budgetOverview.target ?? 0),
        remaining: budgetOverview.remaining ?? budgetOverview.target ?? 0,
      },
      financial,
      budgetOverview,
    };
  },

  async upsert(userId: number, body: UpsertBudgetBody) {
    const category = await prisma.category.findFirst({
      where: { id: body.categoryId, OR: [{ userId }, { userId: null }] },
    });
    if (!category) throw ApiError.badRequest("הקטגוריה לא נמצאה");

    return prisma.budget.upsert({
      where: {
        userId_categoryId_month_year: {
          userId,
          categoryId: body.categoryId,
          month: body.month,
          year: body.year,
        },
      },
      // Her own edit always makes the budget manual again, so no later plan replaces it without her consent.
      create: { userId, ...body, source: "manual" },
      update: { amount: body.amount, source: "manual", planId: null },
      include: { category: true },
    });
  },

  async remove(userId: number, id: number) {
    const existing = await prisma.budget.findFirst({ where: { id, userId } });
    if (!existing) throw ApiError.notFound("התקציב לא נמצא");
    await prisma.budget.delete({ where: { id } });
  },

  /** Copy the previous month's budgets into the given month (skips existing). */
  async copyFromPrevious(userId: number, body: CopyBudgetsBody) {
    const prev = new Date(body.year, body.month - 2, 1);
    const prevYear = prev.getFullYear();
    const prevMonth = prev.getMonth() + 1;

    const [source, existing] = await Promise.all([
      prisma.budget.findMany({ where: { userId, year: prevYear, month: prevMonth } }),
      prisma.budget.findMany({ where: { userId, year: body.year, month: body.month } }),
    ]);
    if (source.length === 0) {
      throw ApiError.badRequest("אין תקציבים בחודש הקודם להעתקה");
    }

    const existingCategoryIds = new Set(existing.map((b) => b.categoryId));
    const toCreate = source.filter((b) => !existingCategoryIds.has(b.categoryId));
    if (toCreate.length > 0) {
      await prisma.budget.createMany({
        data: toCreate.map((b) => ({
          userId,
          categoryId: b.categoryId,
          year: body.year,
          month: body.month,
          amount: b.amount,
          source: b.source,
          planId: b.planId,
        })),
      });
    }
    return { copied: toCreate.length, skipped: source.length - toCreate.length };
  },
};
