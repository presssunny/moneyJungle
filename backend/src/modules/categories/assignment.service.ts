import crypto from "node:crypto";
import { prisma, withFinancialTransaction } from "../../config/database";
import { Prisma } from "../../../generated/prisma/client";
import { ApiError } from "../../utils/ApiError";
import { recordActivity } from "../activity/activity.service";
import { NON_SPENDING_TYPES } from "../credit/creditParser.service";
import { categoriesRepository } from "./categories.repository";
import { loadRules, matchRule, merchantKey } from "./categorization.service";
import type { AssignCategoryBody, AssignPreviewBody } from "./categories.validation";

/**
 * Category assignment with a reach she chooses (M7.5b). Every changed row is remembered by a stable financial source
 * identifier — the bank row behind a bank-made expense (the expense itself may be recreated by the resolver), the card
 * row, or the manual expense — together with what it held before, so the move can be undone safely. Amounts, dates,
 * descriptions and financial classifications never change here.
 */
type Kind = "bank" | "credit" | "expense" | "income";
type Scope = "selected" | "historical" | "future" | "all";
interface Ref { k: Kind; id: number }
interface Row { ref: Ref; name: string; merchant: string; date: string; amount: number; categoryId: number | null }
interface Ineligible { source: string; id: number; name: string; reason: string }
interface MarkerSnapshot { categoryId: number | null; batch: string | null; at: string; via?: string }
interface BatchSnapshot {
  categoryId: number | null; scope: Scope; at: string;
  items: Array<{ k: Kind; id: number; prev: number | null; prevBank?: number | null }>;
  markers: Array<{ key: string; prev: MarkerSnapshot | null }>;
  rules: { created: Array<{ id: number; updatedAt: string }>; updated: Array<{ id: number; prevCategoryId: number; updatedAt: string }> };
}

const SPENDING = ["expense", "cash_withdrawal", "transfer_out", "gift"];
const SPENDING_WHERE = { OR: [{ resolution: null }, { resolution: { in: SPENDING } }] };
const MARKER = "category-manual:";
const BATCH = "category-batch:";
const markerKey = (r: Ref) => `${MARKER}${r.k}:${r.id}`;
const refKey = (r: Ref) => `${r.k}:${r.id}`;
const day = (d: Date) => d.toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;
const sha = (v: unknown) => crypto.createHash("sha256").update(JSON.stringify(v)).digest("hex");
const FINANCIAL_REASON = "מימון, חיוב כרטיס או הלוואה — הקטגוריה שלהן נקבעת במסך ההתאמה ואינה משתנה כאן";
const json = (v: unknown) => v as unknown as Prisma.InputJsonValue;

async function loadMarkers(userId: number) {
  const rows = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: MARKER } }, select: { eventKey: true, eventSnapshot: true } });
  return new Map(rows.map((r) => [r.eventKey, r.eventSnapshot as unknown as MarkerSnapshot]));
}

/** The chosen rows, each under its stable identifier; rows whose category carries a financial meaning are set aside with the reason. */
async function loadSelected(userId: number, items: AssignPreviewBody["items"]) {
  const ids = (source: string) => [...new Set(items.filter((i) => i.source === source).map((i) => i.id))];
  const [expenses, credit, incomes] = await Promise.all([
    prisma.expense.findMany({ where: { userId, id: { in: ids("expense") } }, select: { id: true, amount: true, expenseDate: true, businessName: true, description: true, categoryId: true } }),
    prisma.creditTransaction.findMany({ where: { userId, id: { in: ids("credit") } }, select: { id: true, amount: true, transactionDate: true, businessName: true, categoryId: true, transactionType: true } }),
    prisma.income.findMany({ where: { userId, id: { in: ids("income") } }, select: { id: true, amount: true, incomeDate: true, type: true, description: true, categoryId: true } }),
  ]);
  if (expenses.length !== ids("expense").length || credit.length !== ids("credit").length || incomes.length !== ids("income").length) throw ApiError.notFound("חלק מהתנועות לא נמצאו");
  const banks = expenses.length ? await prisma.bankTransaction.findMany({ where: { userId, linkedExpenseId: { in: expenses.map((e) => e.id) } }, select: { id: true, linkedExpenseId: true, resolution: true, description: true } }) : [];
  const bankOf = new Map(banks.map((b) => [b.linkedExpenseId!, b]));
  const rows: Row[] = [], ineligible: Ineligible[] = [];
  for (const e of expenses) {
    const bank = bankOf.get(e.id), name = bank?.description ?? e.businessName ?? e.description ?? "";
    if (bank && bank.resolution !== null && !SPENDING.includes(bank.resolution)) { ineligible.push({ source: "expense", id: e.id, name, reason: FINANCIAL_REASON });continue; }
    rows.push({ ref: bank ? { k: "bank", id: bank.id } : { k: "expense", id: e.id }, name, merchant: merchantKey(name), date: day(e.expenseDate), amount: Number(e.amount), categoryId: e.categoryId });
  }
  for (const c of credit) {
    if ((NON_SPENDING_TYPES as readonly string[]).includes(c.transactionType)) { ineligible.push({ source: "credit", id: c.id, name: c.businessName, reason: FINANCIAL_REASON });continue; }
    rows.push({ ref: { k: "credit", id: c.id }, name: c.businessName, merchant: merchantKey(c.businessName), date: day(c.transactionDate), amount: Number(c.amount), categoryId: c.categoryId });
  }
  for (const i of incomes) {
    const name = i.description ?? i.type;
    rows.push({ ref: { k: "income", id: i.id }, name, merchant: merchantKey(name), date: day(i.incomeDate), amount: Number(i.amount), categoryId: i.categoryId });
  }
  return { rows, ineligible };
}

