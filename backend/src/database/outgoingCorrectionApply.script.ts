/**
 * Guarded M7.3 outgoing correction: her decisions on named outgoing bank rows (cash → cash_withdrawal; cheques and
 * transfers → pending). Targeted writes only — the same decision record, bank-row meaning and expense removal the
 * resolver derives from such a decision — so no unrelated row is touched by an unrestricted resolver pass.
 *
 *   npx ts-node -T src/database/outgoingCorrectionApply.script.ts <plan.json> --verify    (guards only, writes nothing)
 *   npx ts-node -T src/database/outgoingCorrectionApply.script.ts <plan.json> --rehearse  (everything, then ALWAYS rolled back)
 *   npx ts-node -T src/database/outgoingCorrectionApply.script.ts <plan.json> --apply     (one atomic transaction)
 *   npx ts-node -T src/database/outgoingCorrectionApply.script.ts <rollback.json> --rollback (targeted undo, guarded)
 *
 * Every row is pinned by id, owner, amount, wording and current meaning; groups may not overlap; excluded ids may not
 * appear. Credit, loans, accounts, categories, incomes, M6 decisions and other users are compared as full before/after
 * snapshots. The removed expenses are kept whole (original ids, categories, metadata) in the rollback data, written
 * before the commit. Re-running after an apply is a no-op.
 */
import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { prisma, withFinancialTransaction } from "../config/database";
import type { Prisma } from "../../generated/prisma/client";
import { round2 } from "../utils/money.utils";
import { fingerprint } from "../modules/journey/journey.utils";
import { reconciliationService } from "../modules/bank/reconciliation.service";
import { outgoingClassification } from "../modules/bank/outgoingClassification.service";
import { WITHDRAWAL_LABELS, WITHDRAWAL_PREFIX, loadCashAllocations } from "../modules/bank/outgoingRules";

type Group = { name: string; classification: "cash_withdrawal" | "pending"; describes: string; amount: number; ids: number[] };
type Plan = { userId: number; excluded: number[]; groups: Group[]; expect: { spendingReduction: number; pendingCount: number; pendingAmount: number; deletedExpenses: number } };
type BankRow = Awaited<ReturnType<typeof prisma.bankTransaction.findMany>>[number];
type ExpenseRow = Awaited<ReturnType<typeof prisma.expense.findMany>>[number];
const RESOLUTION = { cash_withdrawal: "cash_withdrawal", pending: "outgoing_review" } as const;
const STATUS = { cash_withdrawal: "done", pending: "pending" } as const;
const SPENDING = new Set(["expense", "cash_withdrawal", "transfer_out", "gift"]);
class Rehearsal extends Error {}
const fail = (m: string): never => { throw new Error(`ABORT: ${m}`); };
const sum = (xs: Array<{ amount: unknown }>) => round2(xs.reduce((s, x) => s + Number(x.amount), 0));
const json = (v: unknown) => JSON.stringify(v, (k, x: unknown) => (k === "updatedAt" ? undefined : x));
const day = (d: Date) => d.toISOString().slice(0, 10);
const noteFor = (c: Group["classification"]) => `סווג על ידי המשתמשת: ${WITHDRAWAL_LABELS[c]}`;

/** Everything the correction must leave exactly as it was. One query at a time (one connection inside a transaction). */
async function frozen(userId: number) {
  return {
    cards: await prisma.creditCard.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    imports: await prisma.creditImport.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    credit: await prisma.creditTransaction.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    loans: await prisma.loan.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    schedule: await prisma.loanScheduleEntry.findMany({ where: { loan: { userId } }, orderBy: { id: "asc" } }),
    accounts: await prisma.bankAccount.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    statements: await prisma.bankStatementImport.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    categories: await prisma.category.findMany({ where: { OR: [{ userId }, { userId: null }] }, orderBy: { id: "asc" } }),
    incomes: await prisma.income.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    otherDecisions: await prisma.commitmentDecision.findMany({ where: { userId, NOT: { eventKey: { startsWith: WITHDRAWAL_PREFIX } } }, orderBy: { id: "asc" } }),
    others: { incomes: await prisma.income.count({ where: { userId: { not: userId } } }), expenses: await prisma.expense.count({ where: { userId: { not: userId } } }),
      bank: await prisma.bankTransaction.count({ where: { userId: { not: userId } } }), decisions: await prisma.commitmentDecision.count({ where: { userId: { not: userId } } }) },
  };
}
/** The full state, for proving a rollback restored it exactly (updatedAt included). */
async function fullState(userId: number) {
  return JSON.stringify({ ...(await frozen(userId)), bank: await prisma.bankTransaction.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    expenses: await prisma.expense.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    withdrawalDecisions: await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: WITHDRAWAL_PREFIX } }, orderBy: { id: "asc" } }) });
}
const spendingOf = (bank: BankRow[]) => sum(bank.filter((t) => t.type !== "deposit" && SPENDING.has(t.resolution ?? "")));

