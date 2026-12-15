import type { CardLoans } from "./creditParser.service";

export interface StoredCardRow { id: number; userId: number; rowNumber: number | null; transactionType: string }
export interface CardLoanChange { id: number; from: string; to: "loan_proceeds" | "loan_repayment" }

/**
 * The type changes a confirmed card loan asks of rows already stored, for one user only. Rows are matched by
 * their source row (rowNumber = parse index + 1); a row already of its target type is skipped, so a second
 * plan after applying the first is empty.
 */
export function planCardLoanChanges(userId: number, stored: StoredCardRow[], loans: CardLoans): CardLoanChange[] {
  const target = (rowNumber: number | null) => rowNumber === null ? null
    : loans.proceeds.includes(rowNumber - 1) ? "loan_proceeds" as const
    : loans.repayments.includes(rowNumber - 1) ? "loan_repayment" as const : null;
  return stored.flatMap((row) => {
    const to = row.userId === userId ? target(row.rowNumber) : null;
    return to && row.transactionType !== to ? [{ id: row.id, from: row.transactionType, to }] : [];
  });
}
