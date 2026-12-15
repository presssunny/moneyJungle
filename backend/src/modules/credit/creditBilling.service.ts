import { z } from "zod";
import { prisma, withFinancialTransaction } from "../../config/database";
import type { Prisma } from "../../../generated/prisma/client";
import { ApiError } from "../../utils/ApiError";
import { round2 } from "../../utils/money.utils";
import { recordActivity } from "../activity/activity.service";
import { NOT_CHARGED_TYPES } from "./creditParser.service";

/**
 * Card billing (M7.1): terms by date, statements as a source printed them (or she reported them), and her confirmed
 * allocations of bank repayments to statements. Purely additive — purchases, bank rows, coverage and spending are not
 * touched. Unknown stays null; no figure is derived from transaction history (it may be incomplete); the minimum
 * payment never becomes the scheduled debit; an allocation proves a payment, not that the purchases are itemized.
 */
export const BILLING_MODELS = ["unknown", "full_monthly", "fixed_repayment", "revolving"] as const;
export type Certainty = "verified" | "user_reported" | "estimated" | "unknown";
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "תאריך לא תקין");
const money = z.number().finite().nonnegative().max(9_999_999_999.99).multipleOf(0.01).optional().nullable();
const confirm = z.literal(true, { error: "יש לאשר במפורש" });

export const termsSchema = z.object({
  cardId: z.number().int().positive(), effectiveFrom: day, effectiveTo: day.optional().nullable(), billingModel: z.enum(BILLING_MODELS),
  creditLimit: money, fixedRepayment: z.number().finite().positive().multipleOf(0.01).optional().nullable(), billingDay: z.number().int().min(1).max(31).optional().nullable(),
  annualRate: z.number().min(0).max(100).optional().nullable(), monthlyFee: money,
  source: z.enum(["statement", "site", "user", "contract"]), evidence: z.string().trim().max(255).optional().nullable(), verifiedAt: day.optional().nullable(), confirm,
}).strict().refine((b) => !b.effectiveTo || b.effectiveTo >= b.effectiveFrom, { message: "תאריך הסיום לפני תאריך ההתחלה", path: ["effectiveTo"] })
  .refine((b) => b.billingModel !== "fixed_repayment" || b.fixedRepayment != null, { message: "החזר קבוע דורש סכום החזר", path: ["fixedRepayment"] });
export const endTermsSchema = z.object({ id: z.number().int().positive(), effectiveTo: day, confirm }).strict();
export const removeSchema = z.object({ id: z.number().int().positive(), confirm }).strict();
export const statementSchema = z.object({
  cardId: z.number().int().positive(), closingDate: day, dueDate: day.optional().nullable(),
  previousBalance: z.number().finite().multipleOf(0.01).optional().nullable(), statementBalance: z.number().finite().multipleOf(0.01).optional().nullable(),
  minimumDue: money, scheduledDebit: money, financingCharges: money, fees: money, creditLimit: money, availableCredit: money,
  source: z.enum(["statement", "site", "user"]), evidence: z.string().trim().max(255).optional().nullable(), verifiedAt: day.optional().nullable(), confirm,
}).strict().refine((b) => !b.dueDate || b.dueDate >= b.closingDate, { message: "מועד החיוב לפני תאריך הסגירה", path: ["dueDate"] });
export const allocateSchema = z.object({ statementId: z.number().int().positive(), bankTransactionId: z.number().int().positive(), amount: z.number().finite().positive().multipleOf(0.01), confirm }).strict();
export const releaseSchema = z.object({ paymentId: z.number().int().positive(), confirm }).strict();
export const billingQuery = z.object({ asOf: day.optional() });

type HistoryEntry = { at: string; action: "allocated" | "released"; amount: number };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const date = (s: string) => new Date(`${s}T00:00:00.000Z`);
const num = (v: unknown) => (v === null || v === undefined ? null : round2(Number(v)));
const certaintyOf = (source: string): Certainty => (source === "user" ? "user_reported" : "verified");
const overlaps = (a: { from: Date; to: Date | null }, b: { from: Date; to: Date | null }) =>
  a.from <= (b.to ?? new Date(8.64e15)) && b.from <= (a.to ?? new Date(8.64e15));

