// Mock server: one store of synthetic rows. It only filters, sums and counts; screens consume DTOs built from it.
// It encodes no production classification: exclusion reasons are fixed labels on the rows, and rule order mirrors
// the product (own rules first, exact before contains, longer keyword first, then oldest).
import { useSyncExternalStore } from "react";
import { ACTIVITY, ALERTS, ASSETS, CARDS, CATEGORY_DEFS, CUSTOMERS, CYCLES, DOCS, GOALS, LOANS, MERCHANTS, BANK_CATEGORIES, RECURRING, SEED_AGENDA, SEED_BUDGET, SEED_CONNECTIONS, SEED_FAMILY, SEED_METHODS, SEED_PLANS, SEED_RULES, SUBS } from "../data/base";
import type { BankRow, CashTie, ActivityItem, Agenda, AlertItem, AssetRec, AssignBatch, AssignSource, BatchMove, BudgetEntry, CardInfo, CategoryDef, ConnectionRec, Customer, DocItem, FamilyMember, GoalRec, Loan, PayMethod, PlanRecord, Recurring, Rule, SettleCandidate, SettlementRec, Subscription, Txn } from "../data/types";
import { monthKey, pad2, parseDateInput, round2, sum, TODAY } from "../lib/format";
import type { Month, Role } from "../types";

export type Result = { ok: true; undo: () => void; detail?: string } | { ok: false; reason: string };
const fail = (reason: string): Result => ({ ok: false, reason });

export interface MockState {
  txns: Txn[];
  nextId: number;
  categories: CategoryDef[];
  budgets: Record<string, Record<string, BudgetEntry>>;
  budgetRev: number;
  rules: Rule[];
  batches: AssignBatch[];
  goals: GoalRec[];
  assets: AssetRec[];
  loans: Loan[];
  loanOffers: { loanId: string; date: string; amount: number }[];
  recurring: Recurring[];
  subs: Subscription[];
  agenda: Agenda[];
  undecidedPast: number;
  alerts: AlertItem[];
  readIds: string[];
  dismissed: string[];
  activity: ActivityItem[];
  family: FamilyMember[];
  methods: PayMethod[];
  docs: DocItem[];
  customers: Customer[];
  plans: PlanRecord[];
  cards: CardInfo[];
  connections: ConnectionRec[];
  importDecisions: Record<string, string>;
  settlements: SettlementRec[];
  settleRev: number;
  bankRows: BankRow[];
  cashTies: CashTie[];
  /** Decisions that only need a remembered flag (anchor reset, reconcile link, removed connection...). */
  marks: Record<string, string>;
}

export const SEED_MONTHS: Month[] = [6, 7, 8, 9, 10, 11, 12].map((m) => ({ y: 2026, m }));

export function ruleMatches(rule: Rule, text: string): boolean {
  const t = text.trim().toLowerCase();
  const p = rule.pattern.trim().toLowerCase();
  return p.length > 0 && (rule.match === "exact" ? t === p : t.includes(p));
}
export function orderRules(rules: Rule[]): Rule[] {
  const rank = (r: Rule): number => (r.own ? 0 : 2) + (r.match === "exact" ? 0 : 1);
  return [...rules].sort((a, b) => rank(a) - rank(b) || b.pattern.length - a.pattern.length || a.seq - b.seq);
}
export function winningRule(rules: Rule[], text: string): Rule | null {
  return orderRules(rules).find((r) => ruleMatches(r, text)) ?? null;
}

const r10 = (x: number): number => Math.round(x / 10) * 10;
const factorFor = (m: number): number => 1 + (((m * 7) % 5) - 4) * 0.03;
const FIXED_DAY: Record<string, number> = { rent: 1, comms: 3, insurance: 5, interest: 5, edu: 7, water: 9, electricity: 12, arnona: 15 };

