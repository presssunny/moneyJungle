/**
 * READ-ONLY preview of an outgoing-money correction (M7.3): which existing outgoing bank rows the wording rules would
 * NOT have counted as spending, what each could become, and what that would do to monthly spending — nothing is written,
 * and there is no apply mode in this file. Existing rows keep their meaning until she decides (history is preserved).
 *
 *   npx ts-node -T src/database/outgoingCorrectionDryRun.script.ts <userId>
 *
 * Bank rows, cash flow and balances are unaffected by every proposal: a classification only changes what counts as spending.
 */
import { prisma } from "../config/database";
import { round2 } from "../utils/money.utils";
import { WITHDRAWAL_LABELS, loadWithdrawalDecisions, suggestWithdrawal, type WithdrawalClass } from "../modules/bank/outgoingRules";

const SPENDING = new Set<WithdrawalClass>(["expense", "cash_withdrawal", "transfer_out", "gift"]);

(async () => {
  const userId = Number(process.argv[2]);
  if (!userId) throw new Error("usage: <userId>");
  const [rows, decided] = await Promise.all([
    prisma.bankTransaction.findMany({ where: { userId, type: { not: "deposit" } }, orderBy: { id: "asc" }, select: { id: true, transactionDate: true, amount: true, description: true, lineKind: true, resolution: true, bankAccountId: true, linkedExpenseId: true } }),
    loadWithdrawalDecisions(userId),
  ]);
  const byResolution: Record<string, { count: number; amount: number }> = {};
  for (const r of rows) { const k = r.resolution ?? "null";byResolution[k] = { count: (byResolution[k]?.count ?? 0) + 1, amount: round2((byResolution[k]?.amount ?? 0) + Number(r.amount)) }; }

  // Candidates: ordinary rows counted as spending today whose wording does not prove a purchase, with no decision of hers.
  const groups = new Map<WithdrawalClass, Array<{ id: number; date: string; amount: number; account: number; description: string; reason: string }>>();
  for (const r of rows) {
    if (r.lineKind !== "standard" || r.resolution !== "expense" || decided.has(r.id)) continue;
    const s = suggestWithdrawal(r.description);
    if (s.proven) continue;
    const list = groups.get(s.classification) ?? [];
    list.push({ id: r.id, date: r.transactionDate.toISOString().slice(0, 10), amount: round2(Number(r.amount)), account: r.bankAccountId, description: r.description ?? "", reason: s.reason });
    groups.set(s.classification, list);
  }
  const report = [...groups].map(([proposed, list]) => {
    const amount = round2(list.reduce((s, r) => s + r.amount, 0));
    const monthly: Record<string, number> = {};
    for (const r of list) monthly[r.date.slice(0, 7)] = round2((monthly[r.date.slice(0, 7)] ?? 0) + r.amount);
    return {
      proposed, label: WITHDRAWAL_LABELS[proposed], count: list.length, amount,
      // If confirmed as proposed: spending kinds keep their expense record (spend unchanged, new label); others leave spending.
      spendingImpact: SPENDING.has(proposed) ? 0 : -amount,
      ifLeftPending: -amount,
      monthly, ids: list.map((r) => r.id), rows: list,
    };
  });
  const out = {
    mode: "READ-ONLY — nothing was written",
    outgoingRows: rows.length, outgoingTotal: round2(rows.reduce((s, r) => s + Number(r.amount), 0)),
    byResolution, existingDecisions: decided.size,
    candidates: report.map(({ rows: _rows, ...g }) => g),
    detail: report.flatMap((g) => g.rows.map((r) => ({ ...r, proposed: g.proposed }))),
    cashFlowImpact: 0, balanceImpact: 0,
  };
  console.log(JSON.stringify(out, null, 1));
  await prisma.$disconnect();
})().catch(async (e) => { console.error(e);await prisma.$disconnect();process.exit(1); });
