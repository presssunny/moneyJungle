import * as XLSX from "xlsx";
import { prisma } from "../../config/database";
import { Prisma } from "../../../generated/prisma/client";
import { settlementStoreReady } from "./settlementGuard.service";

/**
 * C2: what a card statement says about which card it is — read beside the transaction parser, never through it,
 * so parsing, amounts and dates stay exactly as they were (creditParser.service is untouched).
 *
 * Four kinds are kept apart because they prove different things (B7–B8):
 *  - physical_last4  — the "כרטיס" / "4 ספרות" column: the digits the card company prints per row;
 *  - statement_title — the card a title line names ("…לכרטיס ויזה 3704"): the statement's own label, which can
 *                      name a card that is not the one she holds;
 *  - wallet_token    — "מזהה כרטיס בארנק דיגיטלי": a phone-wallet token, never the card number;
 *  - bank_payment_ref — the digits a bank line names; read at matching time (C3), not from card files.
 * Everything extracted is a suggestion. Nothing here confirms an identifier, changes a card's digits or merges
 * two cards; duplicates and differences only become warnings for her to decide.
 */

type Kind = "physical_last4" | "statement_title" | "wallet_token";
export interface ExtractedIdentifier {
  kind: Kind;
  value: string;
  source: "file_title" | "file_column";
  /** The same row's card digits, which say which card the identifier travels with (null for a title). */
  physical: string | null;
  rows: number;
  sheets: string[];
}