function seedTxns(): Txn[] {
  const rows: Txn[] = [];
  let id = 1;
  for (const mo of SEED_MONTHS) {
    const mk = monthKey(mo);
    const maxDay = mo.m === 12 ? 15 : 27;
    const add = (day: number, desc: string, category: string | null, amount: number, direction: Txn["direction"], source: Txn["source"], account: string, extra: Partial<Txn> = {}): void => {
      const d = Math.max(1, Math.min(day, maxDay));
      const hit = category && direction !== "transfer" && source !== "manual" ? winningRule(SEED_RULES, desc) : null;
      const assign: AssignSource = source === "manual" ? (category ? "ידני" : "ללא") : !category ? "ללא" : hit && hit.categoryId === category ? "חוק" : "ייבוא";
      rows.push({ id: id++, date: `${pad2(d)}.${pad2(mo.m)}`, desc, category, amount, direction, source, account, pending: false, mk, assign, ruleId: assign === "חוק" ? hit?.id : undefined, ...extra });
    };
    CATEGORY_DEFS.filter((c) => c.kind === "expense").forEach((c, idx) => {
      if (c.periodic && c.periodic.dueMonth !== mo.m) return;
      if (c.since && mk < c.since) return;
      const total = c.periodic ? c.periodic.amount : c.group === "variable" && c.flat !== true ? r10(c.base * factorFor(mo.m)) : c.base;
      if (total <= 0) return;
      const names = MERCHANTS[c.id] ?? [c.name];
      const n = Math.min(names.length, 3);
      const w = n === 1 ? [1] : n === 2 ? [0.6, 0.4] : [0.5, 0.3, 0.2];
      let left = total;
      for (let i = 0; i < n; i += 1) {
        const part = i < n - 1 ? Math.max(1, Math.round(total * w[i])) : left;
        left -= part;
        const day = FIXED_DAY[c.id] ?? ((idx * 5 + i * 9) % maxDay) + 1;
        const bank = BANK_CATEGORIES.has(c.id) || c.periodic !== undefined;
        add(day + (c.id === "comms" ? i : 0), names[i], c.id, part, "expense", bank ? "bank" : "credit", bank ? "עו״ש ראשי" : idx % 4 === 0 && i === n - 1 ? "מאסטרקארד 7305" : "ויזה 4821");
      }
    });
    add(11, "משכורת, חברת אופק", "salary", 15900, "income", "bank", "עו״ש ראשי");
    add(6, "החזר ביטוח", "other_income", 640, "income", "bank", "עו״ש ראשי");
    add(2, "קצבת ילדים", "other_income", 1860, "income", "bank", "עו״ש ראשי");
    add(9, "הכנסה מפרילנס", "other_income", 3600, "income", "bank", "עו״ש ראשי");
    add(3, "חיוב לא מזוהה", null, 96, "expense", "credit", "ויזה 4821");
    add(3, "תשלום במזומן", null, 150, "expense", "manual", "מזומן");
    add(8, "העברה בין החשבונות", null, 2000, "transfer", "bank", "עו״ש ראשי");
    add(5, "החזר קרן הלוואת רכב", null, 1010, "expense", "bank", "עו״ש ראשי", { exclude: "principal", excludeNote: "החזר קרן הוא החזר חוב ולא הוצאה. הריבית נספרת בנפרד, פעם אחת, כמימון." });
    add(2, "חיוב ויזה 4821", null, mo.m === 12 ? 3188 : 3100 + mo.m * 10, "expense", "bank", "עו״ש ראשי", { exclude: "card_settlement", excludeNote: "החיוב בבנק מכסה את פירוט הכרטיס, שכבר נספר לפי תאריך הקנייה." });
    if (mo.m === 12) {
      add(10, "חיוב מאסטרקארד 7305", null, 1722, "expense", "bank", "עו״ש ראשי", { exclude: "card_settlement", excludeNote: "החיוב בבנק מכסה את פירוט הכרטיס, שכבר נספר לפי תאריך הקנייה." });
      add(14, "סופר פארם", "health", 134, "expense", "credit", "ויזה 4821", { assign: "ידני" });
      add(10, "Streamly (שורה כפולה מדף החשבון)", "subs", 45, "expense", "bank", "עו״ש ראשי", { exclude: "duplicate", excludeNote: "כבר נספר בקטגוריה מנויים, מחיוב האשראי." });
      add(13, "סופר הפינה, ממתין לאישור", "groceries", 215, "expense", "credit", "מאסטרקארד 7305", { pending: true });
    }
  }
  return rows;
}

function seedBudgets(): Record<string, Record<string, BudgetEntry>> {
  return Object.fromEntries(SEED_MONTHS.map((m): [string, Record<string, BudgetEntry>] => [monthKey(m), { ...SEED_BUDGET }]));
}

function seed(): MockState {
  return {
    txns: seedTxns(), nextId: 100000, categories: CATEGORY_DEFS, budgets: seedBudgets(), budgetRev: 1, rules: SEED_RULES, batches: [],
    goals: GOALS, assets: ASSETS, loans: LOANS, loanOffers: [], recurring: RECURRING, subs: SUBS, agenda: SEED_AGENDA, undecidedPast: 3,
    alerts: ALERTS, readIds: [], dismissed: [], activity: ACTIVITY, family: SEED_FAMILY, methods: SEED_METHODS, docs: DOCS, customers: CUSTOMERS,
    plans: SEED_PLANS, cards: CARDS, connections: SEED_CONNECTIONS, importDecisions: {}, settlements: [], settleRev: 1,
    bankRows: [
      { id: "o1", dir: "out", date: "03.12", desc: "משיכת מזומן, כספומט", amount: 600, bucket: "pending", manual: false },
      { id: "o2", dir: "out", date: "06.12", desc: "העברה לאחרים", amount: 400, bucket: "pending", manual: false },
      { id: "o3", dir: "out", date: "09.12", desc: "הפקדה לחיסכון", amount: 1000, bucket: "pending", manual: false },
      { id: "o4", dir: "out", date: "11.12", desc: "העברה בין החשבונות שלי", amount: 2000, bucket: "internal_transfer", manual: false },
      { id: "i1", dir: "in", date: "04.12", desc: "הפקדה לא מזוהה", amount: 1200, bucket: "pending", manual: false },
      { id: "i2", dir: "in", date: "07.12", desc: "ריבית זכות", amount: 38, bucket: "interest", manual: false },
      { id: "i3", dir: "in", date: "10.12", desc: "הלוואה שהתקבלה", amount: 5000, bucket: "loan", manual: false },
    ],
    cashTies: [],
    marks: {},
  };
}

let state: MockState = seed();
let actor: Role = "ADMIN";
const listeners = new Set<() => void>();
const emit = (): void => { listeners.forEach((l) => l()); };
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getState = (): MockState => state;
export const useMock = (): MockState => useSyncExternalStore(subscribe, getState, getState);
export function setActorRole(r: Role): void { actor = r; }

/** One commit = one undo: undo restores exactly the slices it touched. */
function commit<K extends keyof MockState>(patch: Pick<MockState, K>, detail?: string): Result {
  const before = {} as Pick<MockState, K>;
  (Object.keys(patch) as K[]).forEach((k) => { before[k] = state[k]; });
  state = { ...state, ...patch };
  emit();
  return { ok: true, detail, undo: () => { state = { ...state, ...before }; emit(); } };
}
function mutate(fn: () => Result): Result {
  return actor === "VIEWER" ? fail("מצב צפייה בלבד: אין הרשאה לשינוי.") : fn();
}
const nextSeq = (prefix: string, ids: string[]): string => `${prefix}${Math.max(0, ...ids.map((i) => Number(i.replace(/\D/g, "")) || 0)) + 1}`;
const catOf = (id: string): CategoryDef | undefined => state.categories.find((c) => c.id === id);
export const categoryLabel = (id: string | null): string | null => (id ? catOf(id)?.name ?? null : null);

export function resetMock(): void { state = seed(); emit(); }

// ---- transactions ----
export interface TxnInput { desc: string; amount: number; date: string; category: string | null; direction: "expense" | "income" }

