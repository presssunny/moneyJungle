import { orderRules, reapplyMoves, ruleMatches, winningRule, type MockState } from "../state/mockServer";
import type { Rule, RuleConflict, RuleView, Txn } from "./types";

const ruleable = (t: Txn): boolean => t.direction !== "transfer" && !t.exclude;

export function ruleViews(s: MockState): RuleView[] {
  const conflicts = ruleConflicts(s);
  return orderRules(s.rules).map((rule): RuleView => {
    const matches = s.txns.filter((t) => ruleable(t) && ruleMatches(rule, t.desc));
    return {
      rule,
      categoryName: s.categories.find((c) => c.id === rule.categoryId)?.name ?? "קטגוריה שנמחקה",
      merchants: [...new Set(matches.map((t) => t.desc))],
      matches,
      conflictWith: conflicts.filter((c) => c.rules.some((r) => r.id === rule.id)).map((c) => c.merchant),
    };
  });
}

/** Merchants that two or more rules match with different categories; the winner follows the product's rule order. */
export function ruleConflicts(s: MockState, rules: Rule[] = s.rules): RuleConflict[] {
  const out: RuleConflict[] = [];
  for (const merchant of new Set(s.txns.filter(ruleable).map((t) => t.desc))) {
    const hits = rules.filter((r) => ruleMatches(r, merchant));
    const winner = winningRule(rules, merchant);
    if (winner && new Set(hits.map((h) => h.categoryId)).size > 1) out.push({ merchant, rules: hits, winner });
  }
  return out;
}

export function rulePreview(s: MockState, draft: Rule): { matching: number; willChange: number; manualKept: number; conflicts: RuleConflict[] } {
  const matches = s.txns.filter((t) => ruleable(t) && ruleMatches(draft, t.desc));
  const withDraft = [...s.rules, draft];
  const changing = new Set(reapplyMoves(s, withDraft).map((m) => m.txnId));
  return {
    matching: matches.length,
    willChange: matches.filter((t) => changing.has(t.id)).length,
    manualKept: matches.filter((t) => t.assign === "ידני" && t.category !== draft.categoryId).length,
    conflicts: ruleConflicts(s, withDraft).filter((c) => c.rules.some((r) => r.id === draft.id)),
  };
}
