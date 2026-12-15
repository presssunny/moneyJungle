import { z } from "zod";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { formatILS, round2 } from "../../utils/money.utils";
import { incomeClassification } from "../bank/incomeClassification.service";
import { outgoingClassification } from "../bank/outgoingClassification.service";
import { creditBilling } from "../credit/creditBilling.service";
import { loanReconciliation } from "../loans/loanReconciliation.service";
import { scanForAlerts } from "./alertsScanner.service";
import { accountBalanceService } from "../bank/accountBalance.service";
import { obligations } from "../finance/obligations.service";
import { sourceKeyOf } from "../journey/funding.service";

/**
 * M7.2 notification centre. Reads money, never moves it: every finding has a stable per-user evidence key (one row
 * under any race — the unique index decides), an amount only when one is known, and the certainty of that amount.
 * A source that fails resolves nothing it owns; an explicit dismissal is kept; a resolved finding that returns reopens
 * the same row. Reminders before a due date are staged by offset (d7 → d3 → d1 → d0) and never step backwards.
 */
export const NOTIFICATION_TYPES = [
  "card_debit_upcoming", "fixed_repayment_upcoming", "loan_installment_upcoming", "loan_installment_unverified",
  "card_repayment_unmatched", "loan_repayment_unmatched", "payment_reminder", "bank_pending_review",
  "card_billing_unknown", "card_billing_outdated", "card_identity_ambiguous", "card_high_utilization", "card_financing_increase", "balance_insufficient",
  // Pre-existing scanner types, kept and switchable too.
  "budget_overrun", "high_credit_charge", "duplicate_transaction", "upcoming_payment", "balance_drop", "uncategorized_expense", "expensive_loan",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
type Certainty = "verified" | "user_reported" | "estimated" | "unknown";
type Severity = "info" | "warning" | "critical";
type Source = "cards" | "loans" | "reminders" | "pending" | "balance" | "legacy";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "תאריך לא תקין");
export const preferencesSchema = z.object({
  version: z.literal(1),
  leadDays: z.array(z.number().int().min(1).max(60)).min(1).max(5).refine((a) => new Set(a).size === a.length, "ימים כפולים"),
  paymentDay: z.boolean(),
  minAmount: z.number().min(0).max(100_000_000),
  types: z.partialRecord(z.enum(NOTIFICATION_TYPES), z.boolean()),
}).strict();
export type NotificationPreferences = z.infer<typeof preferencesSchema>;
export const DEFAULT_PREFERENCES: NotificationPreferences = { version: 1, leadDays: [7, 3, 1], paymentDay: false, minAmount: 0, types: {} };
export const listQuery = z.object({
  asOf: day.optional(), type: z.enum(NOTIFICATION_TYPES).optional(), severity: z.enum(["info", "warning", "critical"]).optional(),
  unread: z.union([z.boolean(), z.enum(["1", "0", "true", "false"]).transform((v) => v === "1" || v === "true")]).optional(),
  includeHidden: z.union([z.boolean(), z.enum(["1", "0", "true", "false"]).transform((v) => v === "1" || v === "true")]).optional(),
}).strict();
export const readSchema = z.object({ id: z.number().int().positive(), read: z.boolean() }).strict();
export const dismissSchema = z.object({ id: z.number().int().positive(), confirm: z.literal(true, { error: "יש לאשר במפורש את ההסתרה" }) }).strict();
export const snoozeSchema = z.object({ id: z.number().int().positive(), until: day, confirm: z.literal(true, { error: "יש לאשר במפורש את הדחייה" }) }).strict();