export function addTxn(i: TxnInput): Result {
  return mutate(() => {
    const desc = i.desc.trim();
    const dt = parseDateInput(i.date);
    if (!desc) return fail("חסר תיאור.");
    if (!dt) return fail("התאריך אינו תקין. הפורמט: DD.MM.YYYY.");
    if (!Number.isFinite(i.amount) || i.amount <= 0) return fail("הסכום חייב להיות גדול מאפס.");
    const chosen = i.category ? catOf(i.category) : undefined;
    if (i.category !== null && (!chosen || chosen.kind !== i.direction)) return fail("הקטגוריה לא קיימת או לא מתאימה לסוג התנועה.");
    const hit = i.category === null ? winningRule(state.rules, desc) : null;
    const ruleCat = hit && catOf(hit.categoryId)?.kind === i.direction ? hit : null;
    const t: Txn = {
      id: state.nextId, date: dt.short, desc, category: i.category ?? ruleCat?.categoryId ?? null, amount: round2(i.amount), direction: i.direction, source: "manual", account: "מזומן",
      pending: false, mk: dt.mk, assign: i.category !== null ? "ידני" : ruleCat ? "חוק" : "ללא", ruleId: ruleCat?.id,
    };
    return commit({ txns: [t, ...state.txns], nextId: state.nextId + 1 });
  });
}

export function updateTxn(id: number, p: { desc: string; amount: number; date: string; category: string | null }): Result {
  return mutate(() => {
    const t = state.txns.find((x) => x.id === id);
    if (!t) return fail("התנועה לא נמצאה.");
    const dt = parseDateInput(p.date.length <= 5 ? `${p.date}.${t.mk.slice(0, 4)}` : p.date);
    const desc = p.desc.trim();
    if (t.source !== "manual") {
      if (desc !== t.desc || p.amount !== t.amount) return fail("בתנועה מיובאת אפשר לשנות רק את הקטגוריה. את הסכום והתיאור מתקנים דרך הקובץ.");
      if (p.category === t.category) return fail("לא שונה דבר.");
      return assignCategory([id], p.category, false);
    }
    if (!desc) return fail("חסר תיאור.");
    if (!dt) return fail("התאריך אינו תקין. הפורמט: DD.MM.YYYY.");
    if (!Number.isFinite(p.amount) || p.amount <= 0) return fail("הסכום חייב להיות גדול מאפס.");
    if (p.category !== null && catOf(p.category)?.kind !== t.direction) return fail("הקטגוריה לא מתאימה לסוג התנועה.");
    if (desc === t.desc && p.amount === t.amount && dt.short === t.date && dt.mk === t.mk && p.category === t.category) return fail("לא שונה דבר.");
    const manual = p.category !== t.category ? p.category !== null : t.assign === "ידני";
    const next: Txn = { ...t, desc, amount: round2(p.amount), date: dt.short, mk: dt.mk, category: p.category, assign: p.category === null ? "ללא" : manual ? "ידני" : t.assign, ruleId: p.category !== t.category ? undefined : t.ruleId };
    return commit({ txns: state.txns.map((x) => (x.id === id ? next : x)) });
  });
}

export function deleteTxn(id: number): Result {
  return mutate(() => {
    const t = state.txns.find((x) => x.id === id);
    if (!t) return fail("התנועה לא נמצאה.");
    if (t.source !== "manual") return fail("תנועה מיובאת: מבטלים אותה דרך ביטול הייבוא, לא מכאן.");
    return commit({ txns: state.txns.filter((x) => x.id !== id) });
  });
}

// ---- categories and rules ----
export function assignCategory(ids: number[], categoryId: string | null, createRules: boolean): Result {
  return mutate(() => {
    const cat = categoryId ? catOf(categoryId) : undefined;
    if (categoryId !== null && !cat) return fail("הקטגוריה לא קיימת.");
    const picked = state.txns.filter((t) => ids.includes(t.id));
    if (picked.length === 0) return fail("לא נבחרו תנועות.");
    if (cat && picked.some((t) => t.direction !== cat.kind)) return fail("הקטגוריה לא מתאימה לסוג התנועות שנבחרו (הוצאה/הכנסה).");
    const moves: BatchMove[] = picked.filter((t) => t.category !== categoryId).map((t) => ({ txnId: t.id, from: t.category, fromAssign: t.assign, fromRule: t.ruleId, to: categoryId ?? "" }));
    if (moves.length === 0) return fail("כל התנועות שנבחרו כבר בקטגוריה הזו. לא שונה דבר.");
    const movedIds = new Set(moves.map((m) => m.txnId));
    const newRules: Rule[] = [];
    if (createRules && categoryId) {
      [...new Set(picked.filter((t) => movedIds.has(t.id)).map((t) => t.desc))].forEach((desc) => {
        if (!state.rules.some((r) => r.match === "exact" && r.pattern.toLowerCase() === desc.toLowerCase())) {
          const seq = Math.max(0, ...state.rules.map((r) => r.seq), ...newRules.map((r) => r.seq)) + 1;
          newRules.push({ id: `ru${seq}`, match: "exact", pattern: desc, categoryId, own: true, seq });
        }
      });
    }
    const batch: AssignBatch = {
      id: nextSeq("b", state.batches.map((b) => b.id)), at: "15.12.2026", scope: createRules ? "selected_future" : "selected", status: "applied", moves, ruleIds: newRules.map((r) => r.id),
      summary: `${moves.length} תנועות שויכו ל${cat?.name ?? "ללא קטגוריה"}`,
    };
    const txns = state.txns.map((t): Txn => (movedIds.has(t.id) ? { ...t, category: categoryId, assign: categoryId ? "ידני" : "ללא", ruleId: undefined } : t));
    return commit({ txns, rules: [...state.rules, ...newRules], batches: [batch, ...state.batches] }, `${moves.length}`);
  });
}

