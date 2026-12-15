import { prisma } from "../../config/database";
import { defaultCategories } from "../../database/seed/defaultCategories.seed";

/**
 * Adds every system default category that is missing (by name), once. Existing categories — system or hers — are
 * never changed, and no transaction is moved into a new category: that stays her explicit act.
 */
export async function ensureDefaultCategories(): Promise<{ created: string[] }> {
  const existing = new Set((await prisma.category.findMany({ where: { userId: null }, select: { name: true } })).map((c) => c.name));
  const missing = defaultCategories.filter((c) => !existing.has(c.name));
  for (const c of missing) await prisma.category.create({ data: { ...c, userId: null, isDefault: true } });
  return { created: missing.map((c) => c.name) };
}