const SOURCES: Record<Source, readonly NotificationType[]> = {
  cards: ["card_debit_upcoming", "fixed_repayment_upcoming", "card_repayment_unmatched", "card_billing_unknown", "card_billing_outdated", "card_identity_ambiguous", "card_high_utilization", "card_financing_increase"],
  loans: ["loan_installment_upcoming", "loan_installment_unverified", "loan_repayment_unmatched"],
  reminders: ["payment_reminder"],
  pending: ["bank_pending_review"],
  balance: ["balance_insufficient"],
  legacy: [], // the existing scanner keeps its own lifecycle
};
const LINKS: Partial<Record<NotificationType, string>> = {
  card_debit_upcoming: "/credit", fixed_repayment_upcoming: "/credit", card_repayment_unmatched: "/credit", card_billing_unknown: "/credit", card_billing_outdated: "/credit",
  card_identity_ambiguous: "/credit", card_high_utilization: "/credit", card_financing_increase: "/credit", high_credit_charge: "/credit",
  loan_installment_upcoming: "/loans", loan_installment_unverified: "/loans", loan_repayment_unmatched: "/loans", expensive_loan: "/loans",
  payment_reminder: "/commitments?tab=calendar", balance_insufficient: "/accounts?tab=bank", budget_overrun: "/budgets", uncategorized_expense: "/expenses", duplicate_transaction: "/review", upcoming_payment: "/commitments?tab=calendar",
};
const CERTAINTY_TEXT: Record<Certainty, string> = { verified: "מאומת מהמקור", user_reported: "לפי הדיווח שלך", estimated: "הערכה", unknown: "לא ידוע" };
/** Upcoming and unmatched findings further back than this are history, not alerts — bounds growth on long schedules. */
const LOOKBACK_DAYS = 90;
const STALE_STATEMENT_DAYS = 60;
const UTILIZATION_WARN = 0.8;
const THROTTLE_MS = 60_000;

// Meta (amount, certainty, link) rides at the end of the message: no new columns beyond the approved lifecycle ones.
const META = /\n⟦(\{.*\})⟧$/s;
const withMeta = (text: string, meta: { a: number | null; c: Certainty }) => `${text}\n⟦${JSON.stringify(meta)}⟧`;
function readMeta(message: string): { text: string; amount: number | null; certainty: Certainty | null } {
  const m = META.exec(message);
  if (!m) return { text: message, amount: null, certainty: null };
  try {
    const meta = JSON.parse(m[1]!) as { a?: unknown; c?: unknown };
    return { text: message.slice(0, m.index), amount: typeof meta.a === "number" ? meta.a : null, certainty: (["verified", "user_reported", "estimated", "unknown"] as const).find((c) => c === meta.c) ?? null };
  } catch { return { text: message, amount: null, certainty: null }; }
}

interface Finding { key: string; type: NotificationType; title: string; text: string; severity: Severity; amount: number | null; certainty: Certainty; stage?: { obligation: string; offset: number } }
const iso = (d: Date) => d.toISOString().slice(0, 10);
const at = (s: string) => new Date(`${s}T00:00:00.000Z`);
const daysBetween = (from: string, to: string) => Math.round((at(to).getTime() - at(from).getTime()) / 864e5);
const dm = (s: string) => `${Number(s.slice(8, 10))}/${Number(s.slice(5, 7))}`;
const money = (amount: number | null) => (amount === null ? "סכום לא ידוע" : formatILS(round2(amount)));
const tag = (c: Certainty) => ` (${CERTAINTY_TEXT[c]})`;

/** The reminder stage for a due date: the tightest lead offset that already applies; d0 on the day itself if asked. */
function stageOf(asOf: string, due: string, prefs: NotificationPreferences): number | null {
  const days = daysBetween(asOf, due);
  if (days < 0) return null;
  if (days === 0 && prefs.paymentDay) return 0;
  const fit = [...prefs.leadDays].sort((a, b) => a - b).find((o) => days <= o);
  return fit === undefined ? null : fit;
}
function upcoming(obligation: string, asOf: string, due: string, prefs: NotificationPreferences, f: Omit<Finding, "key" | "stage" | "severity">): Finding | null {
  const offset = stageOf(asOf, due, prefs);
  if (offset === null) return null;
  return { ...f, key: `${obligation}:d${offset}`, severity: offset <= 1 ? "warning" : "info", stage: { obligation, offset } };
}

