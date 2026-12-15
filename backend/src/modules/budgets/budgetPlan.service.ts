import crypto from "node:crypto";
import type { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { businessDate } from "../../utils/date.utils";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { roundUp10, type Suggestion } from "./budgetSuggestion.calc";
import { budgetSuggestion, type DuplicateWarning } from "./budgetSuggestion.service";
import type { PlanBody } from "./budgets.validation";

/**
 * Smart budget plans: a read-only preview, then a transactional approval of exactly what was previewed.
 * Her manual budgets are never replaced unless she named the category in `overwriteManual`; a locked category is
 * never touched; past months are never written. Every approval leaves an audit record (BudgetPlan) holding the
 * advice, her amounts and what each written budget replaced.
 */

export type PlanAction = "create" | "update" | "unchanged" | "keep_manual" | "overwrite_manual" | "locked";
const WRITES: ReadonlySet<PlanAction> = new Set(["create", "update", "overwrite_manual"]);

export interface PlanLine {
  month: string;
  categoryId: number;
  action: PlanAction;
  /** What the budget will be after approval (null for a locked category without a budget). */
  amount: number | null;
  previous: { amount: number; source: "manual" | "generated" } | null;
}

export interface PlanPreview {
  months: string[];
  lines: PlanLine[];
  totals: Array<{ month: string; budgetAfter: number; written: number; keptManual: number; locked: number }>;
  provisional: boolean;
  requiresProvisionalConsent: boolean;
  warnings: DuplicateWarning[];
  previewToken: string;
}

const monthsFrom = (from: string, horizon: number) => {
  const [y, m] = from.split("-").map(Number);
  return Array.from({ length: horizon }, (_, i) => {
    const d = new Date(Date.UTC(y!, m! - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
};
const ym = (key: string) => ({ year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) });

/** The category's advice: the sum of its budgetable lines; null when it has none or any of them is unknown. */
function adviceFor(s: Suggestion, categoryId: number): number | null {
  const lines = s.lines.filter((l) => l.categoryId === categoryId && l.budgetable);
  if (!lines.length || lines.some((l) => l.recommendation.amount === null)) return null;
  return roundUp10(lines.reduce((sum, l) => sum + (l.recommendation.amount ?? 0), 0));
}

async function existingRows(db: Pick<typeof prisma, "budget">, userId: number, months: string[]) {
  const rows = await db.budget.findMany({
    where: { userId, OR: months.map((k) => ym(k)) },
    select: { id: true, categoryId: true, year: true, month: true, amount: true, source: true, updatedAt: true },
    orderBy: { id: "asc" },
  });
  return rows.map((r) => ({ ...r, key: `${r.year}-${String(r.month).padStart(2, "0")}`, amount: decimalToNumber(r.amount) }));
}
type Existing = Awaited<ReturnType<typeof existingRows>>;
const fingerprint = (rows: Existing) => rows.map((r) => [r.id, r.categoryId, r.key, r.amount, r.source, r.updatedAt.toISOString()]);

async function computePreview(userId: number, body: PlanBody, today: string) {
  const current = today.slice(0, 7);
  if (body.fromMonth < current) throw ApiError.badRequest("אפשר לתכנן רק מהחודש הנוכחי והלאה — חודשים שעברו נשמרים כמו שהם");
  const ids = body.items.map((i) => i.categoryId);
  if (new Set(ids).size !== ids.length) throw ApiError.badRequest("כל קטגוריה יכולה להופיע פעם אחת בלבד");
  const categories = await prisma.category.findMany({ where: { id: { in: ids }, type: "expense", OR: [{ userId }, { userId: null }] }, select: { id: true } });
  if (categories.length !== ids.length) throw ApiError.badRequest("אחת הקטגוריות לא נמצאה או שאינה קטגוריית הוצאה");

  const months = monthsFrom(body.fromMonth, body.horizon);
  const existing = await existingRows(prisma, userId, months);
  const first = existing.filter((r) => r.key === months[0]);
  const suggestion = await budgetSuggestion(userId, {
    basis: body.basis,
    excluded: body.excluded,
    today,
    existingBudgets: first.map((r) => ({ categoryId: r.categoryId, amount: r.amount, source: r.source })),
  });

  const overwrite = new Set(body.overwriteManual);
  let usesAdvice = false;
  const target = new Map<number, number | null>();
  for (const item of body.items) {
    if (item.mode === "locked") { target.set(item.categoryId, null); continue; }
    if (item.mode === "amount") { target.set(item.categoryId, round2(item.amount!)); continue; }
    const advice = adviceFor(suggestion, item.categoryId);
    if (advice === null) throw ApiError.badRequest(`אין המלצה מההיסטוריה לקטגוריה ${item.categoryId} — יש להזין סכום`);
    usesAdvice = true;
    target.set(item.categoryId, item.mode === "percent" ? roundUp10(Math.max(0, advice * (1 + item.percent! / 100))) : advice);
  }

  const lines: PlanLine[] = [];
  for (const month of months) {
    for (const item of body.items) {
      const row = existing.find((r) => r.key === month && r.categoryId === item.categoryId);
      const previous = row ? { amount: row.amount, source: row.source } : null;
      const amount = target.get(item.categoryId) ?? null;
      let action: PlanAction;
      if (item.mode === "locked") action = "locked";
      else if (!row) action = "create";
      else if (row.source === "manual" && !overwrite.has(item.categoryId)) action = "keep_manual";
      else if (row.amount === amount && row.source === "generated") action = "unchanged";
      else action = row.source === "manual" ? "overwrite_manual" : "update";
      lines.push({ month, categoryId: item.categoryId, action, amount: action === "keep_manual" || action === "locked" ? previous?.amount ?? null : amount, previous });
    }
  }
  const totals = months.map((month) => {
    const mine = lines.filter((l) => l.month === month);
    const listed = new Set(mine.map((l) => l.categoryId));
    const others = existing.filter((r) => r.key === month && !listed.has(r.categoryId)).reduce((s, r) => s + r.amount, 0);
    return {
      month,
      budgetAfter: round2(others + mine.reduce((s, l) => s + (l.amount ?? 0), 0)),
      written: mine.filter((l) => WRITES.has(l.action)).length,
      keptManual: mine.filter((l) => l.action === "keep_manual").length,
      locked: mine.filter((l) => l.action === "locked").length,
    };
  });
  const requiresProvisionalConsent = usesAdvice && suggestion.provisional;
  // The token binds the request, the advice it used and the budgets as they are now: any change makes it stale.
  const canonical = {
    userId,
    body: { ...body, items: [...body.items].sort((a, b) => a.categoryId - b.categoryId), overwriteManual: [...body.overwriteManual].sort((a, b) => a - b), excluded: [...body.excluded].sort((a, b) => `${a.kind}${a.id}`.localeCompare(`${b.kind}${b.id}`)), acceptProvisional: undefined, previewToken: undefined },
    lines,
    existing: fingerprint(existing),
  };
  const previewToken = crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
  const preview: PlanPreview = { months, lines, totals, provisional: suggestion.provisional, requiresProvisionalConsent, warnings: suggestion.warnings, previewToken };
  return { preview, suggestion, existing };
}

export const budgetPlans = {
  /** Read-only advice for the current month, with the budgets it already has and the names of its categories. */
  async suggestions(userId: number, basis: 3 | 6 | 12, today = businessDate(), excluded: PlanBody["excluded"] = []) {
    const rows = await existingRows(prisma, userId, [today.slice(0, 7)]);
    const s = await budgetSuggestion(userId, { basis, today, excluded, existingBudgets:rows.map((r) => ({ categoryId: r.categoryId, amount: r.amount, source: r.source })) });
    const ids = [...new Set(s.lines.map((l) => l.categoryId).filter((id): id is number => id !== null))];
    const categories = await prisma.category.findMany({ where: { id: { in: ids }, OR: [{ userId }, { userId: null }] }, select: { id: true, name: true, color: true, icon: true } });
    return { ...s, categories };
  },

  async preview(userId: number, body: PlanBody, today = businessDate()): Promise<PlanPreview> {
    return (await computePreview(userId, body, today)).preview;
  },

  /** Writes exactly the previewed plan, or nothing: a changed advice or budget since the preview is a 409. */
  async apply(userId: number, body: PlanBody & { previewToken: string }, today = businessDate()) {
    const { preview, suggestion, existing } = await computePreview(userId, body, today);
    if (preview.previewToken !== body.previewToken) throw ApiError.conflict("הנתונים השתנו מאז התצוגה המקדימה — יש להציג אותה מחדש לפני האישור");
    if (preview.requiresProvisionalConsent && !body.acceptProvisional)
      throw ApiError.badRequest("ההמלצות מבוססות על היסטוריה חלקית — יש לאשר במפורש שימוש בהמלצות זמניות");
    const writes = preview.lines.filter((l) => WRITES.has(l.action));
    if (!writes.length) throw ApiError.badRequest("אין שינוי לשמור — כל התקציבים נשארים כמו שהם");

    try {
      return await prisma.$transaction(async (tx) => {
        // Re-read inside the transaction: a budget changed between the preview and this write stops everything.
        const now = await existingRows(tx, userId, preview.months);
        if (JSON.stringify(fingerprint(now)) !== JSON.stringify(fingerprint(existing)))
          throw ApiError.conflict("התקציבים השתנו מאז התצוגה המקדימה — יש להציג אותה מחדש");
        const first = preview.totals[0]!;
        // Stored as plain JSON: exactly what was approved, without functions, dates or undefined fields.
        const snapshot: Prisma.InputJsonValue = JSON.parse(JSON.stringify({
          request: { ...body, previewToken: undefined },
          months: suggestion.months.map((q) => ({ month: q.month, state: q.state, reasons: q.reasons })),
          advice: suggestion.lines.map((l) => ({ categoryId: l.categoryId, group: l.group, series: l.series, recommendation: l.recommendation, recurringLatest: l.recurringLatest })),
          warnings: preview.warnings,
          lines: preview.lines,
        }));
        const plan = await tx.budgetPlan.create({
          data: {
            userId,
            basisMonths: body.basis,
            basisFrom: suggestion.months[0]!.month,
            basisTo: suggestion.months.at(-1)!.month,
            targetFrom: preview.months[0]!,
            targetTo: preview.months.at(-1)!,
            provisional: suggestion.provisional,
            total: first.budgetAfter,
            snapshot,
          },
        });
        for (const l of writes) {
          const row = now.find((r) => r.key === l.month && r.categoryId === l.categoryId);
          const data = { amount: l.amount!, source: "generated" as const, planId: plan.id };
          if (row) await tx.budget.update({ where: { id: row.id }, data });
          else await tx.budget.create({ data: { userId, categoryId: l.categoryId, ...ym(l.month), ...data } });
        }
        return { planId: plan.id, written: writes.length, keptManual: preview.lines.filter((l) => l.action === "keep_manual").length, months: preview.months };
      });
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && err.code === "P2002") throw ApiError.conflict("תקציב נוצר במקביל — יש להציג את התצוגה המקדימה מחדש");
      throw err;
    }
  },

  async list(userId: number) {
    const plans = await prisma.budgetPlan.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, basisMonths: true, basisFrom: true, basisTo: true, targetFrom: true, targetTo: true, provisional: true, total: true, _count: { select: { budgets: true } } },
    });
    return plans.map(({ _count, total, ...p }) => ({ ...p, total: decimalToNumber(total), budgetsStillLinked: _count.budgets }));
  },

  async get(userId: number, id: number) {
    const plan = await prisma.budgetPlan.findFirst({ where: { id, userId } });
    if (!plan) throw ApiError.notFound("התוכנית לא נמצאה");
    return { ...plan, total: decimalToNumber(plan.total) };
  },
};
