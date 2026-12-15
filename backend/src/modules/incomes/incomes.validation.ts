import { z } from "zod";
import { REVERSED_RANGE_MESSAGE, rangeInOrder } from "../../utils/ledger.utils";

export const incomeTypes = [
  "salary",
  "extra",
  "business",
  "allowance",
  "refund",
  "gift",
  "one_time",
  "recurring",
  "interest",
] as const;

export const INCOME_TYPE_LABELS: Record<string, string> = {
  salary: "משכורת",
  extra: "תוספת",
  business: "עסק",
  allowance: "קצבה",
  refund: "החזר",
  gift: "מתנה",
  one_time: "חד־פעמי",
  recurring: "קבוע",
  interest: "ריבית זכות",
};

export const createIncomeSchema = z.object({
  amount: z.coerce.number().positive("יש להזין סכום חיובי").max(9999999999, "הסכום גדול מדי"),
  type: z.enum(incomeTypes).default("salary"),
  description: z.string().max(255).nullish(),
  incomeDate: z.coerce.date(),
  isRecurring: z.boolean().optional(),
  /** Her own income category (M6): one she owns or a system one, of type income. */
  categoryId: z.coerce.number().int().positive().nullish(),
  /** She confirms this is not the bank deposit already counted as income on a nearby day (M6). */
  confirmNotDuplicate: z.boolean().optional(),
});

export const updateIncomeSchema = createIncomeSchema.omit({ confirmNotDuplicate: true }).partial();

export type CreateIncomeBody = z.infer<typeof createIncomeSchema>;
export type UpdateIncomeBody = z.infer<typeof updateIncomeSchema>;

export const incomeLedgerQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(50),
  q: z.string().trim().max(100).optional(),
  type: z.enum(incomeTypes).optional(),
  category: z.coerce.number().int().positive().optional(),
  uncat: z.literal("1").optional(),
  period: z.enum(["month", "year", "all"]).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
}).strict().refine(rangeInOrder, { message: REVERSED_RANGE_MESSAGE, path: ["to"] });
export type IncomeLedgerQuery = z.infer<typeof incomeLedgerQuerySchema>;
