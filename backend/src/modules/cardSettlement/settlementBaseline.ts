import { createHash } from "node:crypto";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { monthTotals, spentByCategory } from "../dashboard/dashboard.service";
import { reportsService } from "../reports/reports.service";

/**
 * C5: the financial baseline a deployment must not move. Read-only. Row digests use only columns that exist both
 * before and after the C1/C2 migrations (ids, amounts, dates, classifications, manual decisions, budgets and plans),
 * and every month figure comes from the single sources of truth (monthTotals, spentByCategory, the monthly report).
 */
const TABLES: Record<string, string> = {
  expenses: "id,user_id,amount,category_id,expense_date,source,import_row_id",
  incomes: "id,user_id,amount,income_date,type,source,category_id",
  credit_transactions: "id,user_id,card_id,credit_import_id,amount,category_id,transaction_date,billing_date,charge_date,transaction_type,installment_number,payment_count",
  bank_transactions: "id,user_id,bank_account_id,amount,type,transaction_date,line_kind,resolution,reconcile_status,reconcile_note,linked_expense_id,linked_income_id,linked_loan_id,category_id",
  credit_cards: "id,user_id,name,issuer,last_four",
  credit_imports: "id,user_id,status,total_amount",
  categories: "id,user_id,name,type",
  category_rules: "id,user_id,keyword,category_id",
  budgets: "id,user_id,category_id,month,year,amount,source,plan_id",
  budget_plans: "id,user_id,total,snapshot",
  commitment_decisions: "id,user_id,event_key,bank_transaction_id,event_snapshot",
};

type Figure = { income: number; expense: number; credit: number; balance: number; report: number; byCategory: Array<[string, number]> };
export interface Baseline {
  tables: Record<string, { count: number; digest: string }>;
  figures: Record<string, Figure>;
  /** The same figures with the feature switched on in this process — null before the C1 tables exist. */
  figuresWithFlagOn: Record<string, Figure> | null;
  settlement: { tablesExist: boolean; matches: number; excludedExpenses: number };
}

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));

async function figures(): Promise<Record<string, Figure>> {
  const months = await prisma.$queryRawUnsafe<Array<{ u: number; y: number; m: number }>>(`
    SELECT DISTINCT user_id u, YEAR(d) y, MONTH(d) m FROM (
      SELECT user_id, expense_date d FROM expenses UNION ALL SELECT user_id, income_date FROM incomes
      UNION ALL SELECT user_id, billing_date FROM credit_transactions) x ORDER BY u, y, m`);
  const out: Record<string, Figure> = {};
  for (const { u, y, m } of months) {
    const [userId, year, month] = [Number(u), Number(y), Number(m)];
    const totals = await monthTotals(userId, year, month);
    const byCategory = [...(await spentByCategory(userId, year, month)).entries()].map(([k, v]) => [String(k), v] as [string, number]).sort((a, b) => a[0].localeCompare(b[0]));
    const report = (await reportsService.monthly(userId, year, month)).current.expenseTotal;
    out[`${userId}|${year}-${String(month).padStart(2, "0")}`] = { income: totals.incomeTotal, expense: totals.expenseTotal, credit: totals.creditTotal, balance: totals.balance, report, byCategory };
  }
  return out;
}

export async function captureBaseline(): Promise<Baseline> {
  const tables: Baseline["tables"] = {};
  for (const [table, cols] of Object.entries(TABLES)) {
    const rows = await prisma.$queryRawUnsafe<unknown[]>(`SELECT ${cols} FROM \`${table}\` ORDER BY id`);
    tables[table] = { count: rows.length, digest: createHash("sha256").update(json(rows)).digest("hex") };
  }
  const exists = await prisma.$queryRawUnsafe<Array<{ n: bigint | number }>>(
    "SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('card_settlement_matches','card_settlement_explanations','card_identifiers')");
  const tablesExist = Number(exists[0]?.n ?? 0) === 3;
  const off = await figures();
  let on: Record<string, Figure> | null = null;
  let matches = 0, excludedExpenses = 0;
  if (tablesExist) {
    matches = Number((await prisma.$queryRawUnsafe<Array<{ n: bigint | number }>>("SELECT COUNT(*) n FROM card_settlement_matches"))[0]?.n ?? 0);
    excludedExpenses = Number((await prisma.$queryRawUnsafe<Array<{ n: bigint | number }>>("SELECT COUNT(*) n FROM expenses WHERE settlement_match_id IS NOT NULL"))[0]?.n ?? 0);
    const was = env.CARD_SETTLEMENT_ENABLED;
    env.CARD_SETTLEMENT_ENABLED = true;
    try { on = await figures(); } finally { env.CARD_SETTLEMENT_ENABLED = was; }
  }
  return { tables, figures: off, figuresWithFlagOn: on, settlement: { tablesExist, matches, excludedExpenses } };
}

/** Every difference between two baselines, by name only (no amounts), for logs and assertions. */
export function baselineDifferences(a: Baseline, b: Baseline): string[] {
  const diff: string[] = [];
  for (const t of new Set([...Object.keys(a.tables), ...Object.keys(b.tables)])) if (json(a.tables[t]) !== json(b.tables[t])) diff.push(`table:${t}`);
  for (const k of new Set([...Object.keys(a.figures), ...Object.keys(b.figures)])) if (json(a.figures[k]) !== json(b.figures[k])) diff.push(`figures:${k}`);
  return diff;
}