/** Every bank-made and card spending row of the user — the pool historical matching and alias suggestions read. */
async function spendingPool(userId: number) {
  const [banks, credit] = await Promise.all([
    prisma.bankTransaction.findMany({ where: { userId, linkedExpenseId: { not: null }, ...SPENDING_WHERE }, select: { id: true, description: true, amount: true, transactionDate: true, linkedExpenseId: true } }),
    prisma.creditTransaction.findMany({ where: { userId, transactionType: { notIn: [...NON_SPENDING_TYPES] } }, select: { id: true, businessName: true, amount: true, transactionDate: true, categoryId: true } }),
  ]);
  const expenseCat = banks.length ? new Map((await prisma.expense.findMany({ where: { userId, id: { in: banks.map((b) => b.linkedExpenseId!) } }, select: { id: true, categoryId: true } })).map((e) => [e.id, e.categoryId])) : new Map<number, number | null>();
  const rows: Row[] = [
    ...banks.filter((b) => expenseCat.has(b.linkedExpenseId!)).map((b) => ({ ref: { k: "bank" as const, id: b.id }, name: b.description ?? "", merchant: merchantKey(b.description), date: day(b.transactionDate), amount: Math.abs(Number(b.amount)), categoryId: expenseCat.get(b.linkedExpenseId!) ?? null })),
    ...credit.map((c) => ({ ref: { k: "credit" as const, id: c.id }, name: c.businessName, merchant: merchantKey(c.businessName), date: day(c.transactionDate), amount: Number(c.amount), categoryId: c.categoryId })),
  ];
  return rows;
}

