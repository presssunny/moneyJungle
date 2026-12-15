/**
 * Adds the missing system default categories (M6: קיוסק, בזבוזים). Without --apply it only reports.
 * Existing categories and every transaction's category stay exactly as they are.
 *
 *   npx ts-node -T src/database/addDefaultCategories.script.ts [--apply]
 */
import { prisma } from "../config/database";
import { defaultCategories } from "./seed/defaultCategories.seed";
import { ensureDefaultCategories } from "../modules/categories/defaultCategories";

(async () => {
  const system = new Set((await prisma.category.findMany({ where: { userId: null }, select: { name: true } })).map((c) => c.name));
  const missing = defaultCategories.filter((c) => !system.has(c.name)).map((c) => c.name);
  const ownTwins = await prisma.category.count({ where: { userId: { not: null }, name: { in: missing } } });
  console.log(`missing system defaults: ${JSON.stringify(missing)}; user-owned categories with the same names: ${ownTwins}`);
  if (process.argv.includes("--apply")) console.log(`created: ${JSON.stringify((await ensureDefaultCategories()).created)}`);
  else console.log("REPORT ONLY — run with --apply to add them");
  await prisma.$disconnect();
})().catch(async (e) => { console.error(e instanceof Error ? e.message : e);process.exitCode = 1;await prisma.$disconnect(); });