type RollbackData = { userId: number; rows: Array<{ id: number; before: { resolution: string | null; reconcileStatus: string; reconcileNote: string | null; linkedExpenseId: number | null }; after: { resolution: string | null; linkedExpenseId: number | null } }>;
  expenses: Prisma.ExpenseUncheckedCreateInput[]; decisionIds: number[] };

async function rollback(file: string) {
  const data: RollbackData = JSON.parse(await readFile(file, "utf8"));
  await withFinancialTransaction(data.userId, async () => {
    for (const r of data.rows) {
      const now = await prisma.bankTransaction.findFirst({ where: { id: r.id, userId: data.userId } }) ?? fail(`row ${r.id} missing`);
      if (now.resolution !== r.after.resolution || now.linkedExpenseId !== r.after.linkedExpenseId) fail(`row ${r.id} changed after the correction — not overwriting her later change`);
    }
    if (await prisma.expense.count({ where: { id: { in: data.expenses.map((e) => Number(e.id)) } } })) fail("an original expense id is already in use");
    for (const e of data.expenses) await prisma.expense.create({ data: e });
    for (const r of data.rows) await prisma.bankTransaction.update({ where: { id: r.id }, data: r.before });
    await prisma.commitmentDecision.deleteMany({ where: { userId: data.userId, id: { in: data.decisionIds } } });
  });
  console.log(`ROLLED BACK ${data.rows.length} bank rows, restored ${data.expenses.length} expenses with their ids, removed ${data.decisionIds.length} decisions`);
}