async function plan(userId: number, body: AssignPreviewBody & { rule?: { keyword: string } }) {
  const scope: Scope = body.scope ?? "selected";
  const incomeMove = body.items.some((i) => i.source === "income");
  if (incomeMove && body.items.some((i) => i.source !== "income")) throw ApiError.badRequest("אי אפשר לשייך הכנסות והוצאות באותה פעולה");
  if (incomeMove && (body.rule || scope !== "selected")) throw ApiError.badRequest("כללי סיווג והחלה על תנועות נוספות חלים כרגע על הוצאות בלבד");
  if ((scope === "future" || scope === "all") && body.categoryId === null) throw ApiError.badRequest("כלל לתנועות עתידיות דורש קטגוריה");
  let categoryName = "ללא קטגוריה";
  if (body.categoryId !== null) {
    const category = await prisma.category.findFirst({ where: { id: body.categoryId, type: incomeMove ? "income" : "expense", OR: [{ userId }, { userId: null }] } });
    if (!category) throw ApiError.badRequest("הקטגוריה לא נמצאה");
    categoryName = category.name;
  }
  const { rows: selected, ineligible } = await loadSelected(userId, body.items);
  const reach = scope !== "selected";
  const aliasKeys = new Map((body.aliases ?? []).map((a) => [merchantKey(a), a.trim()] as const).filter(([k]) => k.length >= 2));
  const merchants = new Map<string, string>();
  if (reach) {
    for (const r of selected) if (r.merchant.length >= 2 && !merchants.has(r.merchant)) merchants.set(r.merchant, r.name.trim().slice(0, 120));
    for (const [k, name] of aliasKeys) if (!merchants.has(k)) merchants.set(k, name.slice(0, 120));
  }
  const [rules, markers, pool] = await Promise.all([loadRules(userId), loadMarkers(userId), reach ? spendingPool(userId) : Promise.resolve([] as Row[])]);
  const chosen = new Set(selected.map((r) => refKey(r.ref)));
  // Historical: the same merchant (or an alias she approved) in any month or year. A row that already differs from
  // what the rules would give it — or that she set by hand — may be her own choice, so it waits for her explicit opt-in.
  const historical: Row[] = [], manual: Row[] = [];
  let unchanged = 0;
  if (scope === "historical" || scope === "all") {
    for (const r of pool) {
      if (chosen.has(refKey(r.ref)) || !merchants.has(r.merchant)) continue;
      if (r.categoryId === body.categoryId) { unchanged++;continue; }
      const byRule = matchRule(rules, r.name)?.categoryId ?? null;
      if (markers.has(markerKey(r.ref)) || (r.categoryId !== null && r.categoryId !== byRule)) manual.push(r);else historical.push(r);
    }
  }
  const included = [...selected, ...historical, ...(body.overrideManual ? manual : [])];
  // Rules: one exact merchant rule per merchant; her own exact rule for that merchant is moved, never duplicated.
  const ruleCreate: Array<{ key: string; keyword: string }> = [], ruleUpdate: Array<{ id: number; keyword: string; prevCategoryId: number; updatedAt: string }> = [];
  if (scope === "future" || scope === "all") {
    for (const [key, keyword] of merchants) {
      const own = rules.find((x) => x.userId === userId && x.matchType === "exact" && merchantKey(x.keyword) === key);
      if (!own) ruleCreate.push({ key, keyword });
      else if (own.categoryId !== body.categoryId) ruleUpdate.push({ id: own.id, keyword: own.keyword, prevCategoryId: own.categoryId, updatedAt: own.updatedAt.toISOString() });
    }
  }
  const sample = [...selected, ...(reach ? pool.filter((r) => merchants.has(r.merchant)) : [])];
  const conflicts = new Map<number, { id: number; keyword: string; matchType: string; categoryId: number; own: boolean }>();
  for (const r of sample) { const hit = matchRule(rules, r.name);if (hit && hit.categoryId !== body.categoryId && !ruleUpdate.some((u) => u.id === hit.id)) conflicts.set(hit.id, { id: hit.id, keyword: hit.keyword, matchType: hit.matchType, categoryId: hit.categoryId, own: hit.userId !== null }); }
  // Other spellings that contain (or are contained in) the merchant — only suggestions, each needs her approval.
  const suggestions = new Map<string, { name: string; key: string; count: number }>();
  if (reach) for (const r of pool) {
    if (merchants.has(r.merchant) || r.merchant.length < 3) continue;
    if ([...merchants.keys()].some((m) => m.length >= 3 && (r.merchant.includes(m) || m.includes(r.merchant)))) {
      const s = suggestions.get(r.merchant) ?? { name: r.name.trim(), key: r.merchant, count: 0 };s.count++;suggestions.set(r.merchant, s);
    }
  }
  const tally = (list: Row[]) => ({ count: list.length, amount: r2(list.reduce((s, r) => s + r.amount, 0)) });
  const by = (list: Row[], f: (r: Row) => string) => { const out: Record<string, { count: number; amount: number }> = {};for (const r of list) { const g = (out[f(r)] ??= { count: 0, amount: 0 });g.count++;g.amount = r2(g.amount + r.amount); }return out; };
  const fingerprint = sha({ scope, categoryId: body.categoryId, merchants: [...merchants.keys()].sort(), included: included.map((r) => refKey(r.ref)).sort(), create: ruleCreate.map((x) => x.key).sort(), update: ruleUpdate.map((x) => `${x.id}:${x.updatedAt}`).sort(), legacy: body.rule?.keyword ?? null });
  return {
    scope, categoryId: body.categoryId, categoryName, merchants: [...merchants].map(([key, name]) => ({ key, name })),
    selected: { ...tally(selected), rows: selected }, ineligible,
    historical: { ...tally(historical), bySource: by(historical, (r) => r.ref.k), byYear: by(historical, (r) => r.date.slice(0, 4)) },
    manual: { ...tally(manual), included: Boolean(body.overrideManual), rows: manual.slice(0, 25) },
    unchanged, included,
    rules: { create: ruleCreate, update: ruleUpdate, conflicts: [...conflicts.values()] },
    aliasSuggestions: [...suggestions.values()].sort((a, b) => b.count - a.count).slice(0, 10),
    fingerprint,
  };
}