export function addRule(i: { match: "exact" | "contains"; pattern: string; categoryId: string }): Result {
  return mutate(() => {
    const pattern = i.pattern.trim();
    if (pattern.length < 2) return fail("מילת המפתח קצרה מדי (לפחות 2 תווים).");
    const cat = catOf(i.categoryId);
    if (!cat) return fail("יש לבחור קטגוריה קיימת.");
    if (state.rules.some((r) => r.match === i.match && r.pattern.toLowerCase() === pattern.toLowerCase() && r.categoryId === i.categoryId)) return fail("חוק זהה כבר קיים.");
    const seq = Math.max(0, ...state.rules.map((r) => r.seq)) + 1;
    return commit({ rules: [...state.rules, { id: `ru${seq}`, match: i.match, pattern, categoryId: i.categoryId, own: true, seq }] });
  });
}

export function deleteRule(id: string): Result {
  return mutate(() => {
    const r = state.rules.find((x) => x.id === id);
    if (!r) return fail("החוק לא נמצא.");
    if (!r.own) return fail("חוק ברירת מחדל אי אפשר למחוק. אפשר ליצור חוק משלך שגובר עליו.");
    return commit({ rules: state.rules.filter((x) => x.id !== id) });
  });
}

/** Rows a reapply would change: never a manual assignment, never a row whose category already matches. */
export function reapplyMoves(s: MockState, rules: Rule[] = s.rules): BatchMove[] {
  const out: BatchMove[] = [];
  for (const t of s.txns) {
    if (t.assign === "ידני" || t.direction === "transfer" || t.exclude) continue;
    const hit = winningRule(rules, t.desc);
    if (!hit || hit.categoryId === t.category || s.categories.find((c) => c.id === hit.categoryId)?.kind !== t.direction) continue;
    out.push({ txnId: t.id, from: t.category, fromAssign: t.assign, fromRule: t.ruleId, to: hit.categoryId });
  }
  return out;
}

export function reapplyRules(): Result {
  return mutate(() => {
    const moves = reapplyMoves(state);
    if (moves.length === 0) return fail("אין תנועות שישתנו. שיוכים ידניים לא נדרסים.");
    const by = new Map(moves.map((m) => [m.txnId, m]));
    const txns = state.txns.map((t): Txn => {
      const m = by.get(t.id);
      return m ? { ...t, category: m.to, assign: "חוק", ruleId: winningRule(state.rules, t.desc)?.id } : t;
    });
    const batch: AssignBatch = { id: nextSeq("b", state.batches.map((b) => b.id)), at: "15.12.2026", scope: "reapply", status: "applied", moves, ruleIds: [], summary: `החלה מחדש של החוקים: ${moves.length} תנועות עודכנו` };
    return commit({ txns, batches: [batch, ...state.batches] }, String(moves.length));
  });
}

export function undoBatch(id: string): Result {
  return mutate(() => {
    const b = state.batches.find((x) => x.id === id);
    if (!b || b.status === "undone") return fail("השיוך כבר בוטל או לא נמצא.");
    const by = new Map(b.moves.map((m) => [m.txnId, m]));
    let restored = 0;
    const txns = state.txns.map((t): Txn => {
      const m = by.get(t.id);
      if (!m || t.category !== (m.to || null)) return t;
      restored += 1;
      return { ...t, category: m.from, assign: m.fromAssign, ruleId: m.fromRule };
    });
    if (restored === 0) return fail("כל התנועות השתנו מאז השיוך, ולכן לא שוחזר דבר.");
    return commit({ txns, rules: state.rules.filter((r) => !b.ruleIds.includes(r.id)), batches: state.batches.map((x) => (x.id === id ? { ...x, status: "undone" as const } : x)) }, `שוחזרו ${restored} מתוך ${b.moves.length}`);
  });
}

export function addCategory(i: { name: string; kind: "expense" | "income" }): Result {
  return mutate(() => {
    const name = i.name.trim();
    if (name.length < 2) return fail("שם הקטגוריה קצר מדי.");
    if (state.categories.some((c) => c.name === name && c.kind === i.kind)) return fail("קטגוריה בשם הזה כבר קיימת.");
    const id = `c${Math.max(0, ...state.categories.map((c) => Number(c.id.replace(/\D/g, "")) || 0)) + 1}`;
    const def: CategoryDef = { id, name, icon: "🏷️", group: "variable", evidence: null, kind: i.kind, base: 0, histAvg: null, histMonths: 0, recommended: null };
    return commit({ categories: [...state.categories, def] });
  });
}

export function deleteCategory(id: string): Result {
  return mutate(() => {
    if (!catOf(id)) return fail("הקטגוריה לא נמצאה.");
    const txns = state.txns.map((t): Txn => (t.category === id ? { ...t, category: null, assign: "ללא", ruleId: undefined } : t));
    const budgets = Object.fromEntries(Object.entries(state.budgets).map(([mk, row]): [string, Record<string, BudgetEntry>] => [mk, Object.fromEntries(Object.entries(row).filter(([cid]) => cid !== id))]));
    return commit({ categories: state.categories.filter((c) => c.id !== id), txns, rules: state.rules.filter((r) => r.categoryId !== id), budgets, budgetRev: state.budgetRev + 1 });
  });
}

// ---- budgets ----
export function upsertBudget(mk: string, categoryId: string, target: number): Result {
  return mutate(() => {
    if (!catOf(categoryId)) return fail("הקטגוריה לא קיימת.");
    if (!Number.isFinite(target) || target < 0) return fail("היעד חייב להיות אפס או יותר.");
    const cur = state.budgets[mk]?.[categoryId];
    if (cur && cur.target === target && cur.provenance === "ידני") return fail("לא שונה דבר.");
    return commit({ budgets: { ...state.budgets, [mk]: { ...(state.budgets[mk] ?? {}), [categoryId]: { target, provenance: "ידני" } } }, budgetRev: state.budgetRev + 1 });
  });
}