(async () => {
  const [path, mode] = [process.argv[2], process.argv[3]];
  if (!path || !["--rehearse", "--apply", "--verify", "--rollback"].includes(mode ?? "")) fail("usage: <file> --apply|--rehearse|--verify|--rollback");
  if (mode === "--rollback") { await rollback(path!);await prisma.$disconnect();return; }
  const plan: Plan = JSON.parse(await readFile(path!, "utf8"));
  const { userId } = plan;

  // 1. Guards, before anything is written.
  const bank = await prisma.bankTransaction.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const expensesBefore = await prisma.expense.findMany({ where: { userId }, orderBy: { id: "asc" } });
  const decisions = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: WITHDRAWAL_PREFIX } } });
  const byId = new Map(bank.map((t) => [t.id, t]));
  const expenseById = new Map(expensesBefore.map((e) => [e.id, e]));
  const decided = new Map(decisions.map((d) => [Number(d.eventKey.slice(WITHDRAWAL_PREFIX.length)), d.decision]));
  const seen = new Set<number>();
  const todo: Group[] = [];
  // Every check runs on every row; all failures are reported together, and any failure stops before a transaction opens.
  const problems: string[] = [];
  const bad = (m: string) => { problems.push(m); };
  for (const g of plan.groups) {
    const rows = g.ids.flatMap((id) => { const r = byId.get(id);if (!r) bad(`${g.name}: row ${id} not found for user ${userId}`);return r ? [r] : []; });
    const words = new RegExp(g.describes);
    for (const r of rows) {
      if (seen.has(r.id)) bad(`${g.name}: row ${r.id} is in two groups`);
      if (plan.excluded.includes(r.id)) bad(`${g.name}: row ${r.id} is excluded until its purpose is verified`);
      seen.add(r.id);
      if (r.type === "deposit" || r.lineKind !== "standard") bad(`${g.name}: row ${r.id} is not an ordinary withdrawal`);
      if (!words.test(r.description ?? "")) bad(`${g.name}: row ${r.id} wording "${r.description}" does not match /${g.describes}/`);
      if (r.linkedLoanId !== null || r.linkedIncomeId !== null) bad(`${g.name}: row ${r.id} carries a loan or income link`);
    }
    if (rows.length === g.ids.length && sum(rows) !== g.amount) bad(`${g.name}: amount ${sum(rows)} != ${g.amount}`);
    if (rows.length === g.ids.length && rows.every((r) => r.resolution === RESOLUTION[g.classification] && decided.get(r.id) === g.classification)) { console.log(`SKIP ${g.name}: already applied`);continue; }
    for (const r of rows) {
      if (r.resolution !== "expense") bad(`${g.name}: row ${r.id} is ${r.resolution}, expected expense — changed since the dry run`);
      if (decided.has(r.id)) bad(`${g.name}: row ${r.id} already carries a decision`);
      const e = r.linkedExpenseId !== null ? expenseById.get(r.linkedExpenseId) : undefined;
      if (!e) { bad(`${g.name}: row ${r.id} has no expense of hers`);continue; }
      if (round2(Number(e.amount)) !== round2(Number(r.amount))) bad(`${g.name}: expense ${e.id} amount differs from row ${r.id}`);
      if (e.source !== "bank_import") bad(`${g.name}: expense ${e.id} is ${e.source}, not a bank expense`);
    }
    todo.push(g);
  }
  for (const id of plan.excluded) if (byId.get(id)?.resolution !== "expense") bad(`excluded row ${id} is no longer an expense`);
  const linkedTwice = bank.filter((t) => t.linkedExpenseId !== null && !seen.has(t.id) && [...seen].some((id) => byId.get(id)?.linkedExpenseId === t.linkedExpenseId));
  if (linkedTwice.length) bad(`expenses shared with other bank rows: ${linkedTwice.map((t) => t.id).join(",")}`);
  console.log(`PREFLIGHT ${plan.groups.map((g) => `${g.name}=${g.ids.length}`).join(" ")} checked=${seen.size} failures=${problems.length}`);
  if (problems.length) fail(`${problems.length} preflight failures:\n  ${problems.join("\n  ")}`);
  if (!todo.length) { console.log("NOTHING TO DO — every group already applied");await prisma.$disconnect();return; }
  if (todo.length !== plan.groups.length) fail("the plan is partly applied — not continuing blindly");
  const pendingIds = new Set(plan.groups.filter((g) => g.classification === "pending").flatMap((g) => g.ids));
  const removed: ExpenseRow[] = [...pendingIds].map((id) => expenseById.get(byId.get(id)!.linkedExpenseId!)!);
  const removedIds = removed.map((e) => e.id);
  const activityRefs = await prisma.activityEvent.count({ where: { userId, entityId: { in: removedIds.map(String) } } });
  const categoryMirror = removed.filter((e) => [...pendingIds].some((id) => byId.get(id)!.linkedExpenseId === e.id && byId.get(id)!.categoryId === e.categoryId)).length;
  const allocations = await loadCashAllocations(userId);
  const manual = expensesBefore.filter((e) => e.source === "manual");
  console.log(`BEFORE outgoing=${bank.filter((t) => t.type !== "deposit").length}/${sum(bank.filter((t) => t.type !== "deposit"))} expenseResolution=${sum(bank.filter((t) => t.resolution === "expense"))} spending=${spendingOf(bank)} expenses=${expensesBefore.length}/${sum(expensesBefore)} withdrawalDecisions=${decisions.length}`);
  console.log(`REFERENCES to the ${removed.length} expenses: other bank rows=0, activity events=${activityRefs} (log only), categories set=${removed.filter((e) => e.categoryId !== null).length}, bank-row category mirrors expense=${categoryMirror}/${removed.length}, importRow links=${removed.filter((e) => e.importRowId !== null).length}, paymentMethod=${removed.filter((e) => e.paymentMethodId !== null).length}; cash allocations=${allocations.size}, manual expenses=${manual.length}`);

  if (mode === "--verify") { console.log(`VERIFY OK — ${todo.length} groups would be applied; nothing written`);await prisma.$disconnect();return; }

  const spendingBefore = spendingOf(bank);
  const before = await frozen(userId);
  const stateBefore = await fullState(userId);
  const planned = new Set(plan.groups.flatMap((g) => g.ids));
  const rollbackFile = `${homedir()}/finance-db/backups/m73-correction-rollback-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  try {
    await withFinancialTransaction(userId, async () => {
      // 2. Targeted writes: her decision with history, the bank row's meaning, and — for pending rows — the expense removed.
      const at = new Date().toISOString();
      for (const g of todo) for (const id of g.ids) {
        const r = byId.get(id)!;
        const e = expenseById.get(r.linkedExpenseId!)!;
        await prisma.commitmentDecision.create({ data: { userId, eventKey: `${WITHDRAWAL_PREFIX}${id}`, bankTransactionId: id, decision: g.classification, note: `M7.3 correction: ${g.name}`,
          fingerprint: fingerprint([id, day(r.transactionDate), String(r.amount), r.description]),
          history: [{ at, from: "expense", to: g.classification, note: `M7.3 correction: ${g.name}` }],
          eventSnapshot: { date: day(r.transactionDate), amount: String(r.amount), description: r.description, accountId: r.bankAccountId, resolutionBefore: "expense",
            expenseBefore: { id: e.id, amount: String(e.amount), categoryId: e.categoryId, paymentMethodId: e.paymentMethodId, importRowId: e.importRowId } } } });
        await prisma.bankTransaction.update({ where: { id }, data: { resolution: RESOLUTION[g.classification], reconcileStatus: STATUS[g.classification], reconcileNote: noteFor(g.classification),
          ...(g.classification === "pending" ? { linkedExpenseId: null } : {}) } });
        if (g.classification === "pending") await prisma.expense.delete({ where: { id: e.id } });
      }
      // 3. Invariants — any failure throws and rolls the whole correction back.
      const after = await frozen(userId);
      for (const k of Object.keys(before) as Array<keyof typeof before>) if (json(after[k]) !== json(before[k])) fail(`${k} changed`);
      const bankAfter = await prisma.bankTransaction.findMany({ where: { userId }, orderBy: { id: "asc" } });
      const afterById = new Map(bankAfter.map((t) => [t.id, t]));
      if (bankAfter.length !== bank.length || sum(bankAfter) !== sum(bank)) fail("bank rows or cash flow changed");
      const moved = bank.filter((t) => !planned.has(t.id) && json(t) !== json(afterById.get(t.id))).map((t) => t.id);
      if (moved.length) fail(`rows outside the plan changed: ${moved.slice(0, 20).join(",")}`);
      for (const g of plan.groups) for (const id of g.ids) {
        const [b, a] = [byId.get(id)!, afterById.get(id)!];
        if (a.resolution !== RESOLUTION[g.classification]) fail(`row ${id} ended ${a.resolution}`);
        if (json([a.amount, a.transactionDate, a.bankAccountId, a.description, a.categoryId]) !== json([b.amount, b.transactionDate, b.bankAccountId, b.description, b.categoryId])) fail(`row ${id} identity changed`);
        if (g.classification === "cash_withdrawal" && a.linkedExpenseId !== b.linkedExpenseId) fail(`cash row ${id} lost its expense`);
        if (g.classification === "pending" && a.linkedExpenseId !== null) fail(`pending row ${id} still counts as spending`);
      }
      const expensesAfter = await prisma.expense.findMany({ where: { userId }, orderBy: { id: "asc" } });
      const gone = expensesBefore.filter((e) => !expensesAfter.some((x) => x.id === e.id)).map((e) => e.id);
      if (json(gone.sort()) !== json([...removedIds].sort()) || gone.length !== plan.expect.deletedExpenses) fail(`removed expenses ${json(gone)} are not exactly the pending rows' expenses`);
      if (json(expensesAfter) !== json(expensesBefore.filter((e) => !removedIds.includes(e.id)))) fail("a remaining expense changed (amount, category or metadata)");
      const reduction = round2(sum(expensesBefore) - sum(expensesAfter));
      const spendingAfter = spendingOf(bankAfter);
      if (reduction !== plan.expect.spendingReduction || round2(spendingBefore - spendingAfter) !== plan.expect.spendingReduction) fail(`reduction ${reduction} / ${round2(spendingBefore - spendingAfter)} != ${plan.expect.spendingReduction}`);
      const linked = bankAfter.map((t) => t.linkedExpenseId).filter((x) => x !== null);
      if (linked.length !== new Set(linked).size) fail("an expense is linked to two bank rows");
      // Visible and classifiable one by one; cash rows keep their expense and category; no manual cash is suppressed.
      const view = await outgoingClassification.overview(userId, {});
      const visible = view.rows.filter((r) => pendingIds.has(r.id) && r.bucket === "pending" && r.classifiable);
      if (visible.length !== plan.expect.pendingCount || sum(visible) !== plan.expect.pendingAmount) fail(`visible pending ${visible.length}/${sum(visible)}`);
      const cashRows = view.rows.filter((r) => r.bucket === "cash" && planned.has(r.id));
      if (json(expensesAfter.filter((e) => e.source === "manual")) !== json(manual) || (await loadCashAllocations(userId)).size !== allocations.size) fail("manual cash expenses or allocations changed");
      const decisionsAfter = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: WITHDRAWAL_PREFIX } } });
      const newDecisions = decisionsAfter.filter((d) => !decisions.some((b) => b.id === d.id));
      if (newDecisions.length !== planned.size) fail("decisions are not one per row");
      console.log(`AFTER spending=${spendingAfter} (−${round2(spendingBefore - spendingAfter)}) expenseResolution=${sum(bankAfter.filter((t) => t.resolution === "expense"))} cash=${cashRows.length}/${sum(cashRows)} pending=${visible.length}/${sum(visible)} expenses=${expensesAfter.length}/${sum(expensesAfter)} decisions+${newDecisions.length} cashFlow=${sum(bankAfter)}`);
      console.log("INVARIANTS OK — credit, cards, imports, loans, schedule, accounts, categories, incomes, M6 decisions, other users and unplanned rows identical");
      const rollbackData: RollbackData = { userId,
        rows: [...planned].map((id) => { const b = byId.get(id)!;const a = afterById.get(id)!;return { id, before: { resolution: b.resolution, reconcileStatus: b.reconcileStatus, reconcileNote: b.reconcileNote, linkedExpenseId: b.linkedExpenseId }, after: { resolution: a.resolution, linkedExpenseId: a.linkedExpenseId } }; }),
        expenses: removed.map((e) => ({ id: e.id, userId: e.userId, amount: e.amount.toString(), categoryId: e.categoryId, paymentMethodId: e.paymentMethodId, businessName: e.businessName, description: e.description,
          expenseDate: e.expenseDate, isRecurring: e.isRecurring, source: e.source, importRowId: e.importRowId, createdAt: e.createdAt })),
        decisionIds: newDecisions.map((d) => d.id) };
      if (mode === "--rehearse") {
        // Isolated probe: would a later resolver pass keep this state? Its writes vanish with the rehearsal.
        const probe = await reconciliationService.resolveAll(userId);
        const bankProbe = await prisma.bankTransaction.findMany({ where: { userId }, orderBy: { id: "asc" } });
        const drift = bankProbe.filter((t) => json(t) !== json(afterById.get(t.id))).map((t) => `${t.id}:${afterById.get(t.id)?.resolution}->${t.resolution}`);
        const plannedDrift = bankProbe.filter((t) => planned.has(t.id) && json(t) !== json(afterById.get(t.id))).length;
        console.log(`RESOLVER PROBE changed=${probe.changed} plannedRowsDrifted=${plannedDrift}/${planned.size} drifted rows=${drift.length}${drift.length ? ` (${drift.slice(0, 15).join(", ")})` : ""} expensesAfterProbe=${sum(await prisma.expense.findMany({ where: { userId } }))}`);
        console.log(`ROLLBACK DATA ready (rows ${rollbackData.rows.length}, expenses ${rollbackData.expenses.length}, decisions ${rollbackData.decisionIds.length}) — not written in a rehearsal`);
        throw new Rehearsal("rehearsal");
      }
      await writeFile(rollbackFile, JSON.stringify(rollbackData), { mode: 0o600 });
      console.log(`ROLLBACK FILE ${rollbackFile}`);
    });
    console.log("COMMITTED — one transaction");
  } catch (e) {
    if (!(e instanceof Rehearsal)) { console.log("ROLLED BACK — nothing was committed");throw e; }
    const restored = (await fullState(userId)) === stateBefore;
    console.log(restored ? "REHEARSAL OK — rolled back; full state identical to before (updatedAt included)" : "REHEARSAL ROLLBACK MISMATCH — state differs from before");
    if (!restored) process.exitCode = 1;
  }
  await prisma.$disconnect();


})().catch(async (e) => { console.error(e instanceof Error ? e.message : e);process.exitCode = 1;await prisma.$disconnect(); });