/** What a row holds now, under its stable identifier (a bank row's expense is looked up afresh — it may have been recreated). */
async function currentCategories(userId: number, refs: Ref[]) {
  const ids = (k: Kind) => refs.filter((r) => r.k === k).map((r) => r.id);
  const [banks, credit, expenses, incomes] = await Promise.all([
    prisma.bankTransaction.findMany({ where: { userId, id: { in: ids("bank") } }, select: { id: true, linkedExpenseId: true, categoryId: true } }),
    prisma.creditTransaction.findMany({ where: { userId, id: { in: ids("credit") } }, select: { id: true, categoryId: true } }),
    prisma.expense.findMany({ where: { userId, id: { in: ids("expense") } }, select: { id: true, categoryId: true } }),
    prisma.income.findMany({ where: { userId, id: { in: ids("income") } }, select: { id: true, categoryId: true } }),
  ]);
  const linked = banks.filter((b) => b.linkedExpenseId !== null).map((b) => b.linkedExpenseId!);
  const bankExpense = new Map((linked.length ? await prisma.expense.findMany({ where: { userId, id: { in: linked } }, select: { id: true, categoryId: true } }) : []).map((e) => [e.id, e.categoryId]));
  const out = new Map<string, { categoryId: number | null; bankCategoryId?: number | null; expenseId?: number | null }>();
  for (const b of banks) out.set(`bank:${b.id}`, { categoryId: b.linkedExpenseId !== null ? bankExpense.get(b.linkedExpenseId) ?? null : b.categoryId, bankCategoryId: b.categoryId, expenseId: b.linkedExpenseId });
  for (const c of credit) out.set(`credit:${c.id}`, { categoryId: c.categoryId });
  for (const e of expenses) out.set(`expense:${e.id}`, { categoryId: e.categoryId });
  for (const i of incomes) out.set(`income:${i.id}`, { categoryId: i.categoryId });
  return out;
}

async function setCategory(userId: number, refs: Ref[], categoryId: number | null, current: Awaited<ReturnType<typeof currentCategories>>) {
  const ids = (k: Kind) => refs.filter((r) => r.k === k).map((r) => r.id);
  const data = { categoryId };
  const bankIds = ids("bank");
  const bankExpenseIds = bankIds.map((id) => current.get(`bank:${id}`)?.expenseId).filter((x): x is number => typeof x === "number");
  if (bankIds.length) await prisma.bankTransaction.updateMany({ where: { userId, id: { in: bankIds } }, data });
  const expenseIds = [...bankExpenseIds, ...ids("expense")];
  if (expenseIds.length) await prisma.expense.updateMany({ where: { userId, id: { in: expenseIds } }, data });
  // A manual expense that a bank row points to keeps that row in step, as before.
  if (ids("expense").length) await prisma.bankTransaction.updateMany({ where: { userId, linkedExpenseId: { in: ids("expense") } }, data });
  if (ids("credit").length) await prisma.creditTransaction.updateMany({ where: { userId, id: { in: ids("credit") } }, data });
  if (ids("income").length) {
    await prisma.income.updateMany({ where: { userId, id: { in: ids("income") } }, data });
    await prisma.bankTransaction.updateMany({ where: { userId, linkedIncomeId: { in: ids("income") } }, data });
  }
}

/** Records that she set this row's category herself, so no rule, resolver pass or import changes it afterwards. */
async function writeMarkers(userId: number, refs: Ref[], snapshot: MarkerSnapshot, existing: Map<string, MarkerSnapshot>) {
  const fp = sha(snapshot).slice(0, 64);
  const fresh = refs.filter((r) => !existing.has(markerKey(r)));
  const old = refs.filter((r) => existing.has(markerKey(r)));
  if (fresh.length) await prisma.commitmentDecision.createMany({ data: fresh.map((r) => ({ userId, eventKey: markerKey(r), fingerprint: fp, decision: "manual", note: "", eventSnapshot: json(snapshot), ...(r.k === "bank" ? { bankTransactionId: r.id } : {}) })) });
  if (old.length) await prisma.commitmentDecision.updateMany({ where: { userId, eventKey: { in: old.map(markerKey) } }, data: { fingerprint: fp, decision: "manual", eventSnapshot: json(snapshot) } });
}