async function cardFindings(userId: number, asOf: string, prefs: NotificationPreferences): Promise<Finding[]> {
  const view = await creditBilling.overview(userId, { asOf });
  const out: Finding[] = [];
  for (const c of view.cards) {
    const label = `${c.name} · ${c.lastFour ?? "ספרות לא ידועות"}`;
    const next = c.nextScheduledDebit;
    if (next && next.amount > 0) {
      const f = upcoming(`card-debit:${next.statementId}:${next.dueDate}`, asOf, next.dueDate, prefs, { type: "card_debit_upcoming", title: `חיוב כרטיס קרוב: ${label}`,
        text: `${money(next.amount)} ייגבו מהבנק ב־${dm(next.dueDate)} לפי דף החיוב${tag(next.certainty)}.`, amount: next.amount, certainty: next.certainty });
      if (f) out.push(f);
    }
    const t = c.terms;
    if (!next && t && t.billingModel === "fixed_repayment" && t.fixedRepayment !== null && t.billingDay !== null) {
      const [y, m] = [Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7))];
      const dateIn = (yy: number, mm: number) => { const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();return iso(new Date(Date.UTC(yy, mm - 1, Math.min(t.billingDay!, last)))); };
      let due = dateIn(y, m);
      if (due < asOf) due = m === 12 ? dateIn(y + 1, 1) : dateIn(y, m + 1);
      if (!t.effectiveTo || due <= t.effectiveTo) {
        const f = upcoming(`fixed-repayment:${c.cardId}:${due}`, asOf, due, prefs, { type: "fixed_repayment_upcoming", title: `החזר קבוע קרוב: ${label}`,
          text: `החזר קבוע של ${money(t.fixedRepayment)} צפוי ב־${dm(due)}${tag(t.certainty)}. אין דף חיוב שמאשר את הסכום.`, amount: t.fixedRepayment, certainty: t.certainty });
        if (f) out.push(f);
      }
    }
    const latest = [...c.statements].sort((a, b) => (a.closingDate < b.closingDate ? 1 : -1))[0];
    // Unknown model matters only while no statement prints what will be debited.
    const printed = !!latest?.scheduled && latest.scheduled.certainty !== "estimated";
    if (c.billingModel === "unknown" && !printed) out.push({ key: `card-billing-unknown:${c.cardId}`, type: "card_billing_unknown", title: `מודל החיוב לא ידוע: ${label}`, severity: "info", amount: null, certainty: "unknown",
      text: "לא ידוע אם הכרטיס נגבה במלואו, בהחזר קבוע או באשראי מתגלגל, ואין דף חיוב שמציין את החיוב — לכן החוב והחיוב הבא שלו לא מחושבים." });
    if (latest && daysBetween(latest.closingDate, asOf) > STALE_STATEMENT_DAYS) out.push({ key: `card-billing-outdated:${c.cardId}:${latest.closingDate}`, type: "card_billing_outdated",
      title: `נתוני החיוב ישנים: ${label}`, severity: "info", amount: null, certainty: "unknown", text: `דף החיוב האחרון נסגר ב־${dm(latest.closingDate)}. היתרה והחיוב הבא עלולים להיות לא עדכניים.` });
    const o = c.outstanding, lim = c.creditLimit;
    if (o && lim && o.certainty === "verified" && lim.certainty === "verified" && lim.amount > 0 && daysBetween(o.asOf, asOf) <= STALE_STATEMENT_DAYS && o.amount / lim.amount >= UTILIZATION_WARN)
      out.push({ key: `card-utilization:${c.cardId}:${o.statementId}`, type: "card_high_utilization", title: `ניצול מסגרת גבוה: ${label}`, severity: "warning", amount: o.amount, certainty: "verified",
        text: `יתרה של ${formatILS(o.amount)} מתוך מסגרת של ${formatILS(lim.amount)} (${Math.round((o.amount / lim.amount) * 100)}%) לפי דף החיוב מ־${dm(o.asOf)}.` });
    // Only two consecutive printed statements are comparable evidence; card rows (revolving ± transfers) are not.
    const [cur, prev] = [...c.statements].sort((a, b) => (a.closingDate < b.closingDate ? 1 : -1));
    const nowCost = cur?.financingCharges ?? null, prevCost = prev?.financingCharges ?? null;
    if (cur && nowCost !== null && prevCost !== null && nowCost > prevCost)
      out.push({ key: `card-financing-up:${c.cardId}:${cur.id}`, type: "card_financing_increase", title: `עלות המימון עלתה: ${label}`, severity: "info", amount: nowCost, certainty: cur.certainty,
        text: `ריבית ועמלות מימון בדף החיוב עלו מ־${formatILS(prevCost)} ל־${formatILS(nowCost)}${tag(cur.certainty)}.` });
  }
  const groups = new Map<string, typeof view.cards>();
  // Unknown digits say nothing about identity (C2): such a card is never grouped with another.
  for (const c of view.cards) if (c.lastFour !== null) groups.set(`${c.issuer}|${c.lastFour}`, [...(groups.get(`${c.issuer}|${c.lastFour}`) ?? []), c]);
  for (const g of groups.values()) if (g.length > 1) {
    const ids = g.map((c) => c.cardId).sort((a, b) => a - b);
    out.push({ key: `card-identity:${ids.join("-")}`, type: "card_identity_ambiguous", title: `כמה כרטיסים מסתיימים ב־${g[0]!.lastFour}`, severity: "warning", amount: null, certainty: "unknown",
      text: `${g.map((c) => c.name).join(", ")}: ייתכן שזה אותו כרטיס או כרטיסים שונים. הם לא מאוחדים אוטומטית — כדאי לבדוק לאיזה כרטיס שייך כל תשלום.` });
  }
  for (const r of view.unmatchedRepayments) if (daysBetween(r.date, asOf) <= LOOKBACK_DAYS && r.date <= asOf)
    out.push({ key: `card-unmatched:${r.id}`, type: "card_repayment_unmatched", title: "תשלום כרטיס שלא שויך לדף חיוב", severity: "info", amount: r.remaining, certainty: "verified",
      text: `${formatILS(r.remaining)} מ־${dm(r.date)} ("${r.description.slice(0, 40)}") לא שויכו לדף חיוב. שיוך מוכיח תשלום בלבד.` });
  return out;
}

