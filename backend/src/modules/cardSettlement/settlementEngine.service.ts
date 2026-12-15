import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { prisma, withFinancialTransaction } from "../../config/database";
import { env } from "../../config/env";
import { Prisma } from "../../../generated/prisma/client";
import { ApiError } from "../../utils/ApiError";
import { decimalToNumber, round2 } from "../../utils/money.utils";
import { cardCompanyOf, creditCardRefOf } from "../bank/bankParser.service";
import { CHARGE_MATCH_DAYS } from "../bank/creditCoverage.service";
import { NOT_CHARGED_TYPES } from "../credit/creditParser.service";
import { monthTotals } from "../dashboard/dashboard.service";
import { cycleFingerprint, cycleKey, invalidateBrokenSettlements, releaseHoldings, settlementStoreReady } from "./settlementGuard.service";

/**
 * C3 — the card-settlement engine. A bank card debit that is counted as one lump expense ("credit_card_unitemized")
 * may be the same money a card cycle itemizes. She can approve that pairing; the lump expense then stops counting
 * (countedExpense), while every original row — the bank line, the derived expense, each credit row — keeps its id.
 *
 * Rules (CLAUDE.md, B6–B8, C0):
 *  - Nothing is ever approved automatically. Suggestions are exact only: amount to the agora, the same card company
 *    when the bank line names one, and a charge date within CHARGE_MATCH_DAYS of the debit. All amounts are ILS: a
 *    bank line is the account's shekel debit and a cycle sums the statement's shekel charge column ("סכום חיוב").
 *  - A card's identity is never inferred: the digits a bank line names are shown, never used to choose a card.
 *  - One bank line ↔ one cycle ↔ each explaining row once (unique active keys); a cycle already settled — by an
 *    approved match or by the resolver against another bank line — is not available.
 *  - A difference must be explained, to the agora, by credit rows she picks herself; only rows without a charge date
 *    qualify (an installment with a missing billing date is never allocated for her), and never automatically.
 *  - Approval needs her explicit consent and a fresh preview token: the token binds the exact rows she saw, and any
 *    change to them — or more than PREVIEW_MAX_AGE_MS — makes it invalid.
 */

export interface SettlementInput { bankTransactionId: number; cardId: number; chargeDate: string; explanationIds: number[] }

