/**
 * READ-ONLY M7.4 preview: each loan's installments against the bank repayments that could prove them, through the same
 * overview the UI shows. Nothing is written — there is no apply mode; every match needs her confirmation in the app.
 *
 *   npx ts-node -T src/database/loanReconciliationPreview.script.ts <userId> [asOf YYYY-MM-DD]
 */
import { prisma } from "../config/database";
import { round2 } from "../utils/money.utils";
import { loanReconciliation } from "../modules/loans/loanReconciliation.service";

(async () => {
  const userId = Number(process.argv[2]);
  if (!userId) throw new Error("usage: <userId> [asOf]");
  const v = await loanReconciliation.overview(userId, process.argv[3] ? { asOf: process.argv[3] } : {});
  const sum = (xs: Array<{ amount: number }>) => round2(xs.reduce((s, x) => s + x.amount, 0));
  console.log(`ASOF ${v.asOf} loans=${v.loans.length}`);
  for (const l of v.loans) {
    const due = l.installments.filter((x) => x.status !== "scheduled");
    console.log(`LOAN ${l.loanId} "${l.name}" no=${l.loanNumber ?? "-"} evidence=${l.evidenceAvailable} reported=${l.reportedBalance} opening=${l.scheduleOpening} verified=${l.verifiedOutstanding} counts=${JSON.stringify(l.counts)}`);
    console.log(`  next=${JSON.stringify(l.nextScheduled)} distinctTotals=${new Set(l.installments.map((x) => x.total)).size}`);
    for (const x of due) console.log(`  #${x.number} ${x.date} total=${x.total} (p ${x.principal} / i ${x.interest}) status=${x.status} proposal=${x.proposal ? `${x.proposal.bankTransactionIds.join("+")}=${x.proposal.amount}` : "-"} ambiguous=${x.ambiguous}`);
    console.log(`  fees=${l.fees.length}/${sum(l.fees)} interestRefunds=${l.interestRefunds.length}/${sum(l.interestRefunds)}`);
  }
  const by = (xs: typeof v.unmatchedBank) => JSON.stringify(Object.entries(xs.reduce<Record<string, [number, number]>>((m, t) => { const k = `${t.lineKind}/${t.resolution}/ref:${t.loanRef ?? "-"}`;const c = m[k] ?? [0, 0];m[k] = [c[0] + 1, round2(c[1] + t.amount)];return m; }, {})));
  console.log(`UNMATCHED BANK REPAYMENTS ${v.unmatchedBank.length}/${sum(v.unmatchedBank)} ${by(v.unmatchedBank)}`);
  console.log(`UNATTRIBUTED fees=${v.unattributedFees.length}/${sum(v.unattributedFees)} interestRefunds=${v.unattributedInterestRefunds.length}/${sum(v.unattributedInterestRefunds)}`);
  console.log(`90,000 deposit offered for matching: ${v.unmatchedBank.some((t) => t.amount === 90000) || v.loans.some((l) => l.installments.some((x) => x.proposal?.amount === 90000)) ? "YES — BUG" : "no"}`);
  await prisma.$disconnect();
})().catch(async (e) => { console.error(e);process.exitCode = 1;await prisma.$disconnect(); });
