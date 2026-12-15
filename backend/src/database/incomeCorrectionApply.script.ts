/**
 * Guarded M6 income correction: her decisions on named incoming bank rows, through the same mechanism the UI uses
 * (incomeClassification.classify — decision + history + snapshot, then the resolver).
 *
 *   npx ts-node -T src/database/incomeCorrectionApply.script.ts <plan.json> --apply      (one atomic transaction)
 *   npx ts-node -T src/database/incomeCorrectionApply.script.ts <plan.json> --rehearse   (same, then rolled back)
 *   npx ts-node -T src/database/incomeCorrectionApply.script.ts <plan.json> --verify     (guards only, writes nothing)
 *   npx ts-node -T src/database/incomeCorrectionApply.script.ts <rollback.json> --rollback (targeted undo, guarded)
 *
 * Every group is pinned by explicit ids, owner, amount and current meaning; groups may not overlap; a row linked to a
 * loan stops the run. Credit, loans and accounts are compared as full before/after snapshots (no fixed counts), so the
 * check stays valid as legitimate imports arrive. Any failed invariant rolls the whole correction back. Before the
 * commit, the exact pre-state of the touched rows is written to a rollback file; --rollback restores only those rows,
 * and refuses if any of them changed after the correction.
 */
import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { prisma, withFinancialTransaction } from "../config/database";
import type { Prisma } from "../../generated/prisma/client";
import { round2 } from "../utils/money.utils";
import { DECISION_PREFIX, type DepositClass } from "../modules/bank/incomeRules";
import { incomeClassification } from "../modules/bank/incomeClassification.service";

type Group = { name: string; ids: number[]; from: string; classification: DepositClass; amount: number };
type Plan = { userId: number; m5Imports: number[]; m5Rows: number; groups: Group[]; expect: { deposits: number; incoming: number; incomeAfter: number; pendingFromGroups: number } };
type BankRow = Awaited<ReturnType<typeof prisma.bankTransaction.findMany>>[number];
const RESOLUTION: Record<DepositClass, string> = { income: "income", pending: "income_review", loan_drawdown: "loan_drawdown", interest_refund: "financing_credit", internal_transfer: "internal_transfer", reimbursement: "reimbursement" };
class Rehearsal extends Error {}
const fail = (m: string): never => { throw new Error(`ABORT: ${m}`); };
const sum = (xs: Array<{ amount: unknown }>) => round2(xs.reduce((s, x) => s + Number(x.amount), 0));
// Values compared exactly; only the automatic updatedAt stamp is left out (a no-op write may bump it).
const json = (v: unknown) => JSON.stringify(v, (k, x: unknown) => (k === "updatedAt" ? undefined : x));
const RESTORED = ["resolution", "reconcileStatus", "reconcileNote", "linkedIncomeId", "linkedExpenseId", "linkedLoanId", "categoryId"] as const;
const pick = (t: BankRow) => Object.fromEntries(RESTORED.map((k) => [k, t[k]]));

/** Everything the correction must leave exactly as it was, read one query at a time (one connection in a transaction). */
async function frozen(userId: number) {
  const cards = await prisma.creditCard.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const imports = await prisma.creditImport.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const credit = await prisma.creditTransaction.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const loans = await prisma.loan.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const schedule = await prisma.loanScheduleEntry.findMany({ where: { loan: { userId } }, orderBy: { id: "asc" } });
  const accounts = await prisma.bankAccount.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const others = { incomes: await prisma.income.count({ where: { userId: { not: userId } } }), expenses: await prisma.expense.count({ where: { userId: { not: userId } } }), bank: await prisma.bankTransaction.count({ where: { userId: { not: userId } } }) };
  return { cards, imports, credit, loans, schedule, accounts, others };
}

