import { prisma } from "../../config/database";
import { Prisma } from "../../../generated/prisma/client";
import { countedExpenseInRange, spendingCreditInMonth } from "../dashboard/dashboard.repository";

export const expensesRepository = {
  findByMonth(userId: number, start: Date, end: Date, categoryId?: number) {
    return prisma.expense.findMany({
      where: {
        ...countedExpenseInRange(userId, start, end),
        ...(categoryId ? { categoryId } : {}),
      },
      include: { category: true, paymentMethod: true },
      orderBy: [{ expenseDate: "desc" }, { id: "desc" }],
    });
  },

  // Confirmed, non-financing credit-card transactions attributed to this month
  // (by purchase date, stored as billingDate — the dashboard's rule). Read-only in the expenses
  // view; the source of truth stays in the credit (אשראי) module.
  findCreditByMonth(userId: number, start: Date, end: Date, categoryId?: number) {
    return prisma.creditTransaction.findMany({
      where: { ...spendingCreditInMonth(userId, start, end), ...(categoryId ? { categoryId } : {}) },
      include: { category: true },
      orderBy: [{ billingDate: "desc" }, { id: "desc" }],
    });
  },

  findById(userId: number, id: number) {
    return prisma.expense.findFirst({ where: { id, userId } });
  },

  create(userId: number, data: Omit<Prisma.ExpenseUncheckedCreateInput, "userId">) {
    return prisma.expense.create({
      data: { ...data, userId },
      include: { category: true, paymentMethod: true },
    });
  },

  /** `db` lets a caller run the write inside its own transaction (the C2 settlement guard). */
  update(id: number, data: Prisma.ExpenseUncheckedUpdateInput, db: Prisma.TransactionClient = prisma) {
    return db.expense.update({
      where: { id },
      data,
      include: { category: true, paymentMethod: true },
    });
  },

  delete(id: number, db: Prisma.TransactionClient = prisma) {
    return db.expense.delete({ where: { id } });
  },
};