export function deleteBudget(mk: string, categoryId: string): Result {
  return mutate(() => {
    const row = state.budgets[mk];
    if (!row || !(categoryId in row)) return fail("אין יעד למחיקה בקטגוריה הזו.");
    const next: Record<string, BudgetEntry> = Object.fromEntries(Object.entries(row).filter(([cid]) => cid !== categoryId));
    return commit({ budgets: { ...state.budgets, [mk]: next }, budgetRev: state.budgetRev + 1 });
  });
}

export function copyBudgets(fromMk: string, toMk: string): Result {
  return mutate(() => {
    const from = state.budgets[fromMk];
    if (!from || Object.keys(from).length === 0) return fail("אין יעדים בחודש הקודם להעתקה.");
    const to = state.budgets[toMk] ?? {};
    if (JSON.stringify(from) === JSON.stringify(to)) return fail("היעדים בחודש הזה זהים לחודש הקודם. לא שונה דבר.");
    const plan: PlanRecord = { id: nextSeq("p", state.plans.map((p) => p.id)), title: `יעדים שהועתקו מ־${fromMk}`, meta: `הוחלה ב־15.12.2026 · ${Object.keys(from).length} קטגוריות`, source: "ידני" };
    return commit({ budgets: { ...state.budgets, [toMk]: { ...from } }, budgetRev: state.budgetRev + 1, plans: [plan, ...state.plans] }, String(Object.keys(from).length));
  });
}

export interface PlanChange { id: string; target: number | null; provenance: "ידני" | "מהמלצה" }
export function applyPlan(mk: string, changes: PlanChange[], expectedRev: number): Result {
  return mutate(() => {
    if (expectedRev !== state.budgetRev) return fail("הנתונים השתנו מאז התצוגה המקדימה. יש לחשב תצוגה מקדימה מחדש. לא נשמר דבר.");
    if (changes.length === 0) return fail("אין שינויים להחלה.");
    const row = { ...(state.budgets[mk] ?? {}) };
    changes.forEach((c) => {
      if (c.target === null) delete row[c.id];
      else row[c.id] = { target: c.target, provenance: c.provenance };
    });
    const source = changes.every((c) => c.provenance === "מהמלצה") ? "מהמלצה" : "ידני";
    const plan: PlanRecord = { id: nextSeq("p", state.plans.map((p) => p.id)), title: "תוכנית מהיסטוריה", meta: `הוחלה ב־15.12.2026 · ${changes.length} קטגוריות`, source };
    return commit({ budgets: { ...state.budgets, [mk]: row }, budgetRev: state.budgetRev + 1, plans: [plan, ...state.plans] }, String(changes.length));
  });
}

// ---- goals and assets ----
export const goalSaved = (g: GoalRec): number => sum([g.baseSaved, ...g.deposits.map((d) => d.amount)]);

export function addGoal(i: { name: string; target: number; saved: number }): Result {
  return mutate(() => {
    if (!i.name.trim()) return fail("חסר שם ליעד.");
    if (!(i.target > 0)) return fail("סכום היעד חייב להיות גדול מאפס.");
    if (!(i.saved >= 0)) return fail("הסכום שנחסך לא יכול להיות שלילי.");
    const g: GoalRec = { id: nextSeq("g", state.goals.map((x) => x.id)), name: i.name.trim(), target: i.target, baseSaved: i.saved, deposits: [] };
    return commit({ goals: [...state.goals, g] });
  });
}
export function updateGoal(id: string, i: { name: string; target: number }): Result {
  return mutate(() => {
    const g = state.goals.find((x) => x.id === id);
    if (!g) return fail("היעד לא נמצא.");
    if (!i.name.trim()) return fail("חסר שם ליעד.");
    if (!(i.target > 0)) return fail("סכום היעד חייב להיות גדול מאפס.");
    if (g.name === i.name.trim() && g.target === i.target) return fail("לא שונה דבר.");
    return commit({ goals: state.goals.map((x) => (x.id === id ? { ...x, name: i.name.trim(), target: i.target } : x)) });
  });
}
export function deleteGoal(id: string): Result {
  return mutate(() => (state.goals.some((g) => g.id === id) ? commit({ goals: state.goals.filter((g) => g.id !== id) }) : fail("היעד לא נמצא.")));
}
export function depositToGoal(id: string, amount: number): Result {
  return mutate(() => {
    const g = state.goals.find((x) => x.id === id);
    if (!g) return fail("היעד לא נמצא.");
    if (!Number.isFinite(amount) || amount === 0) return fail("יש להזין סכום שאינו אפס (שלילי למשיכה).");
    if (goalSaved(g) + amount < 0) return fail("המשיכה גבוהה מהסכום שנחסך ביעד.");
    const dep = { id: nextSeq("d", g.deposits.map((d) => d.id)), date: `${pad2(TODAY.d)}.${pad2(TODAY.m)}.${TODAY.y}`, amount: round2(amount) };
    return commit({ goals: state.goals.map((x) => (x.id === id ? { ...x, deposits: [...x.deposits, dep] } : x)) });
  });
}

export function saveAsset(id: string | null, i: { name: string; value: number | null; note: string }): Result {
  return mutate(() => {
    if (!i.name.trim()) return fail("חסר שם לנכס.");
    if (i.value !== null && !(i.value >= 0)) return fail("שווי הנכס לא יכול להיות שלילי.");
    if (id === null) return commit({ assets: [...state.assets, { id: nextSeq("a", state.assets.map((a) => a.id)), name: i.name.trim(), value: i.value, note: i.note.trim() || "הוזן ידנית" }] });
    const a = state.assets.find((x) => x.id === id);
    if (!a) return fail("הנכס לא נמצא.");
    if (a.name === i.name.trim() && a.value === i.value && a.note === (i.note.trim() || a.note)) return fail("לא שונה דבר.");
    return commit({ assets: state.assets.map((x) => (x.id === id ? { ...x, name: i.name.trim(), value: i.value, note: i.note.trim() || x.note } : x)) });
  });
}
export function deleteAsset(id: string): Result {
  return mutate(() => (state.assets.some((a) => a.id === id) ? commit({ assets: state.assets.filter((a) => a.id !== id) }) : fail("הנכס לא נמצא.")));
}

