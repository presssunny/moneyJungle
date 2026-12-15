import { z } from "zod";

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, "יש להזין שם קטגוריה").max(120),
  type: z.enum(["expense", "income"]).default("expense"),
  color: z.string().max(20).nullish(),
  icon: z.string().max(40).nullish(),
});

export const updateCategorySchema = createCategorySchema.partial();

export const createRuleSchema = z.object({
  keyword: z.string().min(1, "יש להזין מילת מפתח").max(120),
  categoryId: z.coerce.number().int().positive(),
  matchType: z.enum(["contains", "exact"]).optional(),
});

export const updateRuleSchema = createRuleSchema.partial();

export type CreateCategoryBody = z.infer<typeof createCategorySchema>;
export type UpdateCategoryBody = z.infer<typeof updateCategorySchema>;
export type CreateRuleBody = z.infer<typeof createRuleSchema>;
export type UpdateRuleBody = z.infer<typeof updateRuleSchema>;

/**
 * Moving rows to a category is always her explicit act (P0). The scope says how far it reaches (M7.5b):
 * selected = the chosen rows only; historical = also every matching past row of the same merchant;
 * future = the chosen rows and an exact merchant rule for later imports; all = historical and future.
 * Anything beyond "selected" applies only the preview she saw — its fingerprint must still match.
 */
export const ASSIGN_SCOPES = ["selected", "historical", "future", "all"] as const;
const assignShape = {
  items: z.array(z.object({ source: z.enum(["expense", "credit", "income"]), id: z.number().int().positive() }).strict()).min(1).max(500),
  categoryId: z.number().int().positive().nullable(),
  scope: z.enum(ASSIGN_SCOPES).optional(),
  // Other spellings of the same merchant she approved one by one in the preview.
  aliases: z.array(z.string().trim().min(2).max(120)).max(20).optional(),
  // Rows that may hold an earlier manual choice are left alone unless she opts in after seeing them.
  overrideManual: z.boolean().optional(),
};
export const assignPreviewSchema = z.object(assignShape).strict();
export const assignCategorySchema = z.object({
  ...assignShape,
  confirm: z.literal(true, { error: "יש לאשר במפורש את שינוי הקטגוריה" }),
  fingerprint: z.string().length(64).optional(),
  // Legacy keyword ("contains") rule, kept for existing callers.
  rule: z.object({ keyword: z.string().trim().min(2, "מילת המפתח קצרה מדי").max(120) }).strict().optional(),
}).strict();
export type AssignPreviewBody = z.infer<typeof assignPreviewSchema>;
export type AssignCategoryBody = z.infer<typeof assignCategorySchema>;