async function ownedCard(userId: number, cardId: number) {
  const card = await prisma.creditCard.findFirst({ where: { id: cardId, userId } });
  if (!card) throw ApiError.notFound("הכרטיס לא נמצא");
  return card;
}
const activity = (userId: number, entityId: string, summary: string) =>
  recordActivity(userId, { domain: "credit", action: "update", entityId, route: "/credit", summary }).catch(() => undefined);

export const creditBilling = {
  async overview(userId: number, query: { asOf?: string } = {}) {
    const asOf = date(query.asOf ?? iso(new Date()));
    const cards = await prisma.creditCard.findMany({ where: { userId }, orderBy: { id: "asc" }, include: {
      terms: { orderBy: { effectiveFrom: "asc" } }, statements: { orderBy: { closingDate: "asc" }, include: { payments: { where: { active: true }, include: { bankTransaction: { select: { transactionDate: true } } } } } } } });
    const credit = await prisma.creditTransaction.findMany({ where: { userId, cardId: { in: cards.map((c) => c.id) } }, select: { cardId: true, amount: true, transactionType: true, billingDate: true, chargeDate: true, transactionDate: true } });
    const repayments = await prisma.bankTransaction.findMany({ where: { userId, lineKind: "credit_card_payment", type: { not: "deposit" } }, orderBy: [{ transactionDate: "asc" }, { id: "asc" }],
      include: { statementPayments: { where: { active: true }, select: { amount: true } } } });

    const result = cards.map((c) => {
      const terms = c.terms.find((t) => t.effectiveFrom <= asOf && (!t.effectiveTo || t.effectiveTo >= asOf)) ?? null;
      const model = terms?.billingModel ?? "unknown";
      const statements = c.statements.map((s) => {
        const balance = num(s.statementBalance);
        const actual = round2(s.payments.reduce((sum, p) => sum + Number(p.amount), 0));
        // The scheduled debit: as printed; otherwise only what the model itself implies. Never the minimum payment.
        const scheduled = s.scheduledDebit !== null ? { amount: round2(Number(s.scheduledDebit)), certainty: certaintyOf(s.source) }
          : model === "full_monthly" && balance !== null ? { amount: balance, certainty: "estimated" as const }
          : model === "fixed_repayment" && terms?.fixedRepayment != null && balance !== null ? { amount: round2(Math.min(Number(terms.fixedRepayment), balance)), certainty: "estimated" as const }
          : null;
        const due = s.dueDate ? iso(s.dueDate) : null;
        const status = !scheduled ? (actual > 0 ? "paid_unknown_obligation" : "unknown") : actual >= scheduled.amount - 0.01 ? "paid_as_scheduled" : actual > 0 ? "partial" : due && s.dueDate! < asOf ? "unpaid" : "upcoming";
        return { id: s.id, closingDate: iso(s.closingDate), dueDate: due, previousBalance: num(s.previousBalance), statementBalance: balance, minimumDue: num(s.minimumDue), scheduled, actual, status,
          financingCharges: num(s.financingCharges), fees: num(s.fees), creditLimit: num(s.creditLimit), availableCredit: num(s.availableCredit), source: s.source, certainty: certaintyOf(s.source),
          evidence: s.evidence, verifiedAt: s.verifiedAt ? iso(s.verifiedAt) : null,
          payments: s.payments.map((p) => ({ id: p.id, bankTransactionId: p.bankTransactionId, amount: round2(Number(p.amount)), date: iso(p.bankTransaction.transactionDate) })) };
      });
      const withBalance = [...statements].reverse().find((s) => s.statementBalance !== null) ?? null;
      const latest = statements.at(-1) ?? null;
      const printedLimit = latest?.creditLimit ?? null;
      const limit = latest && printedLimit !== null ? { amount: printedLimit, certainty: latest.certainty, asOf: latest.closingDate }
        : terms?.creditLimit != null ? { amount: round2(Number(terms.creditLimit)), certainty: certaintyOf(terms.source), asOf: terms.verifiedAt ? iso(terms.verifiedAt) : iso(terms.effectiveFrom) } : null;
      const rows = credit.filter((t) => t.cardId === c.id);
      // Only what the source itself reported, with the date it reported it (M7.5b). Card rows are never complete enough
      // evidence of what was spent since, so without a printed figure available credit is unknown — never estimated.
      const available = latest && latest.availableCredit !== null ? { amount: latest.availableCredit, certainty: latest.certainty, asOf: latest.closingDate } : null;
      const next = statements.find((s) => s.dueDate !== null && s.dueDate >= iso(asOf) && s.scheduled && s.status !== "paid_as_scheduled") ?? null;
      const fin = rows.filter((t) => t.transactionType === "financing");
      const future = rows.filter((t) => t.chargeDate && t.chargeDate > asOf && !(NOT_CHARGED_TYPES as readonly string[]).includes(t.transactionType));
      const byMonth: Record<string, number> = {};
      for (const t of fin) { const m = iso(t.billingDate).slice(0, 7);byMonth[m] = round2((byMonth[m] ?? 0) + Number(t.amount)); }
      return {
        cardId: c.id, name: c.name, issuer: c.issuer, lastFour: c.lastFour, billingModel: model,
        terms: terms ? { id: terms.id, effectiveFrom: iso(terms.effectiveFrom), effectiveTo: terms.effectiveTo ? iso(terms.effectiveTo) : null, billingModel: terms.billingModel,
          creditLimit: num(terms.creditLimit), fixedRepayment: num(terms.fixedRepayment), billingDay: terms.billingDay, annualRate: num(terms.annualRate), monthlyFee: num(terms.monthlyFee),
          source: terms.source, certainty: certaintyOf(terms.source), evidence: terms.evidence, verifiedAt: terms.verifiedAt ? iso(terms.verifiedAt) : null } : null,
        termsHistory: c.terms.map((t) => ({ id: t.id, effectiveFrom: iso(t.effectiveFrom), effectiveTo: t.effectiveTo ? iso(t.effectiveTo) : null, billingModel: t.billingModel, source: t.source })),
        statements,
        // Outstanding only as a statement printed it, with its date — never summed from possibly incomplete rows.
        outstanding: withBalance ? { amount: withBalance.statementBalance!, asOf: withBalance.closingDate, certainty: withBalance.certainty, statementId: withBalance.id } : null,
        creditLimit: limit, availableCredit: available,
        nextScheduledDebit: next ? { statementId: next.id, dueDate: next.dueDate!, amount: round2(next.scheduled!.amount - next.actual), certainty: next.scheduled!.certainty } : null,
        financing: { total: round2(fin.reduce((s, t) => s + Number(t.amount), 0)), count: fin.length, byMonth,
          fromStatements: round2(statements.reduce((s, x) => s + (x.financingCharges ?? 0) + (x.fees ?? 0), 0)) },
        // One obligation per cycle in cash flow: a statement's scheduled debit already contains the card rows it covers.
        futureCharges: { count: future.length, amount: round2(future.reduce((s, t) => s + Number(t.amount), 0)), cashFlowSource: next ? "statement" : future.length ? "card_rows" : "unknown" },
      };
    });
    return {
      asOf: iso(asOf), cards: result,
      unmatchedRepayments: repayments.map((t) => ({ id: t.id, date: iso(t.transactionDate), amount: round2(Number(t.amount)), description: t.description ?? "", resolution: t.resolution,
        remaining: round2(Number(t.amount) - t.statementPayments.reduce((s, p) => s + Number(p.amount), 0)) })).filter((t) => t.remaining > 0.005),
    };
  },

  async setTerms(userId: number, input: unknown) {
    const b = termsSchema.parse(input);
    const created = await withFinancialTransaction(userId, async () => {
      await ownedCard(userId, b.cardId);
      const range = { from: date(b.effectiveFrom), to: b.effectiveTo ? date(b.effectiveTo) : null };
      const existing = await prisma.creditCardTerms.findMany({ where: { cardId: b.cardId, userId } });
      if (existing.some((t) => overlaps(range, { from: t.effectiveFrom, to: t.effectiveTo }))) throw ApiError.conflict("התנאים חופפים לתקופה קיימת — יש לסיים קודם את התקופה הקודמת");
      return prisma.creditCardTerms.create({ data: { userId, cardId: b.cardId, effectiveFrom: range.from, effectiveTo: range.to, billingModel: b.billingModel,
        creditLimit: b.creditLimit ?? null, fixedRepayment: b.fixedRepayment ?? null, billingDay: b.billingDay ?? null, annualRate: b.annualRate ?? null, monthlyFee: b.monthlyFee ?? null,
        source: b.source, evidence: b.evidence ?? null, verifiedAt: b.verifiedAt ? date(b.verifiedAt) : null } });
    });
    await activity(userId, String(b.cardId), "עודכנו תנאי חיוב של כרטיס");
    return { id: created.id };
  },

  async endTerms(userId: number, input: unknown) {
    const b = endTermsSchema.parse(input);
    await withFinancialTransaction(userId, async () => {
      const t = await prisma.creditCardTerms.findFirst({ where: { id: b.id, userId } });
      if (!t) throw ApiError.notFound("התנאים לא נמצאו");
      const to = date(b.effectiveTo);
      if (to < t.effectiveFrom) throw ApiError.badRequest("תאריך הסיום לפני תאריך ההתחלה");
      const others = await prisma.creditCardTerms.findMany({ where: { cardId: t.cardId, userId, id: { not: t.id } } });
      if (others.some((o) => overlaps({ from: t.effectiveFrom, to }, { from: o.effectiveFrom, to: o.effectiveTo }))) throw ApiError.conflict("התקופה חופפת לתנאים אחרים");
      await prisma.creditCardTerms.update({ where: { id: t.id }, data: { effectiveTo: to } });
    });
    return { id: b.id };
  },

  async removeTerms(userId: number, input: unknown) {
    const b = removeSchema.parse(input);
    await withFinancialTransaction(userId, async () => {
      const { count } = await prisma.creditCardTerms.deleteMany({ where: { id: b.id, userId } });
      if (!count) throw ApiError.notFound("התנאים לא נמצאו");
    });
    return { removed: b.id };
  },

  async addStatement(userId: number, input: unknown) {
    const b = statementSchema.parse(input);
    const s = await withFinancialTransaction(userId, async () => {
      await ownedCard(userId, b.cardId);
      if (await prisma.creditStatement.findFirst({ where: { cardId: b.cardId, closingDate: date(b.closingDate) } })) throw ApiError.conflict("כבר קיים דף חיוב לתאריך הסגירה הזה");
      return prisma.creditStatement.create({ data: { userId, cardId: b.cardId, closingDate: date(b.closingDate), dueDate: b.dueDate ? date(b.dueDate) : null,
        previousBalance: b.previousBalance ?? null, statementBalance: b.statementBalance ?? null, minimumDue: b.minimumDue ?? null, scheduledDebit: b.scheduledDebit ?? null,
        financingCharges: b.financingCharges ?? null, fees: b.fees ?? null, creditLimit: b.creditLimit ?? null, availableCredit: b.availableCredit ?? null,
        source: b.source, evidence: b.evidence ?? null, verifiedAt: b.verifiedAt ? date(b.verifiedAt) : null } });
    });
    await activity(userId, String(s.id), "נוסף דף חיוב של כרטיס");
    return { id: s.id };
  },

  async removeStatement(userId: number, input: unknown) {
    const b = removeSchema.parse(input);
    await withFinancialTransaction(userId, async () => {
      const s = await prisma.creditStatement.findFirst({ where: { id: b.id, userId }, include: { payments: { where: { active: true }, select: { id: true } } } });
      if (!s) throw ApiError.notFound("דף החיוב לא נמצא");
      if (s.payments.length) throw ApiError.conflict("לדף החיוב משויכים תשלומים — יש לבטל קודם את השיוך");
      await prisma.creditStatement.delete({ where: { id: s.id } });
    });
    return { removed: b.id };
  },

  /** One bank repayment → one statement, part or all. Serialized per user by the financial lock, so two concurrent
   * requests can never both spend the same shekels. */
  async allocate(userId: number, input: unknown) {
    const b = allocateSchema.parse(input);
    const id = await withFinancialTransaction(userId, async () => {
      const s = await prisma.creditStatement.findFirst({ where: { id: b.statementId, userId } });
      if (!s) throw ApiError.notFound("דף החיוב לא נמצא");
      const t = await prisma.bankTransaction.findFirst({ where: { id: b.bankTransactionId, userId } });
      if (!t) throw ApiError.notFound("התנועה לא נמצאה");
      if (t.type === "deposit" || t.lineKind !== "credit_card_payment") throw ApiError.badRequest("אפשר לשייך רק חיוב כרטיס אשראי שיצא מהחשבון");
      const pair = await prisma.creditStatementPayment.findUnique({ where: { statementId_bankTransactionId: { statementId: s.id, bankTransactionId: t.id } } });
      if (pair?.active) throw ApiError.conflict("התשלום הזה כבר משויך לדף החיוב");
      const usedOfPayment = (await prisma.creditStatementPayment.findMany({ where: { bankTransactionId: t.id, active: true }, select: { amount: true } })).reduce((x, p) => x + Number(p.amount), 0);
      if (round2(usedOfPayment + b.amount) > round2(Number(t.amount))) throw ApiError.badRequest(`הסכום עולה על יתרת התשלום בבנק (${round2(Number(t.amount) - usedOfPayment)})`);
      const obligation = s.statementBalance ?? s.scheduledDebit;
      if (obligation === null) throw ApiError.badRequest("לדף החיוב אין יתרה או חיוב מתוכנן — אי אפשר לוודא שהשיוך לא עולה על החוב");
      const usedOfStatement = (await prisma.creditStatementPayment.findMany({ where: { statementId: s.id, active: true }, select: { amount: true } })).reduce((x, p) => x + Number(p.amount), 0);
      if (round2(usedOfStatement + b.amount) > round2(Number(obligation))) throw ApiError.badRequest(`הסכום עולה על יתרת דף החיוב (${round2(Number(obligation) - usedOfStatement)})`);
      const entry: HistoryEntry = { at: new Date().toISOString(), action: "allocated", amount: b.amount };
      const history = [...((pair?.history as HistoryEntry[] | null) ?? []), entry] as unknown as Prisma.InputJsonValue;
      if (pair) return (await prisma.creditStatementPayment.update({ where: { id: pair.id }, data: { amount: b.amount, active: true, history } })).id;
      return (await prisma.creditStatementPayment.create({ data: { userId, statementId: s.id, bankTransactionId: t.id, amount: b.amount, history } })).id;
    });
    await activity(userId, String(b.statementId), "תשלום מהבנק שויך לדף חיוב");
    return { id };
  },

  async release(userId: number, input: unknown) {
    const b = releaseSchema.parse(input);
    await withFinancialTransaction(userId, async () => {
      const p = await prisma.creditStatementPayment.findFirst({ where: { id: b.paymentId, userId, active: true } });
      if (!p) throw ApiError.notFound("השיוך לא נמצא");
      const history = [...((p.history as HistoryEntry[] | null) ?? []), { at: new Date().toISOString(), action: "released", amount: round2(Number(p.amount)) }] as unknown as Prisma.InputJsonValue;
      await prisma.creditStatementPayment.update({ where: { id: p.id }, data: { active: false, history } });
    });
    await activity(userId, String(b.paymentId), "בוטל שיוך תשלום לדף חיוב");
    return { released: b.paymentId };
  },
};