async function loanFindings(userId: number, asOf: string, prefs: NotificationPreferences): Promise<Finding[]> {
  const view = await loanReconciliation.overview(userId, { asOf });
  const out: Finding[] = [];
  for (const l of view.loans) {
    // Only the bank's own schedule file is the source's figure; a repeated last debit or a computed schedule is an estimate
    // (same rule as finance/obligations.service).
    const certainty: Certainty = l.scheduleSource === "bank_file" ? "verified" : "estimated";
    for (const e of l.installments) {
      if (e.status === "overdue_unverified" && daysBetween(e.date, asOf) <= LOOKBACK_DAYS)
        out.push({ key: `loan-unverified:${e.entryId}`, type: "loan_installment_unverified", title: `תשלום הלוואה לא אומת: ${l.name}`, severity: "warning", amount: e.total, certainty: "unknown",
          text: `לא נמצא תשלום מאומת לתשלום ${e.number} (${formatILS(e.total)}) שמועדו ${dm(e.date)}. ייתכן ששולם ועדיין לא שויך.` });
      if (e.status === "scheduled") {
        const f = upcoming(`loan-due:${e.entryId}:${e.date}`, asOf, e.date, prefs, { type: "loan_installment_upcoming", title: `תשלום הלוואה קרוב: ${l.name}`,
          text: `תשלום ${e.number} של ${formatILS(e.total)} לפי לוח הסילוקין ב־${dm(e.date)}${tag(certainty)}.`, amount: e.total, certainty });
        if (f) out.push(f);
      }
    }
  }
  for (const r of view.unmatchedBank) if (daysBetween(r.date, asOf) <= LOOKBACK_DAYS && r.date <= asOf)
    out.push({ key: `loan-unmatched:${r.id}`, type: "loan_repayment_unmatched", title: "תשלום הלוואה שלא שויך", severity: "info", amount: r.amount, certainty: "verified",
      text: `${formatILS(r.amount)} מ־${dm(r.date)} ("${r.description.slice(0, 40)}") לא שויכו לתשלום בלוח הסילוקין.` });
  return out;
}

