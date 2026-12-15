/**
 * READ-ONLY dry run of an income correction (M6): what her proposed decisions on incoming bank rows would change in
 * monthly income, expenses, financing, debt and cash flow — before anything is written.
 *
 *   npx ts-node -T src/database/incomeCorrectionDryRun.script.ts <userId> <plan.json>
 *
 * plan.json: { "groups": [{ "name", "match": { "description": "<regex>", "amount"?: n, "type"?: "deposit" },
 *                           "classification": "income|pending|loan_drawdown|interest_refund|internal_transfer|reimbursement",
 *                           "incomeType"?, "expect": { "count": n, "amount": n } }] }
 * Each group must match exactly its expected rows and total, or the run stops: a decision is never applied to rows
 * nobody looked at. Nothing is written — there is no apply mode in this file.
 */
import { readFile } from "node:fs/promises";
import { prisma } from "../config/database";
import { round2 } from "../utils/money.utils";
import { DEPOSIT_CLASSES, type DepositClass } from "../modules/bank/incomeRules";

type Group = { name: string; match: { description: string; amount?: number }; classification: DepositClass; incomeType?: string; expect: { count: number; amount: number } };
const RESOLUTION_OF: Record<DepositClass, string> = { income: "income", pending: "income_review", loan_drawdown: "loan_drawdown", interest_refund: "financing_credit", internal_transfer: "internal_transfer", reimbursement: "reimbursement" };
const fail = (m: string): never => { throw new Error(`ABORT: ${m}`); };
const month = (d: Date) => d.toISOString().slice(0, 7);
const add = (m: Record<string, number>, k: string, v: number) => { m[k] = round2((m[k] ?? 0) + v); };