// ---- commitments ----
export function saveRecurring(id: string | null, i: { name: string; amount: number; day: number }): Result {
  return mutate(() => {
    if (!i.name.trim()) return fail("חסר שם לתשלום.");
    if (!(i.amount > 0)) return fail("הסכום חייב להיות גדול מאפס.");
    if (!Number.isInteger(i.day) || i.day < 1 || i.day > 31) return fail("יום בחודש חייב להיות בין 1 ל־31.");
    if (id === null) return commit({ recurring: [...state.recurring, { id: nextSeq("r", state.recurring.map((r) => r.id)), name: i.name.trim(), amount: i.amount, day: i.day, account: "עו״ש ראשי" }] });
    const r = state.recurring.find((x) => x.id === id);
    if (!r) return fail("התשלום לא נמצא.");
    if (r.name === i.name.trim() && r.amount === i.amount && r.day === i.day) return fail("לא שונה דבר.");
    return commit({ recurring: state.recurring.map((x) => (x.id === id ? { ...x, name: i.name.trim(), amount: i.amount, day: i.day } : x)) });
  });
}
export function deleteRecurring(id: string): Result {
  return mutate(() => (state.recurring.some((r) => r.id === id) ? commit({ recurring: state.recurring.filter((r) => r.id !== id) }) : fail("התשלום לא נמצא.")));
}
export function confirmSub(id: string): Result {
  return mutate(() => (state.subs.some((s) => s.id === id && s.status === "candidate") ? commit({ subs: state.subs.map((s) => (s.id === id ? { ...s, status: "active" as const } : s)) }) : fail("המועמד לא נמצא או שכבר אושר.")));
}
export function deleteSub(id: string): Result {
  return mutate(() => (state.subs.some((s) => s.id === id) ? commit({ subs: state.subs.filter((s) => s.id !== id) }) : fail("המנוי לא נמצא.")));
}
export function addReminder(i: { name: string; date: string; amount: number | null }): Result {
  return mutate(() => {
    const dt = parseDateInput(i.date);
    if (!i.name.trim()) return fail("חסר נושא לתזכורת.");
    if (!dt) return fail("התאריך אינו תקין. הפורמט: DD.MM.YYYY.");
    if (i.amount !== null && !(i.amount > 0)) return fail("הסכום חייב להיות גדול מאפס, או ריק.");
    const item: Agenda = { id: nextSeq("ag", state.agenda.map((a) => a.id)), date: `${pad2(dt.d)}.${pad2(dt.m)}.${dt.y}`, name: i.name.trim(), amount: i.amount, kind: i.amount === null ? "unknown" : "estimated", decided: false };
    return commit({ agenda: [...state.agenda, item] });
  });
}
export function decideAgenda(id: string | null, decision: string): Result {
  return mutate(() => {
    if (id === null) {
      if (state.undecidedPast <= 0) return fail("אין תשלומים מהעבר שמחכים להחלטה.");
      return commit({ undecidedPast: state.undecidedPast - 1 });
    }
    if (!state.agenda.some((a) => a.id === id && !a.decided)) return fail("הפריט לא נמצא או שכבר הוחלט.");
    return commit({ agenda: state.agenda.map((a) => (a.id === id ? { ...a, decided: true, decision } : a)) });
  });
}

// ---- alerts ----
export function markAlertsRead(ids: string[]): Result {
  return mutate(() => {
    const fresh = ids.filter((i) => !state.readIds.includes(i));
    return fresh.length === 0 ? fail("אין התראות שלא נקראו.") : commit({ readIds: [...state.readIds, ...fresh] });
  });
}
export function dismissAlert(id: string): Result {
  return mutate(() => (state.dismissed.includes(id) ? fail("ההתראה כבר נסגרה.") : commit({ dismissed: [...state.dismissed, id] })));
}

// ---- settings entities ----
export function addFamily(i: { name: string; relation: string }): Result {
  return mutate(() => (i.name.trim() ? commit({ family: [...state.family, { id: nextSeq("f", state.family.map((f) => f.id)), name: i.name.trim(), relation: i.relation || "בן/בת בית", access: "VIEWER" }] }) : fail("חסר שם.")));
}
export function removeFamily(id: string): Result {
  return mutate(() => (state.family.some((f) => f.id === id) ? commit({ family: state.family.filter((f) => f.id !== id) }) : fail("בן/בת המשפחה לא נמצא/ה.")));
}
export function saveMethod(id: string | null, i: { name: string; type: PayMethod["type"] | "" }): Result {
  return mutate(() => {
    if (!i.name.trim()) return fail("חסר שם.");
    if (i.type === "") return fail("יש לבחור סוג.");
    if (id === null) return commit({ methods: [...state.methods, { id: nextSeq("pm", state.methods.map((m) => m.id)), name: i.name.trim(), type: i.type }] });
    const m = state.methods.find((x) => x.id === id);
    if (!m) return fail("אמצעי התשלום לא נמצא.");
    if (m.name === i.name.trim() && m.type === i.type) return fail("לא שונה דבר.");
    return commit({ methods: state.methods.map((x) => (x.id === id ? { ...x, name: i.name.trim(), type: i.type as PayMethod["type"] } : x)) });
  });
}
export function deleteMethod(id: string): Result {
  return mutate(() => (state.methods.some((m) => m.id === id) ? commit({ methods: state.methods.filter((m) => m.id !== id) }) : fail("אמצעי התשלום לא נמצא.")));
}