async function rollback(file: string) {
  const data = JSON.parse(await readFile(file, "utf8")) as { userId: number; rows: Array<{ id: number; before: Record<string, unknown>; after: Record<string, unknown> }>;
    incomes: Prisma.IncomeUncheckedCreateInput[]; expenseIds: number[]; decisionIds: number[] };
  await withFinancialTransaction(data.userId, async () => {
    for (const r of data.rows) {
      const now = await prisma.bankTransaction.findFirst({ where: { id: r.id, userId: data.userId } }) ?? fail(`row ${r.id} missing`);
      if (json(pick(now)) !== json(r.after)) fail(`row ${r.id} changed after the correction — not overwriting her later change`);
    }
    const ex = await prisma.expense.count({ where: { userId: data.userId, id: { in: data.expenseIds } } });
    if (ex !== data.expenseIds.length) fail("a correction expense is missing — not rolling back blindly");
    for (const r of data.rows) await prisma.bankTransaction.update({ where: { id: r.id }, data: { ...r.before, linkedIncomeId: null, linkedExpenseId: null } as unknown as Prisma.BankTransactionUncheckedUpdateInput });
    await prisma.expense.deleteMany({ where: { userId: data.userId, id: { in: data.expenseIds } } });
    await prisma.commitmentDecision.deleteMany({ where: { userId: data.userId, id: { in: data.decisionIds } } });
    for (const i of data.incomes) await prisma.income.create({ data: i });
    for (const r of data.rows) await prisma.bankTransaction.update({ where: { id: r.id }, data: r.before as unknown as Prisma.BankTransactionUncheckedUpdateInput });
  });
  console.log(`ROLLED BACK ${data.rows.length} bank rows, restored ${data.incomes.length} incomes with their ids, removed ${data.expenseIds.length} expenses and ${data.decisionIds.length} decisions`);
}