(async () => {
  const userId = Number(process.argv[2]);const planPath = process.argv[3];
  if (!userId || !planPath) fail("usage: <userId> <plan.json>");
  const plan = JSON.parse(await readFile(planPath!, "utf8")) as { groups: Group[] };
  const deposits = await prisma.bankTransaction.findMany({ where: { userId, type: "deposit" }, orderBy: { id: "asc" } });
  const incomes = await prisma.income.findMany({ where: { userId } });
  const incomeById = new Map(incomes.map((i) => [i.id, i]));
  const taken = new Set<number>();
  const changes: Array<{ group: string; id: number; date: string; amount: number; from: string | null; to: string; incomeAmount: number }> = [];
  for (const g of plan.groups) {
    if (!(DEPOSIT_CLASSES as readonly string[]).includes(g.classification)) fail(`${g.name}: unknown classification`);
    const re = new RegExp(g.match.description);
    const rows = deposits.filter((t) => re.test(t.description ?? "") && (g.match.amount === undefined || round2(Number(t.amount)) === g.match.amount));
    const sum = round2(rows.reduce((s, t) => s + Number(t.amount), 0));
    if (rows.length !== g.expect.count || sum !== g.expect.amount) fail(`${g.name}: matched ${rows.length} rows / ${sum}, expected ${g.expect.count} / ${g.expect.amount}`);
    for (const t of rows) {
      if (taken.has(t.id)) fail(`${g.name}: row ${t.id} is already in another group`);
      taken.add(t.id);
      const income = t.linkedIncomeId ? incomeById.get(t.linkedIncomeId) : undefined;
      if (t.linkedIncomeId && !income) fail(`row ${t.id}: linked income ${t.linkedIncomeId} missing`);
      changes.push({ group: g.name, id: t.id, date: t.transactionDate.toISOString().slice(0, 10), amount: round2(Number(t.amount)), from: t.resolution, to: RESOLUTION_OF[g.classification], incomeAmount: income ? round2(Number(income.amount)) : 0 });
    }
  }

  // Effects, from the same rules the resolver applies: income records follow "income"; an interest refund becomes a
  // negative financing expense; loan money and transfers are in no income or expense figure. Bank rows never change.
  const incomeBefore: Record<string, number> = {}, incomeAfter: Record<string, number> = {}, expenseDelta: Record<string, number> = {};
  incomes.forEach((i) => { add(incomeBefore, month(i.incomeDate), Number(i.amount));add(incomeAfter, month(i.incomeDate), Number(i.amount)); });
  const delta = { incomeRemoved: 0, incomeAdded: 0, financingCredit: 0, debtReductionRemoved: 0, loanDrawdownAdded: 0, pendingAdded: 0, transferAdded: 0, reimbursementAdded: 0 };
  for (const c of changes) {
    const m = c.date.slice(0, 7);
    if (c.from === c.to) continue;
    if (c.from === "income" && c.to !== "income") { add(incomeAfter, m, -c.incomeAmount);delta.incomeRemoved = round2(delta.incomeRemoved + c.incomeAmount); }
    if (c.to === "income" && c.from !== "income") { add(incomeAfter, m, c.amount);delta.incomeAdded = round2(delta.incomeAdded + c.amount); }
    if (c.to === "financing_credit") { add(expenseDelta, m, -c.amount);delta.financingCredit = round2(delta.financingCredit + c.amount); }
    if (c.from === "debt_reduction") delta.debtReductionRemoved = round2(delta.debtReductionRemoved + c.amount);
    if (c.to === "loan_drawdown") delta.loanDrawdownAdded = round2(delta.loanDrawdownAdded + c.amount);
    if (c.to === "income_review") delta.pendingAdded = round2(delta.pendingAdded + c.amount);
    if (c.to === "internal_transfer") delta.transferAdded = round2(delta.transferAdded + c.amount);
    if (c.to === "reimbursement") delta.reimbursementAdded = round2(delta.reimbursementAdded + c.amount);
  }
  const months = [...new Set([...Object.keys(incomeBefore), ...Object.keys(expenseDelta)])].sort();
  const total = (m: Record<string, number>) => round2(Object.values(m).reduce((s, v) => s + v, 0));
  const deposited = round2(deposits.reduce((s, t) => s + Number(t.amount), 0));

  console.log(`deposits=${deposits.length} total=${deposited} incomes=${incomes.length} incomeTotal=${total(incomeBefore)} unchanged rows not in plan=${deposits.length - taken.size}`);
  for (const g of plan.groups) {
    const list = changes.filter((c) => c.group === g.name);
    console.log(`GROUP ${g.name}: ${list.length} rows ${round2(list.reduce((s, c) => s + c.amount, 0))} -> ${RESOLUTION_OF[g.classification]} (from ${[...new Set(list.map((c) => c.from))].join(",")}) ids=${list.map((c) => c.id).join(",")}`);
  }
  console.log("MONTH | income before -> after | expense delta (financing)");
  for (const m of months) console.log(`${m} | ${incomeBefore[m] ?? 0} -> ${incomeAfter[m] ?? 0} | ${expenseDelta[m] ?? 0}`);
  console.log(`TOTAL income ${total(incomeBefore)} -> ${total(incomeAfter)} (removed ${delta.incomeRemoved}, added ${delta.incomeAdded})`);
  console.log(`effects ${JSON.stringify(delta)}`);
  console.log(`cash flow: bank rows, dates, amounts and balances unchanged — deposits stay ${deposits.length} / ${deposited}`);

  // Evidence the loan groups need before approval, read from her own records.
  const loans = await prisma.loan.findMany({ where: { userId }, select: { id: true, loanName: true, loanNumber: true, originalAmount: true, startDate: true } });
  console.log(`loans ${JSON.stringify(loans.map((l) => [l.id, l.loanName, l.loanNumber, l.originalAmount === null ? null : Number(l.originalAmount), l.startDate?.toISOString().slice(0, 10) ?? null]))}`);
  const cardLoan = await prisma.creditTransaction.findMany({ where: { userId, transactionType: "loan_proceeds" }, select: { id: true, amount: true, transactionDate: true, chargeDate: true, businessName: true } });
  console.log(`card loan proceeds ${JSON.stringify(cardLoan.map((c) => [c.id, Number(c.amount), c.transactionDate.toISOString().slice(0, 10), c.chargeDate?.toISOString().slice(0, 10) ?? null]))}`);
  // Evidence per row: date and account; for a proposed internal transfer, the opposite leg in another account of hers.
  const accounts = await prisma.bankAccount.findMany({ where: { userId }, select: { id: true, bankName: true, accountName: true } });
  console.log(`accounts ${JSON.stringify(accounts.map((a) => [a.id, a.bankName, a.accountName]))}`);
  for (const c of changes) {
    const t = deposits.find((d) => d.id === c.id)!;
    let leg = "";
    if (c.to === "internal_transfer") {
      const day = 864e5, legs = await prisma.bankTransaction.findMany({ where: { userId, type: { not: "deposit" }, bankAccountId: { not: t.bankAccountId }, amount: t.amount, transactionDate: { gte: new Date(t.transactionDate.getTime() - 3 * day), lte: new Date(t.transactionDate.getTime() + 3 * day) } }, select: { id: true, bankAccountId: true } });
      leg = ` opposite-leg=${legs.length ? JSON.stringify(legs) : "NONE"}`;
    }
    console.log(`ROW ${c.group} | ${c.id} | ${c.date} | acct ${t.bankAccountId} | ${c.amount} | ${(t.description ?? "").slice(0, 40)}${leg}`);
  }
  // Baseline by current meaning, and the outgoing rows the next phase must not assume are spending.
  const byResolution: Record<string, { n: number; s: number }> = {};
  deposits.forEach((t) => { const k = t.resolution ?? "null";byResolution[k] = { n: (byResolution[k]?.n ?? 0) + 1, s: round2((byResolution[k]?.s ?? 0) + Number(t.amount)) }; });
  console.log(`deposits by resolution ${JSON.stringify(byResolution)}`);
  const out = await prisma.bankTransaction.findMany({ where: { userId, type: { not: "deposit" }, resolution: "expense" }, select: { amount: true, description: true } });
  const kind = (d: string) => /כספומט|מזומן|סניפומט|משיכ/.test(d) ? "cash" : /העבר|העב\.|ביט|פייבוקס|paybox|bit/i.test(d) ? "transfer" : "other";
  const outByKind: Record<string, { n: number; s: number }> = {};
  out.forEach((t) => { const k = kind(t.description ?? "");outByKind[k] = { n: (outByKind[k]?.n ?? 0) + 1, s: round2((outByKind[k]?.s ?? 0) + Number(t.amount)) }; });
  console.log(`outgoing rows counted as spending, by wording ${JSON.stringify(outByKind)}`);
  console.log("DRY RUN ONLY — nothing was written");
  await prisma.$disconnect();
})().catch(async (e) => { console.error(e instanceof Error ? e.message : e);process.exitCode = 1;await prisma.$disconnect(); });
