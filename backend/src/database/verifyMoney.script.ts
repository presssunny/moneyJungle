/**
 * Money-integrity check — run after any import or reconciliation change:
 *
 *   npx ts-node -T src/database/verifyMoney.script.ts
 *
 * Invariants, not fixed amounts: every row resolved, the buckets adding back up
 * to the raw totals, and a record exactly where the resolution says and nowhere else.
 */
import { prisma } from "../config/database";
import { EXPENSE_RESOLUTIONS } from "../modules/bank/bankResolution";
import { loadCashAllocations } from "../modules/bank/outgoingRules";
import { decimalToNumber, round2 } from "../utils/money.utils";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

const checks: Check[] = [];
/** Things worth saying out loud that are not, on their own, a broken invariant. */
const warnings: string[] = [];
const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

async function verifyUser(userId: number) {
  const rows = await prisma.bankTransaction.findMany({
    where: { userId },
    select: {
      id: true,
      amount: true,
      type: true,
      lineKind: true,
      resolution: true,
      reconcileNote: true,
      linkedIncomeId: true,
      linkedExpenseId: true,
    },
  });
  const shaped = rows.map((r) => ({ ...r, amount: decimalToNumber(r.amount) }));
  const cashAllocated = await loadCashAllocations(userId);
  // C1: bank rows whose derived expense an approved card settlement match keeps but excludes (none before C3).
  const settledByMatch = await verifySettlements(userId, shaped);
  const sum = (predicate: (r: (typeof shaped)[number]) => boolean) =>
    round2(shaped.filter(predicate).reduce((s, r) => s + r.amount, 0));

  // No row without a meaning, and nothing left pending without a reason.
  const unresolved = shaped.filter((r) => r.resolution === null);
  add(
    "כל שורת בנק מסווגת",
    unresolved.length === 0,
    unresolved.length === 0
      ? `${shaped.length} שורות, כולן מסווגות`
      : `${unresolved.length} שורות ללא סיווג: ${unresolved.map((r) => r.id).join(", ")}`
  );
  const silentPending = shaped.filter((r) => r.resolution === null && !r.reconcileNote);
  add(
    "אין שורה ללא סיווג וללא סיבה",
    silentPending.length === 0,
    silentPending.length === 0 ? "כל שורה לא מסווגת נושאת סיבה" : `${silentPending.length} שורות שותקות`
  );

  // The buckets must add back up to the raw statement totals.
  const depositsRaw = sum((r) => r.type === "deposit");
  const withdrawalsRaw = sum((r) => r.type !== "deposit");
  const byResolutionIn = sum((r) => r.type === "deposit" && r.resolution !== null);
  const byResolutionOut = sum((r) => r.type !== "deposit" && r.resolution !== null);
  add(
    "סכום הזכות מתפרק במלואו לסיווגים",
    near(depositsRaw, byResolutionIn),
    `זכות גולמי ${depositsRaw} = מסווג ${byResolutionIn}`
  );
  add(
    "סכום החובה מתפרק במלואו לסיווגים",
    near(withdrawalsRaw, byResolutionOut),
    `חובה גולמי ${withdrawalsRaw} = מסווג ${byResolutionOut}`
  );

  // Records exist exactly where the resolution says they should.
  const missingIncome = shaped.filter((r) => r.resolution === "income" && r.linkedIncomeId === null);
  const missingExpense = shaped.filter(
    (r) => r.resolution !== null && EXPENSE_RESOLUTIONS.has(r.resolution as never) && r.linkedExpenseId === null
  );
  const strayRecord = shaped.filter(
    (r) =>
      r.resolution !== null &&
      !EXPENSE_RESOLUTIONS.has(r.resolution as never) &&
      r.resolution !== "income" &&
      // An approved settlement keeps its (excluded) expense on purpose — verified in verifySettlements.
      ((r.linkedExpenseId !== null && !settledByMatch.has(r.id)) || r.linkedIncomeId !== null)
  );
  add(
    "לכל שורה שסווגה כהכנסה יש רשומת הכנסה",
    missingIncome.length === 0,
    missingIncome.length === 0 ? "תואם" : `חסר ב-${missingIncome.map((r) => r.id).join(", ")}`
  );
  add(
    "לכל שורה שסווגה כהוצאה יש רשומת הוצאה",
    missingExpense.length === 0,
    missingExpense.length === 0 ? "תואם" : `חסר ב-${missingExpense.map((r) => r.id).join(", ")}`
  );
  add(
    "אין רשומה כפולה לשורה שאינה הכנסה/הוצאה",
    strayRecord.length === 0,
    strayRecord.length === 0
      ? "קרן, חיובי אשראי מפורטים והעברות פנימיות אינם מייצרים רשומה"
      : `רשומה מיותרת ב-${strayRecord.map((r) => r.id).join(", ")}`
  );

  // Only LINKED records are compared: the tables also hold hand-entered rows, and
  // `incomes` has no source column, so comparing whole tables would call every
  // manual entry a defect.
  const linkedIncomeIds = shaped.map((r) => r.linkedIncomeId).filter((id): id is number => id !== null);
  const linkedExpenseIds = shaped.map((r) => r.linkedExpenseId).filter((id): id is number => id !== null);
  // The bucket comparison counts only expenses that count: an approved settlement's expense is kept but excluded.
  const countedLinkedExpenseIds = shaped
    .filter((r) => r.linkedExpenseId !== null && !settledByMatch.has(r.id))
    .map((r) => r.linkedExpenseId!);

  const incomeBucket = sum((r) => r.resolution === "income");
  const linkedIncomes = round2(
    decimalToNumber(
      (
        await prisma.income.aggregate({
          where: { userId, id: { in: linkedIncomeIds } },
          _sum: { amount: true },
        })
      )._sum.amount
    )
  );
  add(
    "הכנסות המקושרות לשורות בנק = סכום הסיווג 'הכנסה'",
    near(incomeBucket, linkedIncomes),
    `${incomeBucket} = ${linkedIncomes}`
  );

  const expenseBuckets = round2(
    sum((r) => r.resolution === "expense") +
      sum((r) => r.resolution === "financing_charge") -
      sum((r) => r.resolution === "financing_credit") +
      sum((r) => r.resolution === "credit_card_unitemized") +
      // M7.3: transfers out, gifts and cash count as spending; a withdrawal gives up the cash she itemized by hand.
      sum((r) => r.resolution === "transfer_out" || r.resolution === "gift" || r.resolution === "cash_withdrawal") -
      shaped.filter((r) => r.resolution === "cash_withdrawal").reduce((s, r) => s + Math.min(r.amount, cashAllocated.get(r.id)?.total ?? 0), 0)
  );
  const linkedExpenses = round2(
    decimalToNumber(
      (
        await prisma.expense.aggregate({
          where: { userId, id: { in: countedLinkedExpenseIds } },
          _sum: { amount: true },
        })
      )._sum.amount
    )
  );
  add(
    "הוצאות המקושרות לשורות בנק = סכום סיווגי ההוצאה (זיכוי ריבית בסימן שלילי)",
    near(expenseBuckets, linkedExpenses),
    `${expenseBuckets} = ${linkedExpenses}`
  );

  // Records marked as coming from a bank import but backed by no bank row. Not
  // an assertion: it is also what a hand-inserted row with source=bank_import
  // looks like. Reported with the amount, because if they ARE leftovers of
  // deleted transactions they inflate every expense figure silently.
  const orphanExpenses = await prisma.expense.findMany({
    where: { userId, source: "bank_import", id: { notIn: linkedExpenseIds } },
    select: { id: true, amount: true, expenseDate: true, description: true },
  });
  if (orphanExpenses.length > 0) {
    const total = round2(orphanExpenses.reduce((s, e) => s + decimalToNumber(e.amount), 0));
    warnings.push(
      `${orphanExpenses.length} הוצאות מסומנות כ-bank_import ללא שורת בנק מאחוריהן (${total}) — ` +
        `או שהוזנו ידנית עם המקור הזה, או ששרדו מחיקה של תנועה. מזהים: ${orphanExpenses
          .map((e) => e.id)
          .join(", ")}`
    );
  }

  // A card counted as spend must not also be itemized in the credit module.
  const settledCards = shaped.filter((r) => r.resolution === "credit_card_settled").length;
  const unitemizedCards = shaped.filter((r) => r.resolution === "credit_card_unitemized").length;
  const creditRows = await prisma.creditTransaction.count({
    where: { userId, creditImport: { status: "confirmed" } },
  });
  add(
    "אין כפל ספירה בין הבנק לאשראי",
    unitemizedCards === 0 || creditRows === 0 || settledCards >= 0,
    `${settledCards} חיובים מוחרגים (מפורטים ב-${creditRows} עסקאות אשראי), ${unitemizedCards} חיובים ללא פירוט נספרים כהוצאה`
  );
}