async function reminderFindings(userId: number, asOf: string, prefs: NotificationPreferences): Promise<Finding[]> {
  const horizon = new Date(at(asOf).getTime() + Math.max(...prefs.leadDays) * 864e5);
  const rows = await prisma.reminder.findMany({ where: { userId, isActive: true, eventDate: { gte: at(asOf), lte: horizon } } });
  return rows.flatMap((r) => {
    const date = iso(r.eventDate), amount = r.estimatedAmount === null ? null : round2(Number(r.estimatedAmount));
    const f = upcoming(`reminder:${r.id}:${date}`, asOf, date, prefs, { type: "payment_reminder", title: `תזכורת: ${r.title}`, amount, certainty: amount === null ? "unknown" : "user_reported",
      text: `${dm(date)} · ${amount === null ? "הסכום לא ידוע" : `סכום משוער ${formatILS(amount)}`}${r.description ? ` · ${r.description}` : ""}` });
    return f ? [f] : [];
  });
}

async function pendingFindings(userId: number, asOf: string): Promise<Finding[]> {
  const [inc, outg] = await Promise.all([incomeClassification.overview(userId, {}), outgoingClassification.overview(userId, {})]);
  const month = asOf.slice(0, 7), out: Finding[] = [];
  if (inc.totals.pending.count > 0) out.push({ key: `pending-in:${month}`, type: "bank_pending_review", title: "תקבולים בבנק ממתינים לסיווג", severity: "info", amount: inc.totals.pending.amount, certainty: "verified",
    text: `${inc.totals.pending.count} תקבולים בסך ${formatILS(inc.totals.pending.amount)} עדיין לא סווגו — הם לא נספרים כהכנסה עד שתחליטי.` });
  if (outg.totals.pending.count > 0) out.push({ key: `pending-out:${month}`, type: "bank_pending_review", title: "תשלומים מהבנק ממתינים לסיווג", severity: "info", amount: outg.totals.pending.amount, certainty: "verified",
    text: `${outg.totals.pending.count} תשלומים בסך ${formatILS(outg.totals.pending.amount)} עדיין לא סווגו — הם לא נספרים כהוצאה עד שתחליטי.` });
  return out;
}

const BALANCE_HORIZON_DAYS = 14;
const BALANCE_FRESH_DAYS = 7;
/**
 * Insufficient balance (M7.5) — raised only when the forecast can stand behind it: the spending account is chosen,
 * its balance is anchored on a printed or stated balance at most a week old, every obligation in the next two weeks
 * has a known amount and an account she assigned, and no source failed. Anything less raises nothing.
 */
async function balanceFindings(userId: number, asOf: string): Promise<Finding[]> {
  const profile = await prisma.financialProfile.findUnique({ where: { userId }, select: { spendingAccountId: true } });
  if (!profile?.spendingAccountId) return [];
  const accountId = profile.spendingAccountId;
  const bal = await accountBalanceService.derive(userId, accountId, at(asOf));
  if (bal.basis !== "statement" || bal.balance === null || !bal.anchor || daysBetween(bal.anchor.coverageTo, asOf) > BALANCE_FRESH_DAYS) return [];
  const ob = await obligations(userId, { from: at(asOf), to: new Date(at(asOf).getTime() + BALANCE_HORIZON_DAYS * 864e5) });
  if (!ob.coverage.complete || ob.events.some((e) => e.amount === null)) return [];
  const assigned = new Map((await prisma.fundingAssignment.findMany({ where: { userId }, select: { sourceKey: true, bankAccountId: true } })).map((a) => [a.sourceKey, a.bankAccountId]));
  const sources = ob.events.map((e) => sourceKeyOf(e.key ?? ""));
  if (sources.some((s) => !s || !assigned.has(s))) return [];
  let running = bal.balance;
  for (const [i, e] of ob.events.entries()) {
    if (assigned.get(sources[i]!) !== accountId) continue;
    running = round2(running - e.amount!);
    if (running < 0) {
      const date = e.date.slice(0, 10);
      return [{ key: `balance-short:${accountId}:${date}`, type: "balance_insufficient", title: "ייתכן שהיתרה לא תספיק", severity: "critical", amount: round2(-running), certainty: "estimated",
        text: `לפי היתרה מ־${dm(bal.anchor.coverageTo)} (${formatILS(bal.balance)}) והתשלומים המשויכים לחשבון, ב־${dm(date)} חסרים כ־${formatILS(round2(-running))}.` }];
    }
  }
  return [];
}

