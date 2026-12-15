import { prisma } from "../../config/database";
import { normalizePayee } from "../bank/statementCommitments.detector";

/**
 * The merchant a row names, as rules compare it: digits, spaces and punctuation dropped, case folded — so
 * "שופרסל דיל 123" and "שופרסל-דיל" are one merchant, while "שופרסל דיל" and "שופרסל אקספרס" stay two (M7.5b).
 */
export function merchantKey(text: string | null | undefined): string {
  return normalizePayee(text ?? "").toLowerCase();
}

export interface RuleLike { id?: number; userId: number | null; keyword: string; matchType?: "contains" | "exact" | null; categoryId: number }

/**
 * Precedence: her rules before system rules; within each, an exact merchant rule before a "contains" rule, and a
 * longer keyword before a shorter one — so the most specific rule wins, never whichever was stored first.
 */
export function orderRules<T extends RuleLike>(rules: T[]): T[] {
  const rank = (r: T) => (r.userId !== null ? 0 : 2) + (r.matchType === "exact" ? 0 : 1);
  return [...rules].sort((a, b) => rank(a) - rank(b) || b.keyword.length - a.keyword.length || (a.id ?? 0) - (b.id ?? 0));
}

export function ruleMatches(rule: RuleLike, text: string): boolean {
  if (rule.matchType === "exact") { const key = merchantKey(rule.keyword);return key.length > 0 && key === merchantKey(text); }
  return text.toLowerCase().includes(rule.keyword.toLowerCase());
}

/** The rule that would categorize this text now, or null. */
export function matchRule<T extends RuleLike>(ordered: T[], text: string): T | null {
  return ordered.find((rule) => ruleMatches(rule, text)) ?? null;
}

export async function loadRules(userId: number) {
  return orderRules(await prisma.categoryRule.findMany({ where: { OR: [{ userId }, { userId: null }] } }));
}

/**
 * Shared auto-categorization used by every importer (credit, bank, Excel) and the bank resolver.
 * One matcher from the user's category rules, so the categorization logic lives in ONE place.
 */
export async function buildRuleCategorizer(userId: number): Promise<(text: string) => number | null> {
  const ordered = await loadRules(userId);
  return (text: string): number | null => matchRule(ordered, text)?.categoryId ?? null;
}