/** A single edit made elsewhere (the expense form, the card row) is her manual choice too. */
export async function markManualEdit(userId: number, source: { expenseId?: number; creditId?: number }, categoryId: number | null) {
  let ref: Ref;
  if (source.creditId) ref = { k: "credit", id: source.creditId };
  else {
    const bank = await prisma.bankTransaction.findFirst({ where: { userId, linkedExpenseId: source.expenseId! }, select: { id: true } });
    ref = bank ? { k: "bank", id: bank.id } : { k: "expense", id: source.expenseId! };
  }
  await writeMarkers(userId, [ref], { categoryId, batch: null, at: new Date().toISOString(), via: "edit" }, await loadMarkers(userId));
}

export const categoryAssignment = {
  async preview(userId: number, body: AssignPreviewBody) {
    const p = await plan(userId, body);
    return { scope: p.scope, categoryId: p.categoryId, categoryName: p.categoryName, merchants: p.merchants, ineligible: p.ineligible, historical: p.historical, manual: p.manual,
      unchanged: p.unchanged, rules: p.rules, aliasSuggestions: p.aliasSuggestions, fingerprint: p.fingerprint,
      selected: { count: p.selected.count, amount: p.selected.amount }, applies: { count: p.included.length, amount: r2(p.included.reduce((s, r) => s + r.amount, 0)) } };
  },

  async apply(userId: number, body: AssignCategoryBody) {
    const result = await withFinancialTransaction(userId, async () => {
      const p = await plan(userId, body);
      if ((p.scope !== "selected" || body.fingerprint) && body.fingerprint !== p.fingerprint) throw ApiError.conflict("התנועות או הכללים השתנו מאז התצוגה המקדימה — יש לעיין בה שוב לפני האישור");
      if (!p.included.length && !p.rules.create.length && !p.rules.update.length) throw ApiError.conflict(p.ineligible.length ? `לא שויך דבר: ${FINANCIAL_REASON}` : "אין תנועות לשיוך");
      const batch = crypto.randomUUID();
      const at = new Date().toISOString();
      const refs = p.included.map((r) => r.ref);
      const markers = await loadMarkers(userId);
      const current = await currentCategories(userId, refs);
      const items = refs.map((r) => { const c = current.get(refKey(r));return { k: r.k, id: r.id, prev: c?.categoryId ?? null, ...(r.k === "bank" ? { prevBank: c?.bankCategoryId ?? null } : {}) }; });
      await setCategory(userId, refs, p.categoryId, current);
      await writeMarkers(userId, refs, { categoryId: p.categoryId, batch, at }, markers);
      const created: BatchSnapshot["rules"]["created"] = [], updated: BatchSnapshot["rules"]["updated"] = [];
      for (const c of p.rules.create) {
        const rule = await categoriesRepository.createRule(userId, { keyword: c.keyword, categoryId: p.categoryId!, matchType: "exact" });
        created.push({ id: rule.id, updatedAt: rule.updatedAt.toISOString() });
      }
      for (const u of p.rules.update) {
        const rule = await categoriesRepository.updateRule(u.id, { categoryId: p.categoryId! });
        updated.push({ id: u.id, prevCategoryId: u.prevCategoryId, updatedAt: rule.updatedAt.toISOString() });
      }
      let legacyRule = null;
      if (body.rule && p.categoryId !== null) {
        legacyRule = await categoriesRepository.createRule(userId, { keyword: body.rule.keyword, categoryId: p.categoryId });
        created.push({ id: legacyRule.id, updatedAt: legacyRule.updatedAt.toISOString() });
      }
      const snapshot: BatchSnapshot = { categoryId: p.categoryId, scope: p.scope, at, items, markers: refs.map((r) => ({ key: markerKey(r), prev: markers.get(markerKey(r)) ?? null })), rules: { created, updated } };
      const note = `${refs.length} תנועות ל"${p.categoryName}"${created.length + updated.length ? ` · ${created.length + updated.length} כללים` : ""}`.slice(0, 255);
      await prisma.commitmentDecision.create({ data: { userId, eventKey: `${BATCH}${batch}`, fingerprint: p.fingerprint, decision: "applied", note, eventSnapshot: json(snapshot), history: json([{ at, to: "applied" }]) } });
      return { batchId: batch, assigned: refs.length, skipped: p.ineligible.length, rules: { created: created.length, updated: updated.length }, rule: legacyRule, note };
    });
    await recordActivity(userId, { domain: "categories", action: "update", entityId: result.batchId, route: "/transactions", summary: `שיוך קטגוריה: ${result.note}` }).catch(() => undefined);
    return { batchId: result.batchId, assigned: result.assigned, skipped: result.skipped, rules: result.rules, rule: result.rule };
  },

  async batches(userId: number) {
    const rows = await prisma.commitmentDecision.findMany({ where: { userId, eventKey: { startsWith: BATCH } }, orderBy: { id: "desc" }, take: 20 });
    return rows.map((r) => { const s = r.eventSnapshot as unknown as BatchSnapshot;
      return { batchId: r.eventKey.slice(BATCH.length), at: s.at, scope: s.scope, categoryId: s.categoryId, count: s.items.length, rules: s.rules.created.length + s.rules.updated.length, status: r.decision, summary: r.note }; });
  },

  /**
   * Undo restores only what is still exactly as this batch left it: the row still holds the batch's category AND its
   * manual marker still names this batch — so a later choice, even one that picked the same category, is kept. A rule
   * the batch created is removed (or a rule it moved is moved back) only while nobody has changed it since.
   */
  async undo(userId: number, batchId: string) {
    const result = await withFinancialTransaction(userId, async () => {
      const record = await prisma.commitmentDecision.findUnique({ where: { userId_eventKey: { userId, eventKey: `${BATCH}${batchId}` } } });
      if (!record) throw ApiError.notFound("השיוך לא נמצא");
      if (record.decision !== "applied") throw ApiError.conflict("השיוך הזה כבר בוטל");
      const s = record.eventSnapshot as unknown as BatchSnapshot;
      const markers = await loadMarkers(userId);
      const refs = s.items.map((i) => ({ k: i.k, id: i.id }));
      const current = await currentCategories(userId, refs);
      let restored = 0, kept = 0;
      for (const item of s.items) {
        const ref: Ref = { k: item.k, id: item.id };
        const now = current.get(refKey(ref)), marker = markers.get(markerKey(ref));
        if (!now || now.categoryId !== s.categoryId || marker?.batch !== batchId) { kept++;continue; }
        await setCategory(userId, [ref], item.prev, current);
        if (item.k === "bank" && item.prevBank !== undefined) await prisma.bankTransaction.updateMany({ where: { userId, id: item.id }, data: { categoryId: item.prevBank } });
        const prev = s.markers.find((m) => m.key === markerKey(ref))?.prev ?? null;
        if (prev) await prisma.commitmentDecision.updateMany({ where: { userId, eventKey: markerKey(ref) }, data: { eventSnapshot: json(prev) } });
        else await prisma.commitmentDecision.deleteMany({ where: { userId, eventKey: markerKey(ref) } });
        restored++;
      }
      let rulesRemoved = 0, rulesRestored = 0, rulesKept = 0;
      for (const c of s.rules.created) {
        const rule = await prisma.categoryRule.findFirst({ where: { id: c.id, userId } });
        if (rule && rule.updatedAt.toISOString() === c.updatedAt) { await prisma.categoryRule.delete({ where: { id: c.id } });rulesRemoved++; } else if (rule) rulesKept++;
      }
      for (const u of s.rules.updated) {
        const rule = await prisma.categoryRule.findFirst({ where: { id: u.id, userId } });
        if (rule && rule.updatedAt.toISOString() === u.updatedAt) { await prisma.categoryRule.update({ where: { id: u.id }, data: { categoryId: u.prevCategoryId } });rulesRestored++; } else if (rule) rulesKept++;
      }
      const at = new Date().toISOString();
      const history = [...((record.history as unknown as unknown[] | null) ?? []), { at, to: "undone", restored, kept }];
      await prisma.commitmentDecision.update({ where: { id: record.id }, data: { decision: "undone", history: json(history) } });
      return { restored, kept, rulesRemoved, rulesRestored, rulesKept };
    });
    await recordActivity(userId, { domain: "categories", action: "update", entityId: batchId, route: "/transactions", summary: `ביטול שיוך קטגוריה: ${result.restored} שוחזרו, ${result.kept} נשמרו כי השתנו מאז` }).catch(() => undefined);
    return result;
  },
};