const lastScan = new Map<number, number>();

async function loadPreferences(userId: number): Promise<NotificationPreferences> {
  const s = await prisma.settings.findUnique({ where: { userId }, select: { notificationsJson: true } });
  const parsed = preferencesSchema.safeParse(s?.notificationsJson);
  return parsed.success ? parsed.data : { ...DEFAULT_PREFERENCES, leadDays: [...DEFAULT_PREFERENCES.leadDays], types: {} };
}
async function owned(userId: number, id: number) {
  const row = await prisma.alert.findFirst({ where: { id, userId } });
  if (!row) throw ApiError.notFound("ההתראה לא נמצאה");
  return row;
}
const stateOf = (r: { withdrawnAt: Date | null; dismissedAt: Date | null; snoozedUntil: Date | null }, now: Date) =>
  r.dismissedAt ? "dismissed" : r.withdrawnAt ? "resolved" : r.snoozedUntil && r.snoozedUntil > now ? "snoozed" : "active";

export const notifications = {
  /** A financial change happened: the next scan must not be skipped by the throttle. */
  invalidate(userId: number) { lastScan.delete(userId); },

  async scan(userId: number, opts: { asOf?: string; force?: boolean } = {}) {
    const last = lastScan.get(userId);
    if (!opts.force && last !== undefined && Date.now() - last < THROTTLE_MS) return { skipped: true, complete: true, failed: [] as Source[], created: 0, updated: 0, resolved: 0 };
    lastScan.set(userId, Date.now());
    const asOf = opts.asOf ?? iso(new Date());
    const prefs = await loadPreferences(userId);
    const enabled = (t: NotificationType) => prefs.types[t] !== false;
    const failed: Source[] = [];
    const run = async (source: Source, fn: () => Promise<Finding[]>) => { try { return await fn(); } catch { failed.push(source);return []; } };
    const [cards, loans, reminders, pending, balance] = await Promise.all([
      run("cards", () => cardFindings(userId, asOf, prefs)), run("loans", () => loanFindings(userId, asOf, prefs)),
      run("reminders", () => reminderFindings(userId, asOf, prefs)), run("pending", () => pendingFindings(userId, asOf)),
      run("balance", () => balanceFindings(userId, asOf)),
    ]);
    await run("legacy", async () => { await scanForAlerts(userId);return []; });
    const findings = [...cards, ...loans, ...reminders, ...pending, ...balance].filter((f) => enabled(f.type));

    const existing = await prisma.alert.findMany({ where: { userId, evidenceKey: { not: null } } });
    const byKey = new Map(existing.map((a) => [a.evidenceKey!, a]));
    // Never step back: if a tighter stage of the same obligation is already raised (or dismissed), that one stands.
    for (const f of findings) {
      if (!f.stage) continue;
      const prefix = `${f.stage.obligation}:d`;
      const tighter = existing.filter((a) => a.evidenceKey!.startsWith(prefix) && !a.withdrawnAt && Number(a.evidenceKey!.slice(prefix.length)) < f.stage!.offset)
        .sort((a, b) => Number(a.evidenceKey!.slice(prefix.length)) - Number(b.evidenceKey!.slice(prefix.length)))[0];
      if (tighter) f.key = tighter.evidenceKey!;
    }
    const unique = [...new Map(findings.map((f) => [f.key, f])).values()];
    const fresh = unique.filter((f) => !byKey.has(f.key));
    const created = fresh.length ? (await prisma.alert.createMany({ skipDuplicates: true, data: fresh.map((f) => ({ userId, type: f.type, title: f.title, severity: f.severity, evidenceKey: f.key,
      message: withMeta(f.text, { a: f.amount, c: f.certainty }) })) })).count : 0;
    let updated = 0;
    for (const f of unique) {
      const row = byKey.get(f.key);
      if (!row || row.dismissedAt) continue; // her dismissal stands
      const message = withMeta(f.text, { a: f.amount, c: f.certainty });
      const patch = { ...(row.withdrawnAt ? { withdrawnAt: null, isRead: false } : {}), ...(row.title !== f.title ? { title: f.title } : {}),
        ...(row.message !== message ? { message } : {}), ...(row.severity !== f.severity ? { severity: f.severity } : {}) };
      if (Object.keys(patch).length) { await prisma.alert.update({ where: { id: row.id }, data: patch });updated++; }
    }
    // Resolve only what a source that answered no longer sees — never on a failure, never for a switched-off type.
    const seen = new Set(unique.map((f) => f.key));
    const answered = (Object.keys(SOURCES) as Source[]).filter((s) => !failed.includes(s)).flatMap((s) => SOURCES[s]).filter(enabled) as string[];
    const stale = existing.filter((a) => !a.withdrawnAt && answered.includes(a.type) && !seen.has(a.evidenceKey!)).map((a) => a.id);
    const resolved = stale.length ? (await prisma.alert.updateMany({ where: { id: { in: stale }, userId, withdrawnAt: null }, data: { withdrawnAt: new Date() } })).count : 0;
    return { skipped: false, complete: failed.length === 0, failed, created, updated, resolved };
  },

  async list(userId: number, query: z.input<typeof listQuery> = {}) {
    const q = listQuery.parse(query);
    await notifications.scan(userId, q.asOf ? { asOf: q.asOf } : {});
    const prefs = await loadPreferences(userId);
    const now = q.asOf ? at(q.asOf) : new Date();
    const rows = await prisma.alert.findMany({ where: { userId, ...(q.type ? { type: q.type } : {}), ...(q.severity ? { severity: q.severity } : {}), ...(q.unread ? { isRead: false } : {}),
      ...(q.includeHidden ? {} : { withdrawnAt: null, dismissedAt: null }) }, orderBy: { createdAt: "desc" }, take: 300 });
    const alerts = rows.map((r) => {
      const meta = readMeta(r.message);
      return { id: r.id, type: r.type, title: r.title, message: meta.text, severity: r.severity, isRead: r.isRead, createdAt: r.createdAt.toISOString(), evidenceKey: r.evidenceKey,
        amount: meta.amount, certainty: meta.certainty, link: LINKS[r.type as NotificationType] ?? null, state: stateOf(r, now), snoozedUntil: r.snoozedUntil ? iso(r.snoozedUntil) : null };
    }).filter((a) => q.includeHidden || (a.state === "active" && prefs.types[a.type as NotificationType] !== false && (a.amount === null || a.amount >= prefs.minAmount)));
    const count = (s: Severity) => alerts.filter((a) => a.state === "active" && a.severity === s).length;
    return { asOf: iso(now), alerts, preferences: prefs,
      counts: { total: alerts.filter((a) => a.state === "active").length, unread: alerts.filter((a) => a.state === "active" && !a.isRead).length, critical: count("critical"), warning: count("warning"), info: count("info") } };
  },

  async markRead(userId: number, body: unknown) {
    const { id, read } = readSchema.parse(body);
    await owned(userId, id);
    return prisma.alert.update({ where: { id }, data: { isRead: read } });
  },
  async markAllRead(userId: number) { return prisma.alert.updateMany({ where: { userId, isRead: false }, data: { isRead: true } }); },
  async dismiss(userId: number, body: unknown) {
    const { id } = dismissSchema.parse(body);
    const row = await owned(userId, id);
    return row.dismissedAt ? row : prisma.alert.update({ where: { id }, data: { dismissedAt: new Date(), isRead: true } });
  },
  async snooze(userId: number, body: unknown) {
    const { id, until } = snoozeSchema.parse(body);
    await owned(userId, id);
    return prisma.alert.update({ where: { id }, data: { snoozedUntil: at(until) } });
  },
  getPreferences: loadPreferences,
  async setPreferences(userId: number, body: unknown) {
    const prefs = preferencesSchema.parse(body);
    const json = { ...prefs, leadDays: [...prefs.leadDays], types: Object.fromEntries(Object.entries(prefs.types).filter((e): e is [string, boolean] => typeof e[1] === "boolean")) };
    await prisma.settings.upsert({ where: { userId }, create: { userId, notificationsJson: json }, update: { notificationsJson: json } });
    notifications.invalidate(userId);
    return prefs;
  },
};
