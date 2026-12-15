import type { Expense } from "../../types/models";

/** One key per ledger row across sources: a card row and a manual expense can share an id. */
export const rowKey = (row: Expense) => `${row.source === "credit" ? "credit" : "expense"}-${row.id}`;
