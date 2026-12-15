/**
 * The real bank files the parsers are verified against — account numbers,
 * balances, employer names, so they are git-ignored and a fresh clone has none.
 * Suites skip rather than fail, which means a green run without them proves
 * nothing; `npm run test:fixtures` reports what is present.
 */
import fs from "fs";
import path from "path";
import { parseCreditFile } from "../modules/credit/creditParser.service";

export const FIXTURES_DIR = path.resolve(__dirname, "../../tests/fixtures");

/** The files the golden suites look for. Names are ours, not the bank's. */
export const FIXTURES = {
  bankStatementJuly: "bank-statement.xlsx",
  bankStatementH1: "bank-statement-h1.xlsx",
  bankStatementPdf: "bank-statement.pdf",
  bankStatementDailyPdf: "bank-statement-daily.pdf",
  bankStatementDailyStartPdf: "bank-statement-daily-start.pdf",
  loanSchedule432: "loan-schedule-1.xlsx",
  loanSchedule562: "loan-schedule-2.xlsx",
  creditStatement: "credit-statement.xlsx",
} as const;

export type FixtureName = keyof typeof FIXTURES;

export function fixturePath(name: FixtureName): string {
  return path.join(FIXTURES_DIR, FIXTURES[name]);
}

export function hasFixture(name: FixtureName): boolean {
  return fs.existsSync(fixturePath(name));
}

/**
 * Answers for importing the real credit fixture (M8): the file holds more than one card, so each card group read from
 * the file itself gets its own synthetic card and an explicit mapping — the way she maps them. A row without card
 * digits is never assigned to a known card: the helper refuses instead of guessing.
 */
export async function creditFixtureAnswers(userId: number, createCard: (data: { userId: number; name: string; issuer: string; lastFour: string }) => Promise<{ id: number }>) {
  const rows = parseCreditFile(readFixture("creditStatement"));
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (!row.cardLastFour) throw new Error("בקובץ האשראי יש שורה בלי ספרות כרטיס — אין לשייך אותה לכרטיס בלי ראיה מהמקור");
    counts.set(row.cardLastFour, (counts.get(row.cardLastFour) ?? 0) + 1);
  }
  const groups: Array<{ lastFour: string; cardId: number; rows: number }> = [];
  for (const [lastFour, count] of counts) groups.push({ lastFour, cardId: (await createCard({ userId, name: `test ${groups.length + 1}`, issuer: "test", lastFour })).id, rows: count });
  return { answers: { kind: "credit" as const, cardMap: Object.fromEntries(groups.map((g) => [g.lastFour, g.cardId])) }, groups };
}

export function readFixture(name: FixtureName): Buffer {
  const file = fixturePath(name);
  if (!fs.existsSync(file)) {
    throw new Error(
      `חסר קובץ בדיקה: ${FIXTURES[name]}\n` +
        `יש להעתיק את דף החשבון האמיתי אל ${FIXTURES_DIR}\n` +
        `(ראה tests/fixtures/README.md)`
    );
  }
  return fs.readFileSync(file);
}