type Cell = string | number | Date | boolean | null | undefined;
const text = (c: Cell) => String(c ?? "").replace(/\s+/g, " ").trim();
/** The parser's own card column — the same expression, so both read the same column. */
const CARD_HEADER = /^(?:מספר\s*)?כרטיס$|^4\s*ספרות/;
/** "מזהה כרטיס בארנק דיגיטלי" (the real files spell it "דיגילטי"): matched on its first words only. */
const WALLET_HEADER = /מזהה\s*כרטיס\s*בארנק/;
/** "לכרטיס ויזה 3704": the last four digits after "לכרטיס". An account number ("לחשבון … #5700") is not a card. */
const TITLE_CARD = /לכרטיס(?:\s+[^\d\s#]+)*\s+(\d{4})(?!\d)/;
const LAST_DIGITS = /(\d{4})(?!.*\d)/;

export function extractCardIdentifiers(buffer: Buffer): ExtractedIdentifier[] {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const found = new Map<string, ExtractedIdentifier>();
  const add = (kind: Kind, value: string, source: ExtractedIdentifier["source"], physical: string | null, sheet: string, rows: number) => {
    const key = `${kind}|${value}|${physical ?? ""}`;
    const entry = found.get(key) ?? { kind, value, source, physical, rows: 0, sheets: [] };
    entry.rows += rows;
    if (!entry.sheets.includes(sheet)) entry.sheets.push(sheet);
    found.set(key, entry);
  };
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<Cell[]>(sheet, { header: 1, defval: null });
    const headerIndex = rows.slice(0, 30).findIndex((row) => (row ?? []).some((c) => CARD_HEADER.test(text(c)) || WALLET_HEADER.test(text(c))));
    // Title lines: the rows above the table (or the first ten when the sheet has no card column).
    for (const row of rows.slice(0, headerIndex >= 0 ? headerIndex : 10)) {
      for (const cell of row ?? []) {
        const digits = TITLE_CARD.exec(text(cell))?.[1];
        if (digits) add("statement_title", digits, "file_title", null, sheetName, 0);
      }
    }
    if (headerIndex < 0) continue;
    const header = rows[headerIndex] ?? [];
    const cardColumn = header.findIndex((c) => CARD_HEADER.test(text(c)));
    const walletColumn = header.findIndex((c) => WALLET_HEADER.test(text(c)));
    for (const row of rows.slice(headerIndex + 1)) {
      if (!row) continue;
      const physical = cardColumn >= 0 ? LAST_DIGITS.exec(text(row[cardColumn]))?.[1] ?? null : null;
      if (physical) add("physical_last4", physical, "file_column", physical, sheetName, 1);
      const token = walletColumn >= 0 ? text(row[walletColumn]).slice(0, 32) : "";
      if (token) add("wallet_token", token, "file_column", physical, sheetName, 1);
    }
  }
  return [...found.values()];
}

type Db = Prisma.TransactionClient;
const asArray = (value: Prisma.JsonValue | null): Prisma.JsonArray => (Array.isArray(value) ? value : []);
const importsOf = (evidence: Prisma.JsonValue | null): number[] => {
  const list = evidence !== null && typeof evidence === "object" && !Array.isArray(evidence) ? evidence.imports : undefined;
  return Array.isArray(list) ? list.filter((x): x is number => typeof x === "number") : [];
};

/**
 * Store what one import's file said, as suggestions only. `cardFor` maps a row's card digits to the card the
 * import assigned those rows to (null: no card, or not known). A value seen again on the same card only gains
 * the import in its evidence and a "seen" entry in its history — its status (suggested, confirmed or rejected by
 * her) is never touched. The import keeps a summary in `statement_meta`.
 */
export async function recordImportIdentifiers(db: Db, userId: number, creditImportId: number, extracted: ExtractedIdentifier[] | null, cardFor: (physical: string | null) => number | null) {
  if (!settlementStoreReady) return;
  if (extracted === null) {
    await db.creditImport.update({ where: { id: creditImportId }, data: { statementMeta: { version: 1, extraction: "failed" } } });
    return;
  }
  const at = new Date().toISOString();
  const stored: Prisma.InputJsonValue[] = [];
  for (const x of extracted) {
    const cardId = cardFor(x.physical);
    const existing = await db.cardIdentifier.findFirst({ where: { userId, cardId, kind: x.kind, value: x.value } });
    if (existing) {
      const imports = importsOf(existing.evidence);
      if (!imports.includes(creditImportId)) {
        await db.cardIdentifier.update({ where: { id: existing.id }, data: {
          evidence: { imports: [...imports, creditImportId], rows: x.rows, sheets: x.sheets },
          history: [...asArray(existing.history), { action: "seen", at, creditImportId }],
          version: { increment: 1 },
        } });
      }
    } else {
      await db.cardIdentifier.create({ data: {
        userId, cardId, kind: x.kind, value: x.value, source: x.source, status: "suggested",
        evidence: { imports: [creditImportId], rows: x.rows, sheets: x.sheets },
        history: [{ action: "extracted", at, creditImportId, source: x.source }],
      } });
    }
    stored.push({ kind: x.kind, value: x.value, source: x.source, rows: x.rows, cardId });
  }
  await db.creditImport.update({ where: { id: creditImportId }, data: { statementMeta: { version: 1, extraction: "ok", extractedAt: at, identifiers: stored } } });
}

/** Extraction must never stop an import: a file the parser accepted but this reader cannot read records "failed". */
export function extractOrNull(buffer: Buffer): ExtractedIdentifier[] | null {
  try { return extractCardIdentifiers(buffer); } catch { return null; }
}

export type IdentityWarning =
  | { type: "duplicate_identifier"; kind: string; value: string; cardIds: number[] }
  | { type: "duplicate_last_four"; value: string; cardIds: number[] }
  | { type: "last_four_differs"; kind: string; value: string; cardId: number; cardLastFour: string | null }
  | { type: "identifier_without_card"; kind: string; value: string; identifierId: number }
  | { type: "card_digits_unknown"; cardId: number };

/** Warnings only: two cards sharing an identifier may be one card or two, and only she can say which. */
export function identityWarnings(
  cards: Array<{ id: number; lastFour: string | null }>,
  identifiers: Array<{ id: number; cardId: number | null; kind: string; value: string; status: string }>,
): IdentityWarning[] {
  const out: IdentityWarning[] = [];
  const live = identifiers.filter((i) => i.status !== "rejected");
  const byValue = new Map<string, Set<number>>();
  for (const i of live) if (i.cardId !== null) byValue.set(`${i.kind}|${i.value}`, (byValue.get(`${i.kind}|${i.value}`) ?? new Set<number>()).add(i.cardId));
  for (const [key, ids] of byValue) if (ids.size > 1) {
    const [kind, value] = key.split("|") as [string, string];
    out.push({ type: "duplicate_identifier", kind, value, cardIds: [...ids].sort((a, b) => a - b) });
  }
  const byDigits = new Map<string, number[]>();
  for (const c of cards) if (c.lastFour !== null) byDigits.set(c.lastFour, [...(byDigits.get(c.lastFour) ?? []), c.id]);
  for (const [value, ids] of byDigits) if (ids.length > 1) out.push({ type: "duplicate_last_four", value, cardIds: ids.sort((a, b) => a - b) });
  const cardById = new Map(cards.map((c) => [c.id, c]));
  for (const i of live) {
    if (i.cardId === null) { out.push({ type: "identifier_without_card", kind: i.kind, value: i.value, identifierId: i.id }); continue; }
    const card = cardById.get(i.cardId);
    if (card && (i.kind === "physical_last4" || i.kind === "statement_title") && card.lastFour !== i.value) {
      out.push({ type: "last_four_differs", kind: i.kind, value: i.value, cardId: card.id, cardLastFour: card.lastFour });
    }
  }
  for (const c of cards) if (c.lastFour === null) out.push({ type: "card_digits_unknown", cardId: c.id });
  return out;
}

export const cardIdentity = {
  /** Read-only: each card with its identifiers and every warning. Unavailable until the C1/C2 tables exist. */
  async overview(userId: number) {
    if (!settlementStoreReady) return { available: false as const, cards: [], identifiers: [], warnings: [] };
    const [cards, identifiers] = await Promise.all([
      prisma.creditCard.findMany({ where: { userId }, select: { id: true, name: true, issuer: true, lastFour: true, lastFourStatus: true }, orderBy: { id: "asc" } }),
      prisma.cardIdentifier.findMany({ where: { userId }, select: { id: true, cardId: true, kind: true, value: true, source: true, status: true, evidence: true, createdAt: true }, orderBy: { id: "asc" } }),
    ]);
    return { available: true as const, cards, identifiers, warnings: identityWarnings(cards, identifiers) };
  },
};
