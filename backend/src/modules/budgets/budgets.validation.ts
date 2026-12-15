import { z } from "zod";

export const upsertBudgetSchema = z.object({
  categoryId: z.coerce.number().int().positive(),
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  amount: z.coerce.number().min(0, "סכום התקציב לא יכול להיות שלילי").max(9999999999, "הסכום גדול מדי"),
});

export const copyBudgetsSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});

const basis = z.coerce.number().pipe(z.union([z.literal(3), z.literal(6), z.literal(12)], { error: "תקופת הבסיס היא 3, 6 או 12 חודשים" }));
const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "חודש בפורמט YYYY-MM");
const ref = z.object({ kind: z.enum(["expense", "credit"]), id: z.coerce.number().int().positive() });

const exclusionList = z
  .string()
  .max(6000)
  .regex(/^(expense|credit):\d{1,10}(,(expense|credit):\d{1,10}){0,499}$/, "רשימת ההחרגות לא תקינה")
  .transform((s) =>
    s.split(",").map((part) => {
      const [kind, id] = part.split(":");
      return { kind: kind === "credit" ? ("credit" as const) : ("expense" as const), id: Number(id) };
    })
  );

/** `exclude=expense:12,credit:34` — rows she left out of the history; the advice is recomputed without them. */
export const suggestionsQuerySchema = z.object({ basis: basis.default(6), exclude: exclusionList.optional() });

/**
 * One category of a plan: the recommendation as is, her own amount (also for a category with no history),
 * the recommendation ± a percentage, or locked (left exactly as it is).
 */
const planItem = z
  .object({
    categoryId: z.coerce.number().int().positive(),
    mode: z.enum(["recommended", "amount", "percent", "locked"]),
    amount: z.coerce.number().min(0, "סכום התקציב לא יכול להיות שלילי").max(9999999999, "הסכום גדול מדי").optional(),
    percent: z.coerce.number().min(-90, "אפשר להקטין עד 90%").max(200, "אפשר להגדיל עד 200%").optional(),
  })
  .refine((i) => i.mode !== "amount" || i.amount !== undefined, "יש להזין סכום")
  .refine((i) => i.mode !== "percent" || i.percent !== undefined, "יש להזין אחוז שינוי");

export const planSchema = z.object({
  basis: basis.default(6),
  fromMonth: monthKey,
  /** 1 = the selected month only; up to 12 months forward. */
  horizon: z.coerce.number().int().min(1).max(12).default(1),
  items: z.array(planItem).min(1, "לא נבחרה אף קטגוריה").max(200),
  /** Categories whose MANUAL budget she explicitly agrees to replace. */
  overwriteManual: z.array(z.coerce.number().int().positive()).max(200).default([]),
  excluded: z.array(ref).max(500).default([]),
  acceptProvisional: z.boolean().default(false),
});

export const applyPlanSchema = planSchema.extend({ previewToken: z.string().regex(/^[0-9a-f]{64}$/, "חסר אסימון תצוגה מקדימה") });

export type UpsertBudgetBody = z.infer<typeof upsertBudgetSchema>;
export type CopyBudgetsBody = z.infer<typeof copyBudgetsSchema>;
export type SuggestionsQuery = z.infer<typeof suggestionsQuerySchema>;
export type PlanBody = z.infer<typeof planSchema>;
export type ApplyPlanBody = z.infer<typeof applyPlanSchema>;
