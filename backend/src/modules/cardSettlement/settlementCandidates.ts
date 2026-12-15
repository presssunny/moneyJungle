import { prisma } from "../../config/database";
import { decimalToNumber } from "../../utils/money.utils";
import { CHARGE_MATCH_DAYS } from "../bank/creditCoverage.service";
import { settlementEngine } from "./settlementEngine.service";

const DAY_MS = 86_400_000;
const month = (d: string) => d.slice(0, 7);

/**
 * C5, read-only: what she would be offered — counts and months only, never amounts, descriptions or digits. Also
 * cross-checks, independently of the engine, that no candidate reuses a cycle the resolver already settled against
 * another bank line.
 */
export async function candidateSummary(userId: number) {
  const { lines } = await settlementEngine.suggestions(userId);
  const settled = await prisma.bankTransaction.findMany({ where: { userId, resolution: "credit_card_settled", linkedExpenseId: null }, select: { id: true, transactionDate: true, amount: true } });
  const reused = lines.flatMap((l) => l.candidates.filter((c) => settled.some((b) => b.id !== l.bankTransactionId
    && Math.abs(b.transactionDate.getTime() - new Date(`${c.chargeDate}T00:00:00.000Z`).getTime()) <= CHARGE_MATCH_DAYS * DAY_MS
    && Math.abs(decimalToNumber(b.amount) - c.total) < 0.005)));
  const exact = lines.filter((l) => l.candidates.length > 0);
  const differingOnly = lines.filter((l) => !l.candidates.length && l.differing.length > 0);
  const reasons: Record<string, number> = {};
  for (const l of lines) for (const u of l.unavailable) reasons[u.reason] = (reasons[u.reason] ?? 0) + 1;
  return {
    lines: lines.length,
    exact: exact.length, exactMonths: exact.map((l) => month(l.date)), contested: exact.filter((l) => l.candidates.some((c) => c.contested)).length,
    /** Lines offering more than one exact cycle — she must choose; never picked for her. */
    ambiguous: exact.filter((l) => l.candidates.length > 1).length,
    /** Sum of the exact lines' bank amounts, in agorot-precise shekels. */
    exactTotal: Math.round(exact.reduce((s, l) => s + Math.abs(l.amount), 0) * 100) / 100,
    differingOnly: differingOnly.length, differingMonths: differingOnly.map((l) => month(l.date)),
    nothingNear: lines.filter((l) => !l.candidates.length && !l.differing.length && !l.unavailable.length).length,
    unavailable: reasons, settledCycleReused: reused.length,
    matches: await prisma.cardSettlementMatch.count({ where: { userId } }),
  };
}