const PREVIEW_MAX_AGE_MS = 15 * 60_000;
/** Process-local and never stored: a restart simply asks for a new preview. */
const TOKEN_KEY = randomBytes(32);
const DAY_MS = 86_400_000;
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const day = (d: Date) => d.toISOString().slice(0, 10);
const dateOf = (s: string) => {
  const d = new Date(`${s}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || day(d) !== s) throw ApiError.badRequest("תאריך החיוב אינו תקין");
  return d;
};
const gapDays = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / DAY_MS);

function requireStore() {
  if (!settlementStoreReady) throw ApiError.conflict("התאמת חיובי אשראי עדיין אינה זמינה במסד הזה.");
}
function requireEnabled() {
  requireStore();
  if (!env.CARD_SETTLEMENT_ENABLED) throw ApiError.forbidden("התאמת חיובי אשראי כבויה. לא בוצע שינוי.");
}

type Db = Prisma.TransactionClient;

/** A cycle is free unless an approved match holds it, or the resolver already settled it against another bank line. */
async function cycleTaken(db: Db, userId: number, bankId: number, cardId: number, chargeDate: Date, total: number): Promise<"cycle_matched" | "cycle_settled_by_bank_row" | null> {
  if (await db.cardSettlementMatch.findUnique({ where: { activeCycleKey: cycleKey(cardId, chargeDate) }, select: { id: true } })) return "cycle_matched";
  const settledLines = await db.bankTransaction.findMany({
    where: { userId, id: { not: bankId }, resolution: "credit_card_settled", linkedExpenseId: null,
      transactionDate: { gte: new Date(chargeDate.getTime() - CHARGE_MATCH_DAYS * DAY_MS), lte: new Date(chargeDate.getTime() + CHARGE_MATCH_DAYS * DAY_MS) } },
    select: { amount: true },
  });
  return settledLines.some((b) => near(decimalToNumber(b.amount), total)) ? "cycle_settled_by_bank_row" : null;
}

/** Everything a preview shows and an approval re-checks. Throws a plain-language error on the first rule broken. */
async function evaluate(db: Db, userId: number, input: SettlementInput) {
  const chargeDate = dateOf(input.chargeDate);
  const explanationIds = [...new Set(input.explanationIds)].sort((a, b) => a - b);
  if (explanationIds.length !== input.explanationIds.length) throw ApiError.badRequest("שורת הסבר נבחרה פעמיים");

  const bank = await db.bankTransaction.findFirst({ where: { id: input.bankTransactionId, userId },
    select: { id: true, transactionDate: true, description: true, amount: true, type: true, lineKind: true, resolution: true, reconcileStatus: true, reconcileNote: true, linkedExpenseId: true, updatedAt: true } });
  if (!bank) throw ApiError.notFound("תנועת הבנק לא נמצאה");
  if (bank.type !== "withdrawal" || bank.lineKind !== "credit_card_payment") throw ApiError.badRequest("רק חיוב כרטיס אשראי בחשבון הבנק יכול להיות מותאם לסבב חיוב");
  if (await db.cardSettlementMatch.findUnique({ where: { activeBankKey: bank.id }, select: { id: true } })) throw ApiError.conflict("תנועת הבנק כבר מותאמת לסבב חיוב");
  if (bank.resolution !== "credit_card_unitemized" || bank.linkedExpenseId === null) throw ApiError.conflict("תנועת הבנק אינה נספרת כהוצאה ללא פירוט, ולכן אין מה להחריג");
  const expense = await db.expense.findFirst({ where: { id: bank.linkedExpenseId, userId }, select: { id: true, amount: true, expenseDate: true, settlementMatchId: true, updatedAt: true } });
  const bankAmount = decimalToNumber(bank.amount);
  if (!expense || expense.settlementMatchId !== null || !near(decimalToNumber(expense.amount), bankAmount)) throw ApiError.conflict("ההוצאה של תנועת הבנק השתנתה או כבר מוחרגת");

  const card = await db.creditCard.findFirst({ where: { id: input.cardId, userId }, select: { id: true, name: true, issuer: true, lastFour: true } });
  if (!card) throw ApiError.notFound("הכרטיס לא נמצא");
  const bankCompany = cardCompanyOf(bank.description);
  const cardCompany = cardCompanyOf(card.issuer);
  if (bankCompany && cardCompany && bankCompany !== cardCompany) throw ApiError.badRequest("חברת האשראי בתנועת הבנק שונה מחברת הכרטיס");
  const dayGap = gapDays(bank.transactionDate, chargeDate);
  if (Math.abs(dayGap) > CHARGE_MATCH_DAYS) throw ApiError.badRequest(`מועד החיוב רחוק מיום החיוב בבנק ביותר מ־${CHARGE_MATCH_DAYS} ימים`);

  const cycle = await cycleFingerprint(db, userId, card.id, chargeDate);
  if (cycle.count === 0) throw ApiError.badRequest("לכרטיס אין עסקאות במועד החיוב הזה");
  const taken = await cycleTaken(db, userId, bank.id, card.id, chargeDate, cycle.total);
  if (taken === "cycle_matched") throw ApiError.conflict("סבב החיוב הזה כבר מותאם לתנועת בנק אחרת");
  if (taken) throw ApiError.conflict("סבב החיוב הזה כבר מכוסה בתנועת בנק אחרת");

  const explanations = explanationIds.length
    ? await db.creditTransaction.findMany({ where: { id: { in: explanationIds }, userId }, select: { id: true, cardId: true, chargeDate: true, amount: true, transactionType: true, businessName: true, updatedAt: true }, orderBy: { id: "asc" } })
    : [];
  if (explanations.length !== explanationIds.length) throw ApiError.notFound("שורת הסבר לא נמצאה");
  for (const x of explanations) {
    if (x.cardId !== card.id) throw ApiError.badRequest("שורת הסבר שייכת לכרטיס אחר");
    if (x.chargeDate !== null) throw ApiError.badRequest("שורת הסבר עם מועד חיוב שייכת לסבב משלה ואינה יכולה להסביר הפרש");
    if ((NOT_CHARGED_TYPES as readonly string[]).includes(x.transactionType)) throw ApiError.badRequest("שורת מימון אינה חלק מחיוב הכרטיס");
    if (await db.cardSettlementExplanation.findUnique({ where: { activeCreditKey: x.id }, select: { id: true } })) throw ApiError.conflict("שורת הסבר כבר משמשת התאמה אחרת");
  }
  const difference = round2(bankAmount - cycle.total);
  const explained = round2(explanations.reduce((s, x) => s + decimalToNumber(x.amount), 0));
  if (near(difference, 0) && explanations.length) throw ApiError.badRequest("הסכומים זהים — אין הפרש להסביר");
  if (!near(difference, explained)) throw ApiError.badRequest(`הפרש של ${difference} ₪ אינו מוסבר${explanations.length ? ` (השורות שנבחרו: ${explained} ₪)` : ""}. לא מחריגים סכום שאינו מוסבר.`);

  const state = {
    bank: { id: bank.id, amount: bankAmount, resolution: bank.resolution, reconcileStatus: bank.reconcileStatus, linkedExpenseId: bank.linkedExpenseId, updatedAt: bank.updatedAt.toISOString() },
    expense: { id: expense.id, amount: decimalToNumber(expense.amount), updatedAt: expense.updatedAt.toISOString() },
    card: { id: card.id, issuer: card.issuer, lastFour: card.lastFour },
    cycle: { chargeDate: day(chargeDate), hash: cycle.hash, total: cycle.total, count: cycle.count },
    explanations: explanations.map((x) => ({ id: x.id, amount: decimalToNumber(x.amount), updatedAt: x.updatedAt.toISOString() })),
  };
  return {
    input: { bankTransactionId: bank.id, cardId: card.id, chargeDate: day(chargeDate), explanationIds },
    bank, bankAmount, expense, card, chargeDate, cycle, explanations, difference, dayGap,
    kind: explanations.length ? ("explained" as const) : ("exact" as const),
    bankCard: { company: bankCompany, digits: creditCardRefOf(bank.description).last4 },
    stateHash: createHash("sha256").update(JSON.stringify(state)).digest("hex"),
  };
}
type Evaluation = Awaited<ReturnType<typeof evaluate>>;

function sign(userId: number, issuedAt: number, e: Evaluation) {
  return createHmac("sha256", TOKEN_KEY).update(JSON.stringify([userId, issuedAt, e.input, e.stateHash])).digest("hex");
}
function issueToken(userId: number, e: Evaluation) {
  const issuedAt = Date.now();
  return `v1.${issuedAt}.${sign(userId, issuedAt, e)}`;
}
/** The token must be hers, for exactly these rows in exactly this state, and recent. */
function checkToken(userId: number, token: string, e: Evaluation) {
  const [version, at, mac] = token.split(".");
  const issuedAt = Number(at);
  const fresh = version === "v1" && Number.isInteger(issuedAt) && Date.now() - issuedAt >= 0 && Date.now() - issuedAt <= PREVIEW_MAX_AGE_MS;
  const expected = Buffer.from(sign(userId, issuedAt, e), "hex");
  const given = Buffer.from(mac ?? "", "hex");
  if (!fresh || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw ApiError.conflict("הנתונים השתנו מאז התצוגה המקדימה, או שהיא ישנה. יש לפתוח תצוגה מקדימה חדשה ולבדוק שוב.");
  }
}

function previewView(e: Evaluation) {
  return {
    bankTransaction: { id: e.bank.id, date: day(e.bank.transactionDate), description: e.bank.description, amount: e.bankAmount, card: e.bankCard },
    expenseToExclude: { id: e.expense.id, amount: decimalToNumber(e.expense.amount) },
    card: { id: e.card.id, name: e.card.name, issuer: e.card.issuer, lastFour: e.card.lastFour },
    cycle: { chargeDate: day(e.chargeDate), total: e.cycle.total, count: e.cycle.count, dayGap: e.dayGap },
    explanations: e.explanations.map((x) => ({ id: x.id, businessName: x.businessName, amount: decimalToNumber(x.amount) })),
    difference: e.difference,
    kind: e.kind,
  };
}

const unique = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** The month's expense total from the one source of truth (monthTotals), for each month a card debit falls in. */
async function monthsOf(userId: number, dates: Date[]) {
  const keys = [...new Set(dates.map((d) => `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`))].sort();
  return Promise.all(keys.map(async (key) => {
    const [year, month] = key.split("-").map(Number) as [number, number];
    return { year, month, expenseTotal: (await monthTotals(userId, year, month)).expenseTotal };
  }));
}

interface CandidateView { cardId: number; cardName: string; cardLastFour: string | null; chargeDate: string; total: number; count: number; dayGap: number; companyNamed: boolean }
interface LineView {
  bankTransactionId: number; date: string; description: string | null; amount: number; expenseId: number;
  bankCard: { company: string | null; digits: string | null }; candidates: CandidateView[]; unavailable: Array<CandidateView & { reason: string }>;
  /** Free cycles of a compatible card near the debit whose total differs: shown with the difference, never suggested. */
  differing: Array<CandidateView & { difference: number }>;
}

export const settlementEngine = {
  /** Read-only: exact candidates for every counted card lump, and the exact cycles that are not available. */
  async suggestions(userId: number) {
    requireStore();
    const [lines, held, rejected] = await Promise.all([
      prisma.bankTransaction.findMany({ where: { userId, type: "withdrawal", lineKind: "credit_card_payment", resolution: "credit_card_unitemized", linkedExpenseId: { not: null } },
        select: { id: true, transactionDate: true, description: true, amount: true, linkedExpenseId: true }, orderBy: [{ transactionDate: "asc" }, { id: "asc" }] }),
      prisma.cardSettlementMatch.findMany({ where: { userId, status: "approved" }, select: { activeBankKey: true, activeCycleKey: true } }),
      prisma.cardSettlementMatch.findMany({ where: { userId, status: "rejected" }, select: { bankTransactionId: true, cardId: true, chargeDate: true, cycleHash: true, bankAmount: true } }),
    ]);
    const heldBank = new Set(held.map((m) => m.activeBankKey));
    const open = lines.filter((b) => !heldBank.has(b.id));
    const heldIds = held.flatMap((m) => (m.activeBankKey === null ? [] : [m.activeBankKey]));
    const heldDates = heldIds.length ? (await prisma.bankTransaction.findMany({ where: { userId, id: { in: heldIds } }, select: { transactionDate: true } })).map((b) => b.transactionDate) : [];
    const months = await monthsOf(userId, [...open.map((b) => b.transactionDate), ...heldDates]);
    const enabled = env.CARD_SETTLEMENT_ENABLED;
    if (!open.length) return { enabled, months, lines: [] };
    const excluded = new Set((await prisma.expense.findMany({ where: { userId, id: { in: open.map((b) => b.linkedExpenseId!) }, settlementMatchId: { not: null } }, select: { id: true } })).map((e) => e.id));
    const first = open[0]!.transactionDate.getTime() - CHARGE_MATCH_DAYS * DAY_MS;
    const last = open.at(-1)!.transactionDate.getTime() + CHARGE_MATCH_DAYS * DAY_MS;
    const [rows, cards] = await Promise.all([
      prisma.creditTransaction.findMany({ where: { userId, cardId: { not: null }, chargeDate: { gte: new Date(first), lte: new Date(last) }, transactionType: { notIn: [...NOT_CHARGED_TYPES] } }, select: { cardId: true, chargeDate: true, amount: true } }),
      prisma.creditCard.findMany({ where: { userId }, select: { id: true, name: true, issuer: true, lastFour: true } }),
    ]);
    const cycles = new Map<string, { cardId: number; chargeDate: Date; total: number; count: number }>();
    for (const r of rows) {
      const key = cycleKey(r.cardId!, r.chargeDate!);
      const c = cycles.get(key) ?? { cardId: r.cardId!, chargeDate: r.chargeDate!, total: 0, count: 0 };
      c.total = round2(c.total + decimalToNumber(r.amount)); c.count += 1;
      cycles.set(key, c);
    }
    const cardById = new Map(cards.map((c) => [c.id, c]));
    const out: LineView[] = [];
    for (const b of open) {
      if (excluded.has(b.linkedExpenseId!)) continue;
      const amount = decimalToNumber(b.amount);
      const company = cardCompanyOf(b.description);
      const candidates: CandidateView[] = [];
      const unavailable: Array<CandidateView & { reason: string }> = [];
      const differing: LineView["differing"] = [];
      for (const c of cycles.values()) {
        const card = cardById.get(c.cardId);
        const gap = gapDays(b.transactionDate, c.chargeDate);
        const cardCompany = card ? cardCompanyOf(card.issuer) : null;
        if (!card || Math.abs(gap) > CHARGE_MATCH_DAYS || (company && cardCompany && company !== cardCompany)) continue;
        const view = { cardId: card.id, cardName: card.name, cardLastFour: card.lastFour, chargeDate: day(c.chargeDate), total: c.total, count: c.count, dayGap: gap, companyNamed: company !== null };
        const taken = await cycleTaken(prisma, userId, b.id, c.cardId, c.chargeDate, c.total);
        if (!near(c.total, amount)) {
          if (!taken) differing.push({ ...view, difference: round2(amount - c.total) });
          continue;
        }
        if (taken) { unavailable.push({ ...view, reason: taken }); continue; }
        const refused = rejected.filter((r) => r.bankTransactionId === b.id && r.cardId === c.cardId && day(r.chargeDate) === day(c.chargeDate) && near(decimalToNumber(r.bankAmount), amount));
        if (refused.length) {
          const hash = (await cycleFingerprint(prisma, userId, c.cardId, c.chargeDate)).hash;
          if (refused.some((r) => r.cycleHash === hash)) { unavailable.push({ ...view, reason: "rejected_by_her" }); continue; }
        }
        candidates.push(view);
      }
      candidates.sort((x, y) => Math.abs(x.dayGap) - Math.abs(y.dayGap) || x.cardId - y.cardId);
      differing.sort((x, y) => Math.abs(x.difference) - Math.abs(y.difference) || Math.abs(x.dayGap) - Math.abs(y.dayGap) || x.cardId - y.cardId);
      out.push({ bankTransactionId: b.id, date: day(b.transactionDate), description: b.description, amount, expenseId: b.linkedExpenseId!,
        bankCard: { company, digits: creditCardRefOf(b.description).last4 }, candidates, unavailable, differing });
    }
    // A cycle offered to more than one bank line is contested: she decides, and only one approval can hold it.
    const offers = new Map<string, number>();
    for (const l of out) for (const c of l.candidates) offers.set(`${c.cardId}|${c.chargeDate}`, (offers.get(`${c.cardId}|${c.chargeDate}`) ?? 0) + 1);
    return { enabled, months, lines: out.map((l) => ({ ...l, candidates: l.candidates.map((c) => ({ ...c, contested: (offers.get(`${c.cardId}|${c.chargeDate}`) ?? 0) > 1 })) })) };
  },

  /** Read-only: what approving would do, with the token an approval must bring back and the month's total before/after. */
  async preview(userId: number, input: SettlementInput) {
    requireStore();
    const e = await evaluate(prisma, userId, input);
    const [month] = await monthsOf(userId, [e.expense.expenseDate]);
    const excluded = decimalToNumber(e.expense.amount);
    return { ...previewView(e), token: issueToken(userId, e), expiresInSeconds: PREVIEW_MAX_AGE_MS / 1000, enabled: env.CARD_SETTLEMENT_ENABLED,
      impact: { year: month!.year, month: month!.month, expenseTotalNow: month!.expenseTotal, expenseTotalAfter: round2(month!.expenseTotal - excluded) } };
  },

  /**
   * Read-only: the rows she may pick to explain a difference — the card's charged rows without a charge date (an
   * installment whose billing date is missing), not already explaining another match. Never preselected.
   */
  async explanationOptions(userId: number, cardId: number) {
    requireStore();
    if (!await prisma.creditCard.findFirst({ where: { id: cardId, userId }, select: { id: true } })) throw ApiError.notFound("הכרטיס לא נמצא");
    const [rows, active] = await Promise.all([
      prisma.creditTransaction.findMany({ where: { userId, cardId, chargeDate: null, transactionType: { notIn: [...NOT_CHARGED_TYPES] } },
        select: { id: true, businessName: true, amount: true, transactionDate: true, installmentNumber: true, paymentCount: true }, orderBy: [{ transactionDate: "asc" }, { id: "asc" }] }),
      prisma.cardSettlementExplanation.findMany({ where: { userId, activeCreditKey: { not: null } }, select: { activeCreditKey: true } }),
    ]);
    const used = new Set(active.map((x) => x.activeCreditKey));
    return rows.filter((r) => !used.has(r.id)).map((r) => ({ id: r.id, businessName: r.businessName, amount: decimalToNumber(r.amount), date: day(r.transactionDate),
      installmentNumber: r.installmentNumber, paymentCount: r.paymentCount }));
  },

  /** Her explicit decision. Everything is re-checked under the owner's financial lock; any change refuses it. */
  async approve(userId: number, input: SettlementInput, token: string, consent: boolean) {
    requireEnabled();
    if (consent !== true) throw ApiError.badRequest("נדרש אישור מפורש להחרגת ההוצאה");
    return withFinancialTransaction(userId, async () => {
      const e = await evaluate(prisma, userId, input);
      checkToken(userId, token, e);
      const at = new Date();
      const match = await prisma.cardSettlementMatch.create({ data: {
          userId, bankTransactionId: e.bank.id, cardId: e.card.id, chargeDate: e.chargeDate, cycleTotal: e.cycle.total, bankAmount: e.bankAmount,
          difference: e.difference, kind: e.kind, cycleHash: e.cycle.hash, status: "approved",
          activeBankKey: e.bank.id, activeCycleKey: cycleKey(e.card.id, e.chargeDate), decidedAt: at,
          history: [{ action: "approved", at: at.toISOString(), by: userId, consent: true, expenseId: e.expense.id, explanationIds: e.input.explanationIds,
            before: { resolution: e.bank.resolution, reconcileStatus: e.bank.reconcileStatus, reconcileNote: e.bank.reconcileNote } }],
          explanations: { create: e.explanations.map((x) => ({ userId, creditTransactionId: x.id, amount: x.amount, activeCreditKey: x.id })) },
        } }).catch((error: unknown) => {
        // The unique active keys are the last line of one-to-one: a concurrent approval that got here first wins.
        if (unique(error)) throw ApiError.conflict("תנועת הבנק, סבב החיוב או שורת הסבר כבר מותאמים. לא בוצע שינוי.");
        throw error;
      });
      const expense = await prisma.expense.updateMany({ where: { id: e.expense.id, userId, settlementMatchId: null }, data: { settlementMatchId: match.id } });
      const bank = await prisma.bankTransaction.updateMany({ where: { id: e.bank.id, userId, resolution: "credit_card_unitemized", linkedExpenseId: e.expense.id },
        data: { resolution: "credit_card_settled", reconcileStatus: "excluded", reconcileNote: `הותאם לסבב החיוב של ${e.card.name} מ־${day(e.chargeDate)} באישורה — ההוצאה נשמרת ואינה נספרת פעמיים` } });
      if (expense.count !== 1 || bank.count !== 1) throw ApiError.conflict("הנתונים השתנו במהלך האישור. לא בוצע שינוי.");
      // The new match must hold by the same rules every later change is checked against; if not, nothing commits.
      const check = await invalidateBrokenSettlements(prisma, userId, "approval_check");
      if (check.stale.includes(match.id)) throw ApiError.internal("ההתאמה לא עמדה בבדיקת התקינות. לא בוצע שינוי.");
      return { id: match.id, status: match.status, version: match.version, kind: match.kind, difference: e.difference };
    });
  },

  /** She says this pairing is wrong: recorded (so it is not offered again while the rows stay the same); nothing else changes. */
  async reject(userId: number, input: SettlementInput, token: string) {
    requireEnabled();
    return withFinancialTransaction(userId, async () => {
      const e = await evaluate(prisma, userId, input);
      checkToken(userId, token, e);
      const at = new Date();
      const match = await prisma.cardSettlementMatch.create({ data: {
        userId, bankTransactionId: e.bank.id, cardId: e.card.id, chargeDate: e.chargeDate, cycleTotal: e.cycle.total, bankAmount: e.bankAmount,
        difference: e.difference, kind: e.kind, cycleHash: e.cycle.hash, status: "rejected", decidedAt: at,
        history: [{ action: "rejected", at: at.toISOString(), by: userId, explanationIds: e.input.explanationIds }],
      } });
      return { id: match.id, status: match.status, version: match.version };
    });
  },

  /** Undo an approval: the expense counts again and the bank line regains its earlier meaning; the match stays as history. */
  async revoke(userId: number, matchId: number, version: number) {
    requireStore();
    return withFinancialTransaction(userId, async () => {
      const m = await prisma.cardSettlementMatch.findFirst({ where: { id: matchId, userId } });
      if (!m) throw ApiError.notFound("ההתאמה לא נמצאה");
      if (m.status !== "approved") throw ApiError.conflict("רק התאמה מאושרת אפשר לבטל");
      if (m.version !== version) throw ApiError.conflict("ההתאמה השתנתה מאז שנפתחה. יש לרענן.");
      const at = new Date();
      const earlier = Array.isArray(m.history) ? m.history : [];
      const { count } = await prisma.cardSettlementMatch.updateMany({ where: { id: m.id, userId, version, status: "approved" },
        data: { status: "revoked", activeBankKey: null, activeCycleKey: null, decidedAt: at, version: { increment: 1 }, history: [...earlier, { action: "revoked", at: at.toISOString(), by: userId, version: version + 1 }] } });
      if (count !== 1) throw ApiError.conflict("ההתאמה השתנתה מאז שנפתחה. יש לרענן.");
      await releaseHoldings(prisma, userId, m);
      return { id: m.id, status: "revoked" as const, version: version + 1 };
    });
  },

  /** Every decision with its full history — approved, rejected, revoked and stale alike. */
  async list(userId: number) {
    requireStore();
    const matches = await prisma.cardSettlementMatch.findMany({ where: { userId }, include: { explanations: true }, orderBy: { id: "asc" } });
    const bankIds = matches.flatMap((m) => (m.bankTransactionId === null ? [] : [m.bankTransactionId]));
    const cardIds = matches.flatMap((m) => (m.cardId === null ? [] : [m.cardId]));
    const [banks, cards] = await Promise.all([
      prisma.bankTransaction.findMany({ where: { userId, id: { in: bankIds } }, select: { id: true, transactionDate: true, description: true, linkedExpenseId: true } }),
      prisma.creditCard.findMany({ where: { userId, id: { in: cardIds } }, select: { id: true, name: true, lastFour: true } }),
    ]);
    const bankById = new Map(banks.map((b) => [b.id, b]));
    const cardById = new Map(cards.map((c) => [c.id, c]));
    return matches.map((m) => {
      const b = m.bankTransactionId === null ? undefined : bankById.get(m.bankTransactionId);
      return { ...m, cycleTotal: decimalToNumber(m.cycleTotal), bankAmount: decimalToNumber(m.bankAmount), difference: decimalToNumber(m.difference),
        chargeDate: day(m.chargeDate), explanations: m.explanations.map((x) => ({ ...x, amount: decimalToNumber(x.amount) })),
        bankTransaction: b ? { id: b.id, date: day(b.transactionDate), description: b.description, expenseId: b.linkedExpenseId } : null,
        card: (m.cardId === null ? undefined : cardById.get(m.cardId)) ?? null };
    });
  },
};