export function saveCustomer(id: number | null, i: { name: string; email: string; role: Role }): Result {
  if (actor !== "ADMIN") return fail("רק מנהל/ת יכול/ה לערוך לקוחות.");
  if (!i.name.trim()) return fail("חסר שם.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.email.trim())) return fail("כתובת האימייל אינה תקינה.");
  if (state.customers.some((c) => c.email === i.email.trim() && c.id !== id)) return fail("כתובת האימייל כבר בשימוש.");
  if (id === null) {
    const c: Customer = { id: Math.max(0, ...state.customers.map((x) => x.id)) + 1, name: i.name.trim(), email: i.email.trim(), role: i.role, status: "active", records: 0, net: null, last: null };
    return commit({ customers: [...state.customers, c] });
  }
  const cur = state.customers.find((c) => c.id === id);
  if (!cur) return fail("הלקוח לא נמצא.");
  if (cur.name === i.name.trim() && cur.email === i.email.trim() && cur.role === i.role) return fail("לא שונה דבר.");
  return commit({ customers: state.customers.map((c) => (c.id === id ? { ...c, name: i.name.trim(), email: i.email.trim(), role: i.role } : c)) });
}

// ---- accounts ----
export function closeLoan(id: string, date: string): Result {
  return mutate(() => {
    if (!parseDateInput(date)) return fail("התאריך אינו תקין. הפורמט: DD.MM.YYYY.");
    const l = state.loans.find((x) => x.id === id);
    if (!l || l.closed) return fail("ההלוואה לא נמצאה או שכבר סגורה.");
    return commit({ loans: state.loans.map((x) => (x.id === id ? { ...x, closed: true } : x)) });
  });
}
export function saveLoanOffer(loanId: string, date: string, amount: number): Result {
  return mutate(() => {
    if (!parseDateInput(date)) return fail("התאריך אינו תקין. הפורמט: DD.MM.YYYY.");
    if (!(amount > 0)) return fail("סכום ההצעה חייב להיות גדול מאפס.");
    return commit({ loanOffers: [...state.loanOffers.filter((o) => o.loanId !== loanId), { loanId, date, amount }] });
  });
}
export function removeDoc(id: string): Result {
  return mutate(() => (state.docs.some((d) => d.id === id) ? commit({ docs: state.docs.filter((d) => d.id !== id) }) : fail("המסמך לא נמצא.")));
}
export function decideImportRow(row: string, decision: string): Result {
  return mutate(() => {
    if (!decision) return fail("יש לבחור החלטה.");
    if (state.importDecisions[row] === decision) return fail("זו כבר ההחלטה השמורה. לא שונה דבר.");
    return commit({ importDecisions: { ...state.importDecisions, [row]: decision } });
  });
}
export function saveCard(id: string | null, i: { issuer: string; last4: string; day: string }): Result {
  return mutate(() => {
    if (!i.issuer) return fail("יש לבחור חברת אשראי.");
    if (!/^\d{4}$/.test(i.last4)) return fail("יש להזין 4 ספרות.");
    const day = i.day.trim() === "" ? null : Number(i.day);
    if (day !== null && (!Number.isInteger(day) || day < 1 || day > 31)) return fail("יום חיוב חייב להיות בין 1 ל־31.");
    const issuerName = i.issuer === "visa" ? "ויזה" : i.issuer === "mc" ? "מאסטרקארד" : "אמריקן אקספרס";
    const chargeDate = day === null ? null : `${pad2(day)}.01.2027`;
    if (id === null) {
      const card: CardInfo = { id: `${i.issuer}${i.last4}`, issuer: issuerName, last4: i.last4, art: (state.cards.length % 3) as 0 | 1 | 2, nextAmount: null, nextAmountKind: "unknown", chargeDate, purchasesThrough: "לא ידוע", billingNote: chargeDate ? `החיוב בבנק ב־${day} לחודש.` : "מועד החיוב עוד לא ידוע.", statements: [] };
      return commit({ cards: [...state.cards, card] });
    }
    const c = state.cards.find((x) => x.id === id);
    if (!c) return fail("הכרטיס לא נמצא.");
    if (c.issuer === issuerName && c.last4 === i.last4 && c.chargeDate === chargeDate) return fail("לא שונה דבר.");
    return commit({ cards: state.cards.map((x) => (x.id === id ? { ...x, issuer: issuerName, last4: i.last4, chargeDate } : x)) });
  });
}

// ---- card settlement (feature-gated in the product; the preview mode here is a labeled sandbox) ----
export function settleCandidates(s: MockState, mk: string): SettleCandidate[] {
  return s.txns.filter((t) => t.mk === mk && t.exclude === "card_settlement" && t.amount !== null).flatMap((t): SettleCandidate[] => {
    const key = Object.keys(CYCLES).find((k) => t.desc.includes(k));
    if (!key || t.amount === null) return [];
    const cy = CYCLES[key];
    const rec = s.settlements.find((r) => r.bankTxnId === t.id);
    return [{ id: `sc${t.id}`, bankTxnId: t.id, bankDate: t.date, bankDesc: t.desc, amount: t.amount, cardId: key, cardName: cy.cardName, chargeDate: cy.chargeDate, cycleTotal: cy.total, difference: round2(t.amount - cy.total), status: rec ? rec.status : "open" }];
  });
}
export function settleDecide(candidateId: string, kind: "approved" | "rejected", picked: string[], token: number): Result {
  return mutate(() => {
    if (token !== state.settleRev) return fail("הנתונים השתנו מאז התצוגה המקדימה. יש לחשב אותה מחדש. לא בוצע שינוי.");
    const c = settleCandidates(state, "2026-12").find((x) => x.id === candidateId);
    if (!c || c.status !== "open") return fail("ההתאמה כבר טופלה או לא נמצאה.");
    const explained = sum((CYCLES[c.cardId]?.options ?? []).filter((o) => picked.includes(o.id)).map((o) => o.amount));
    if (kind === "approved" && Math.abs(c.difference - explained) > 0.004) return fail("ההפרש עדיין לא מוסבר במלואו, ולכן אי אפשר לאשר.");
    return commit({ settlements: [...state.settlements, { id: `st${c.bankTxnId}`, bankTxnId: c.bankTxnId, cardId: c.cardId, chargeDate: c.chargeDate, amount: c.amount, status: kind }], settleRev: state.settleRev + 1 });
  });
}
export function settleRevoke(candidateId: string): Result {
  return mutate(() => {
    const rec = state.settlements.find((r) => `sc${r.bankTxnId}` === candidateId && r.status === "approved");
    if (!rec) return fail("אין התאמה מאושרת לביטול.");
    return commit({ settlements: state.settlements.map((r) => (r === rec ? { ...r, status: "revoked" as const } : r)), settleRev: state.settleRev + 1 });
  });
}
/** Sandbox control: simulates the source data changing after a preview, to show the stale guard. */
export function settleSimulateChange(): Result {
  return mutate(() => commit({ settleRev: state.settleRev + 1 }));
}

// ---- bank-row classification (labels only: these rows are separate from the counted month totals) ----
export const OUT_CLASSES: { value: string; label: string }[] = [
  { value: "expense", label: "הוצאה" }, { value: "cash_withdrawal", label: "משיכת מזומן" }, { value: "transfer_out", label: "העברה לאחרים" }, { value: "gift", label: "מתנה" },
  { value: "internal_transfer", label: "העברה בין חשבונות שלי" }, { value: "savings", label: "הפקדה לחיסכון — לא הוצאה" }, { value: "loan_repayment", label: "החזר הלוואה — דורש התאמה" }, { value: "pending", label: "ממתין לסיווג" },
];
export const IN_CLASSES: { value: string; label: string }[] = [
  { value: "salary", label: "משכורת" }, { value: "business", label: "עבודה / לקוחות" }, { value: "allowance", label: "קצבה / מענק" }, { value: "interest", label: "ריבית זכות" },
  { value: "extra", label: "הכנסה אחרת" }, { value: "loan", label: "הלוואה שהתקבלה — לא הכנסה" }, { value: "reimbursement", label: "החזר כספי" }, { value: "pending", label: "ממתין לסיווג" },
];
export function classifyBankRows(ids: string[], bucket: string): Result {
  return mutate(() => {
    const rows = state.bankRows.filter((r) => ids.includes(r.id));
    if (rows.length === 0) return fail("לא נבחרו שורות.");
    if (!bucket || bucket === "pending") return fail("יש לבחור סיווג.");
    if (rows.every((r) => r.bucket === bucket && r.manual)) return fail("השורות כבר מסווגות כך. לא שונה דבר.");
    return commit({ bankRows: state.bankRows.map((r) => (ids.includes(r.id) ? { ...r, bucket, manual: true } : r)) });
  });
}
export function revertBankRows(ids: string[]): Result {
  return mutate(() => {
    const manual = state.bankRows.filter((r) => ids.includes(r.id) && r.manual);
    if (manual.length === 0) return fail("אין סיווג ידני לביטול בשורות שנבחרו.");
    return commit({ bankRows: state.bankRows.map((r) => (manual.some((m) => m.id === r.id) ? { ...r, bucket: "pending", manual: false } : r)) });
  });
}
export function tieCash(withdrawalId: string, txnIds: number[]): Result {
  return mutate(() => {
    const w = state.bankRows.find((r) => r.id === withdrawalId);
    if (!w || w.bucket !== "cash_withdrawal") return fail("יש לסווג קודם את השורה כמשיכת מזומן.");
    const free = txnIds.filter((id) => !state.cashTies.some((t) => t.txnId === id));
    if (free.length === 0) return fail("לא נבחרו הוצאות מזומן פנויות.");
    const tied = sum(state.txns.filter((t) => free.includes(t.id)).map((t) => t.amount ?? 0));
    const already = sum(state.txns.filter((t) => state.cashTies.some((x) => x.withdrawalId === withdrawalId && x.txnId === t.id)).map((t) => t.amount ?? 0));
    if (tied + already > w.amount) return fail("סכום ההוצאות גבוה מסכום המשיכה.");
    return commit({ cashTies: [...state.cashTies, ...free.map((txnId): CashTie => ({ withdrawalId, txnId }))] });
  });
}
export function untieCash(withdrawalId: string): Result {
  return mutate(() => (state.cashTies.some((t) => t.withdrawalId === withdrawalId) ? commit({ cashTies: state.cashTies.filter((t) => t.withdrawalId !== withdrawalId) }) : fail("אין שיוך לביטול.")));
}

export function setMark(key: string, value: string, alreadyText: string): Result {
  return mutate(() => (state.marks[key] === value ? fail(alreadyText) : commit({ marks: { ...state.marks, [key]: value } })));
}

/** Approving an import is the only place file rows enter the store: new rows only, duplicates stay out. */
export function approveImport(fileName: string, rows: { desc: string; date: string; amount: number }[]): Result {
  return mutate(() => {
    if (!fileName.trim()) return fail("לא נבחר קובץ.");
    if (state.docs.some((d) => d.name === fileName)) return fail("הקובץ הזה כבר הועלה ואושר. לא נוסף דבר.");
    if (rows.length === 0) return fail("אין שורות חדשות להוספה.");
    let id = state.nextId;
    const added: Txn[] = rows.map((r): Txn => {
      const hit = winningRule(state.rules, r.desc);
      return { id: id++, date: r.date, desc: r.desc, category: hit?.categoryId ?? null, amount: r.amount, direction: "expense", source: "credit", account: "ויזה 4821", pending: false, mk: "2026-12", assign: hit ? "חוק" : "ללא", ruleId: hit?.id };
    });
    const doc: DocItem = { id: nextSeq("d", state.docs.map((x) => x.id)), name: fileName, kind: "דוח כרטיס", added: "15.12.2026", rows: rows.length, landed: "דצמבר 2026" };
    return commit({ txns: [...added, ...state.txns], nextId: id, docs: [doc, ...state.docs] }, String(rows.length));
  });
}