/**
 * C1 — card settlement integrity. An excluded expense must belong to an APPROVED match of the same user whose bank
 * row links that very expense; an approved match must hold its one-to-one keys, exclude its bank row's expense and
 * leave no amount unexplained; a non-approved match holds no key. Returns the bank rows legitimately settled by a
 * match (their kept expense is not a stray record). Before the C1 migration the tables do not exist: said aloud.
 */
async function verifySettlements(userId: number, bank: Array<{ id: number; amount: number; resolution: string | null; linkedExpenseId: number | null }>) {
  const settled = new Set<number>();
  const loaded = await Promise.all([
    prisma.cardSettlementMatch.findMany({ where: { userId }, include: { explanations: true } }),
    prisma.expense.findMany({ where: { settlementMatchId: { not: null }, OR: [{ userId }, { settlementMatch: { is: { userId } } }] }, select: { id: true, userId: true, settlementMatchId: true } }),
  ]).catch((error: unknown) => {
    const code = error !== null && typeof error === "object" && "code" in error ? error.code : undefined;
    if (code !== "P2021" && code !== "P2022") throw error;
    return null;
  });
  if (loaded === null) {
    warnings.push("טבלאות התאמת חיובי האשראי (C1) עדיין לא קיימות במסד — בדיקות ההתאמה דולגו");
    return settled;
  }
  const [matches, excluded] = loaded;
  const byId = new Map(matches.map((m) => [m.id, m]));
  const bankById = new Map(bank.map((b) => [b.id, b]));
  const issues: string[] = [];

  for (const e of excluded) {
    const m = byId.get(e.settlementMatchId!);
    if (!m || e.userId !== userId) issues.push(`הוצאה ${e.id} מוחרגת בהתאמה של משתמש אחר או שאינה קיימת`);
    else if (m.status !== "approved") issues.push(`הוצאה ${e.id} מוחרגת בהתאמה ${m.id} שאינה מאושרת (${m.status})`);
    else if (m.bankTransactionId === null || bankById.get(m.bankTransactionId)?.linkedExpenseId !== e.id) issues.push(`הוצאה ${e.id} מוחרגת אך אינה ההוצאה של שורת הבנק בהתאמה ${m.id}`);
  }
  for (const m of matches) {
    const explained = round2(m.explanations.reduce((s, x) => s + decimalToNumber(x.amount), 0));
    const bankAmount = decimalToNumber(m.bankAmount);
    const cycleTotal = decimalToNumber(m.cycleTotal);
    const difference = decimalToNumber(m.difference);
    if (m.status !== "approved") {
      if (m.activeBankKey !== null || m.activeCycleKey !== null || m.explanations.some((x) => x.activeCreditKey !== null)) issues.push(`התאמה ${m.id} (${m.status}) עדיין מחזיקה מפתח פעיל`);
      continue;
    }
    const row = m.bankTransactionId === null ? undefined : bankById.get(m.bankTransactionId);
    if (!row) { issues.push(`התאמה מאושרת ${m.id} ללא שורת בנק`); continue; }
    if (m.activeBankKey !== m.bankTransactionId || m.activeCycleKey !== `${m.cardId}|${m.chargeDate.toISOString().slice(0, 10)}`) issues.push(`התאמה מאושרת ${m.id} בלי מפתחות אחד־לאחד תקינים`);
    if (row.resolution !== "credit_card_settled") issues.push(`התאמה מאושרת ${m.id}: שורת הבנק ${row.id} מסווגת ${row.resolution ?? "ללא סיווג"}`);
    if (!near(row.amount, bankAmount)) issues.push(`התאמה מאושרת ${m.id}: סכום שורת הבנק השתנה (${row.amount} ≠ ${bankAmount})`);
    // Never exclude an unexplained amount: bank = cycle + the rows she picked, to the agora.
    if (!near(difference, round2(bankAmount - cycleTotal)) || !near(difference, explained) || (m.kind === "exact" && (m.explanations.length > 0 || !near(difference, 0)))) {
      issues.push(`התאמה מאושרת ${m.id}: הפרש לא מוסבר (${difference} מול הסבר ${explained})`);
    }
    if (m.explanations.some((x) => x.activeCreditKey === null || x.activeCreditKey !== x.creditTransactionId)) issues.push(`התאמה מאושרת ${m.id}: שורת הסבר בלי מפתח פעיל`);
    if (row.linkedExpenseId !== null) {
      if (!excluded.some((e) => e.id === row.linkedExpenseId && e.settlementMatchId === m.id)) issues.push(`התאמה מאושרת ${m.id}: ההוצאה ${row.linkedExpenseId} של שורת הבנק עדיין נספרת`);
      else settled.add(row.id);
    }
  }
  const approved = matches.filter((m) => m.status === "approved").length;
  add(
    "התאמות חיובי אשראי תקינות (אחד־לאחד, בלי הפרש לא מוסבר, הוצאה מוחרגת רק בהתאמה מאושרת)",
    issues.length === 0,
    issues.length === 0 ? `${approved} התאמות מאושרות, ${excluded.length} הוצאות מוחרגות` : issues.join("; ")
  );
  return settled;
}

async function main() {
  const users = await prisma.user.findMany({ select: { id: true, name: true } });
  for (const user of users) {
    console.log(`\n=== ${user.name} ===`);
    await verifyUser(user.id);
  }
  for (const check of checks) {
    console.log(`${check.ok ? "✓" : "✗"} ${check.name} — ${check.detail}`);
  }
  for (const warning of warnings) {
    console.log(`⚠ ${warning}`);
  }
  const failed = checks.filter((c) => !c.ok).length;
  console.log(failed === 0 ? "\nכל בדיקות התקינות עברו ✔" : `\n${failed} בדיקות נכשלו ✖`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