(async () => {
  const [path, mode] = [process.argv[2], process.argv[3]];
  if (!path || !["--rehearse", "--apply", "--verify", "--rollback"].includes(mode ?? "")) fail("usage: <file> --apply|--rehearse|--verify|--rollback");
  if (mode === "--rollback") { await rollback(path!);await prisma.$disconnect();return; }
  const plan = JSON.parse(await readFile(path!, "utf8")) as Plan;
  const { userId } = plan;

  // 1. Credit lineage: every card row comes from an import of hers; the M5 imports keep their 553 rows.
  const before = await frozen(userId);
  const importOf = new Map(before.imports.map((i) => [i.id, i]));
  const cardIds = new Set(before.cards.map((c) => c.id));
  for (const t of before.credit) {
    if (!importOf.has(t.creditImportId)) fail(`credit row ${t.id}: import ${t.creditImportId} is not hers`);
    if (t.cardId !== null && !cardIds.has(t.cardId)) fail(`credit row ${t.id}: card ${t.cardId} is not hers`);
  }
  const lineage = before.imports.map((i) => ({ id: i.id, file: i.fileName, status: i.status, created: i.createdAt.toISOString().slice(0, 10),
    rows: before.credit.filter((t) => t.creditImportId === i.id).length,
    byCard: Object.fromEntries([...new Set(before.credit.filter((t) => t.creditImportId === i.id).map((t) => t.cardId))].map((c) => [String(c), before.credit.filter((t) => t.creditImportId === i.id && t.cardId === c).length])) }));
  console.log(`CREDIT total=${before.credit.length} cards=${json(before.cards.map((c) => ({ id: c.id, issuer: c.issuer, created: c.createdAt.toISOString().slice(0, 10), rows: before.credit.filter((t) => t.cardId === c.id).length })))}`);
  for (const l of lineage) console.log(`IMPORT ${json(l)}`);
  const m5 = before.credit.filter((t) => plan.m5Imports.includes(t.creditImportId));
  if (m5.length !== plan.m5Rows) fail(`M5 imports ${plan.m5Imports.join("+")} hold ${m5.length} rows, expected ${plan.m5Rows}`);
  const m5Keys = new Set(m5.map((t) => `${t.cardId}|${t.transactionDate.toISOString()}|${t.amount}|${t.businessName}`));
  const extra = before.credit.filter((t) => !plan.m5Imports.includes(t.creditImportId));
  console.log(`M5 rows=${m5.length} byCard=${json(Object.fromEntries([...new Set(m5.map((t) => t.cardId))].map((c) => [String(c), m5.filter((t) => t.cardId === c).length])))}; other rows=${extra.length}, of which same card+date+amount+business as an M5 row=${extra.filter((t) => m5Keys.has(`${t.cardId}|${t.transactionDate.toISOString()}|${t.amount}|${t.businessName}`)).length}`);

  // 2. Bank-row guards, before anything is written.
  const bank = await prisma.bankTransaction.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const incomesBefore = await prisma.income.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const expensesBefore = await prisma.expense.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const decisionsBefore = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: DECISION_PREFIX } } });
  const byId = new Map(bank.map((t) => [t.id, t]));
  const decided = new Map(decisionsBefore.map((d) => [Number(d.eventKey.slice(DECISION_PREFIX.length)), d.decision]));
  const seen = new Set<number>();
  const todo: Group[] = [];
  for (const g of plan.groups) {
    const rows = g.ids.map((id) => byId.get(id) ?? fail(`${g.name}: row ${id} not found for user ${userId}`));
    for (const r of rows) {
      if (seen.has(r.id)) fail(`${g.name}: row ${r.id} is in two groups`);
      seen.add(r.id);
      if (r.type !== "deposit") fail(`${g.name}: row ${r.id} is not a deposit`);
      if (r.linkedLoanId !== null) fail(`${g.name}: row ${r.id} is linked to loan ${r.linkedLoanId} — needs her decision first`);
    }
    if (sum(rows) !== g.amount) fail(`${g.name}: amount ${sum(rows)} != ${g.amount}`);
    if (rows.every((r) => r.resolution === RESOLUTION[g.classification] && decided.get(r.id) === g.classification)) { console.log(`SKIP ${g.name}: already applied`);continue; }
    for (const r of rows) {
      if (r.resolution !== g.from) fail(`${g.name}: row ${r.id} is ${r.resolution}, expected ${g.from} — changed since the dry run`);
      if (decided.has(r.id)) fail(`${g.name}: row ${r.id} already carries a decision`);
      if (g.from === "income") {
        const inc = incomesBefore.find((i) => i.id === r.linkedIncomeId) ?? fail(`${g.name}: row ${r.id} has no linked income`);
        if (round2(Number(inc.amount)) !== round2(Number(r.amount))) fail(`${g.name}: linked income ${inc.id} amount differs from row ${r.id}`);
      }
    }
    todo.push(g);
  }
  for (const g of todo.filter((x) => x.classification === "loan_drawdown")) for (const id of g.ids) {
    const r = byId.get(id)!;
    const proof = await prisma.creditTransaction.findFirst({ where: { userId, transactionType: "loan_proceeds", amount: -Number(r.amount), chargeDate: r.transactionDate } });
    if (!proof) fail(`${g.name}: no card loan-proceeds row of ${r.amount} charged ${r.transactionDate.toISOString().slice(0, 10)}`);
    console.log(`EVIDENCE ${g.name}: bank ${id} = card loan_proceeds ${proof!.id} (${Number(proof!.amount)}, charged ${proof!.chargeDate?.toISOString().slice(0, 10)})`);
  }
  const deposits = (rows: BankRow[]) => rows.filter((t) => t.type === "deposit");
  const byResolution = (rows: BankRow[]) => { const m: Record<string, { n: number; s: number }> = {};deposits(rows).forEach((t) => { const k = t.resolution ?? "null";m[k] = { n: (m[k]?.n ?? 0) + 1, s: round2((m[k]?.s ?? 0) + Number(t.amount)) }; });return m; };
  console.log(`BEFORE deposits=${deposits(bank).length}/${sum(deposits(bank))} incomes=${incomesBefore.length}/${sum(incomesBefore)} expenses=${expensesBefore.length}/${sum(expensesBefore)} decisions=${decisionsBefore.length} byResolution=${json(byResolution(bank))}`);
  if (!todo.length) { console.log("NOTHING TO DO — every group already applied");await prisma.$disconnect();return; }
  if (mode === "--verify") { console.log(`VERIFY OK — ${todo.length} groups would be applied; nothing written`);await prisma.$disconnect();return; }

  const planned = new Set(plan.groups.flatMap((g) => g.ids));
  const rollbackFile = `${homedir()}/finance-db/backups/m6-correction-rollback-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  try {
    await withFinancialTransaction(userId, async () => {
      for (const g of todo) {
        const r = await incomeClassification.classify(userId, { ids: g.ids, classification: g.classification, note: `M6 correction: ${g.name}`, confirm: true });
        console.log(`GROUP ${g.name}: ${g.ids.length} rows -> ${g.classification} (resolver changed ${r.changed})`);
      }
      // 3. Invariants — any failure throws and rolls the whole correction back.
      const after = await frozen(userId);
      for (const k of ["cards", "imports", "credit", "loans", "schedule", "accounts", "others"] as const) if (json(after[k]) !== json(before[k])) fail(`${k} changed`);
      const bankAfter = await prisma.bankTransaction.findMany({ where: { userId }, orderBy: { id: "asc" } });
      const afterById = new Map(bankAfter.map((t) => [t.id, t]));
      if (bankAfter.length !== bank.length) fail("bank row count changed");
      const keyOf = (t: BankRow) => json([t.resolution, t.linkedIncomeId, t.linkedExpenseId, t.linkedLoanId, t.amount, t.transactionDate, t.bankAccountId, t.description]);
      const moved = bank.filter((t) => !planned.has(t.id) && keyOf(t) !== keyOf(afterById.get(t.id)!)).map((t) => t.id);
      if (moved.length) fail(`rows outside the plan changed: ${moved.slice(0, 20).join(",")}`);
      for (const g of plan.groups) for (const id of g.ids) {
        const [b, a] = [byId.get(id)!, afterById.get(id)!];
        if (a.resolution !== RESOLUTION[g.classification]) fail(`row ${id} ended ${a.resolution}`);
        if (json([a.amount, a.transactionDate, a.bankAccountId, a.description]) !== json([b.amount, b.transactionDate, b.bankAccountId, b.description])) fail(`row ${id} identity changed`);
        if (a.linkedLoanId !== null) fail(`row ${id} got a loan link`);
        if (g.classification !== "interest_refund" && a.linkedExpenseId !== null) fail(`row ${id} got an expense`);
        if (a.linkedIncomeId !== null) fail(`row ${id} still counts as income`);
      }
      const incomesAfter = await prisma.income.findMany({ where: { userId }, orderBy: { id: "asc" } });
      const expensesAfter = await prisma.expense.findMany({ where: { userId }, orderBy: { id: "asc" } });
      const removedIncomes = incomesBefore.filter((b) => !incomesAfter.some((i) => i.id === b.id));
      const expectedRemoved = new Set(plan.groups.flatMap((g) => g.ids).map((id) => byId.get(id)!.linkedIncomeId).filter((x): x is number => x !== null));
      if (removedIncomes.length !== expectedRemoved.size || removedIncomes.some((i) => !expectedRemoved.has(i.id))) fail("removed incomes are not exactly those of the planned rows");
      if (incomesAfter.length !== incomesBefore.length - removedIncomes.length) fail("an income was added");
      if (json(incomesAfter) !== json(incomesBefore.filter((b) => !expectedRemoved.has(b.id)))) fail("a remaining income changed");
      const newExpenses = expensesAfter.filter((e) => !expensesBefore.some((b) => b.id === e.id));
      if (expensesAfter.length !== expensesBefore.length + newExpenses.length) fail("an expense disappeared");
      if (json(expensesAfter.filter((e) => expensesBefore.some((b) => b.id === e.id))) !== json(expensesBefore)) fail("an existing expense changed");
      const refundRows = plan.groups.filter((g) => g.classification === "interest_refund").flatMap((g) => g.ids);
      if (newExpenses.length !== refundRows.length || newExpenses.some((e) => !refundRows.some((id) => afterById.get(id)!.linkedExpenseId === e.id && Number(e.amount) === -Number(byId.get(id)!.amount)))) fail(`new expenses ${json(newExpenses.map((e) => [e.id, Number(e.amount)]))} are not exactly the refunds' financing credits`);
      const linkCount = (field: "linkedIncomeId" | "linkedExpenseId") => { const ids = bankAfter.map((t) => t[field]).filter((x) => x !== null);return ids.length === new Set(ids).size; };
      if (!linkCount("linkedIncomeId") || !linkCount("linkedExpenseId")) fail("an income or expense is linked to two bank rows");
      if (deposits(bankAfter).length !== plan.expect.deposits || sum(deposits(bankAfter)) !== plan.expect.incoming) fail("incoming cash flow changed");
      if (sum(incomesAfter) !== plan.expect.incomeAfter) fail(`income ${sum(incomesAfter)} != ${plan.expect.incomeAfter}`);
      const pending = sum(deposits(bankAfter).filter((t) => planned.has(t.id) && t.resolution === "income_review"));
      if (pending !== plan.expect.pendingFromGroups) fail(`pending ${pending} != ${plan.expect.pendingFromGroups}`);
      const res = byResolution(bankAfter);
      if (round2(Object.values(res).reduce((s, v) => s + v.s, 0)) !== plan.expect.incoming) fail("incoming classifications do not add up");
      if (round2(res.income?.s ?? 0) !== round2(sum(incomesAfter.filter((i) => bankAfter.some((t) => t.linkedIncomeId === i.id))) )) fail("income bucket != linked income records");
      const overview = await incomeClassification.overview(userId, {});
      const visible = overview.rows.filter((r) => planned.has(r.id) && r.bucket === "pending").length;
      const pendingIds = plan.groups.filter((g) => g.classification === "pending").flatMap((g) => g.ids).length;
      if (visible !== pendingIds) fail(`only ${visible}/${pendingIds} pending rows are visible in the incoming panel`);
      const decisionsAfter = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: DECISION_PREFIX } } });
      const newDecisions = decisionsAfter.filter((d) => !decisionsBefore.some((b) => b.id === d.id));
      if (newDecisions.length !== planned.size || newDecisions.some((d) => !Array.isArray(d.history) || !(d.history as unknown[]).length)) fail("decisions or their history are not one per row");
      console.log(`AFTER deposits=${deposits(bankAfter).length}/${sum(deposits(bankAfter))} incomes=${incomesAfter.length}/${sum(incomesAfter)} expenses=${expensesAfter.length}/${sum(expensesAfter)} new=${json(newExpenses.map((e) => [e.id, Number(e.amount)]))} decisions+${newDecisions.length} pendingFromGroups=${pending} visiblePending=${visible}`);
      console.log(`AFTER byResolution=${json(res)}`);
      console.log("INVARIANTS OK — credit, cards, imports, loans, schedule, accounts, other users and unplanned rows identical");
      // 4. Targeted rollback data, written before the commit; a failed write rolls the correction back.
      const rows = [...planned].map((id) => ({ id, before: pick(byId.get(id)!), after: pick(afterById.get(id)!) }));
      const incomes = removedIncomes.map((i) => ({ id: i.id, userId: i.userId, amount: i.amount.toString(), type: i.type, description: i.description, incomeDate: i.incomeDate, isRecurring: i.isRecurring, source: i.source, categoryId: i.categoryId, createdAt: i.createdAt }));
      if (mode === "--apply") {
        await writeFile(rollbackFile, json({ userId, rows, incomes, expenseIds: newExpenses.map((e) => e.id), decisionIds: newDecisions.map((d) => d.id) }), { mode: 0o600 });
        console.log(`ROLLBACK FILE ${rollbackFile} (rows ${rows.length}, incomes ${incomes.length}, expenses ${newExpenses.length}, decisions ${newDecisions.length})`);
      }
      if (mode === "--rehearse") throw new Rehearsal("rehearsal");
    });
    console.log("COMMITTED — one transaction");
  } catch (e) {
    if (e instanceof Rehearsal) console.log("REHEARSAL OK — everything rolled back, nothing written");
    else { console.log("ROLLED BACK — nothing was committed");throw e; }
  }
  await prisma.$disconnect();
})().catch(async (e) => { console.error(e instanceof Error ? e.message : e);process.exitCode = 1;await prisma.$disconnect(); });
