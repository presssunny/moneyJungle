import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { json } from "../journey/journey.utils";
import { importSessions } from "../imports/importSession.service";
import type { LoginMethod, PendingRef, ScrapedAccount, ScrapedTransaction, ScrapeResult, SyncOutcomeItem, SyncPhase, SyncStage, SyncStatus } from "../../types/connections.types";
import { openCredentials } from "./credentialsCipher";
import { cancelUnapproved, decideLoanFollowUp, followUpStages, importLoanDetails, importScrapedLoans, loanDetectionStage, SYNC_FILE_PREFIX } from "./loanSync.service";
import { importStandingOrders, standingOrdersStages, standingOrdersVerificationStage } from "./standingOrdersSync.service";
import { departmentReadList } from "./siteDepartments";
import { notCollectedLabels } from "./syncStageStatus";
import { providerInfo, type ProviderInfo } from "./providers";
import { addDays, bankWorkbook, cardWorkbook, freshTransactions, israelDay, purchaseDay } from "./scrapeWorkbook";
import { processAlive } from "./runProcesses";
import type { ScraperFactory, ScraperRun } from "./scraperAdapter";
import { createIsolatedScraper, redactLog, sweepStaleRuns } from "./scraperIsolation";
import { BROWSER_CLOSED, BROWSER_LAUNCH, BROWSER_TAB_CLOSED, PROBE_DONE } from "./scraperLaunch";
import { BLOCKING_ERRORS, retryBlock } from "./syncPolicy";
import { logError } from "../../utils/safeLog";

const FIRST_SYNC_DAYS = 90;
const APPROVAL_WAIT_MS = 180_000;
const PAGE_WAIT_MS = 60_000;
const OFFICIAL_LOGIN_WAIT_MS = 5 * 60_000;
const STALE_LOCK_MS = 60_000;
// Beyond the worker's own 15-minute hard limit: no live run can still be "running" by then.
const ABANDONED_SYNC_MS = 20 * 60_000;

/** The run this process holds per connection; the DB lock (syncLockedAt) covers other processes. */
interface RunControl {
  cancelled: boolean;
  /** Set the moment the rows are in hand; from then on a cancel is refused, not half-applied. */
  importing: boolean;
  scraper: ScraperRun | null;
}
const active = new Map<number, RunControl>();

type ConnectionRow = NonNullable<Awaited<ReturnType<typeof prisma.financialConnection.findFirst>>>;

/** The HTTP status the library names when the bank's page answered with an error. */
const siteStatus = (errorMessage: string | undefined) => /status code: (\d{3})/.exec(errorMessage ?? "")?.[1] ?? null;

/**
 * Says where it stopped, from what really happened: Chrome never started (ours, nothing reached
 * the bank), the bank's page did not load, she did not finish signing in, or reading failed after login.
 */
function failureMessage(provider: ProviderInfo, errorType: string | undefined, method: LoginMethod = "password", reached: SyncPhase = "launching", errorMessage?: string): string {
  const site = `האתר של ${provider.name}`;
  const signedIn = reached === "fetching" || reached === "building_import";
  if (errorType === BROWSER_LAUNCH) return `הדפדפן לא נפתח במחשב הזה, ולכן לא נוצר קשר עם ${provider.name}. זו תקלה אצלנו ולא בבנק — אפשר לנסות שוב מיד.`;
  if (errorType === "CANCELLED") return "הרענון בוטל. לא נוסף דבר.";
  if (errorType === PROBE_DONE) return `הקלטת מבנה האתר של ${provider.name} הסתיימה. לא נקראו ולא נשמרו תנועות או נתונים מהחשבון.`;
  if (signedIn) {
    return errorType === "TIMEOUT"
      ? `הכניסה הצליחה, אבל ${site} לא הגיב בזמן בזמן קריאת התנועות. לא נוסף דבר. אפשר לנסות שוב.`
      : `הכניסה הצליחה, אבל קריאת התנועות מ${site} נכשלה — ייתכן שהאתר שינה את המבנה שלו. לא נוסף דבר. אפשר להמשיך להעלות דף חשבון כקובץ.`;
  }
  if (method === "official_window") {
    const status = siteStatus(errorMessage);
    switch (errorType) {
      case "TIMEOUT": return reached === "awaiting_user"
        ? `הכניסה בחלון של ${provider.name} לא הסתיימה תוך ${OFFICIAL_LOGIN_WAIT_MS / 60_000} דקות. אפשר לנסות שוב.`
        : `${site} לא נטען בזמן בחלון. ייתכן שיש בעיית רשת או שהאתר עמוס. לא נוסף דבר.`;
      case BROWSER_CLOSED: return `חלון ${provider.name} נסגר לפני שהכניסה והקריאה הסתיימו. לא נוסף דבר.`;
      case BROWSER_TAB_CLOSED: return `הלשונית הראשונה בחלון של ${provider.name} נסגרה, ובלעדיה אי אפשר להמשיך, לכן החלון נסגר. לא נוסף דבר. בניסיון הבא אפשר לפתוח לשוניות נוספות, אבל לא לסגור את הראשונה.`;
      default: return reached === "awaiting_user"
        ? `הכניסה בחלון של ${provider.name} לא הושלמה. לא נוסף דבר. אפשר לנסות שוב או להעלות דף חשבון כקובץ.`
        : status
          ? `החלון נפתח, אבל ${site} החזיר שגיאה (קוד ${status}) ולא הציג את דף הכניסה. לא ננסה לעקוף את זה — אפשר לנסות שוב מאוחר יותר או להעלות דף חשבון כקובץ.`
          : `החלון נפתח, אבל דף הכניסה של ${provider.name} לא נטען. ייתכן שיש בעיית רשת. לא נוסף דבר.`;
    }
  }
  const approval = provider.approvalHint
    ? " אם הבנק ביקש אישור באפליקציה, ייתכן שלא אושר בזמן או שהמסך שהופיע עדיין לא נתמך בחיבור. אפשר להמשיך להעלות דף חשבון כקובץ."
    : "";
  switch (errorType) {
    case "INVALID_PASSWORD": return "שם המשתמש או הסיסמה שגויים. לא ננסה שוב אוטומטית, כדי שהחשבון באתר לא יינעל.";
    case "CHANGE_PASSWORD": return `האתר של ${provider.name} מבקש להחליף סיסמה. יש להחליף אותה באתר ואז לעדכן אותה כאן.`;
    case "ACCOUNT_BLOCKED": return `החשבון באתר של ${provider.name} חסום. יש לפנות אליהם.`;
    case "CANCELLED": return "הרענון בוטל. לא נוסף דבר.";
    case "TWO_FACTOR_RETRIEVER_MISSING": return `האתר של ${provider.name} מבקש קוד אימות, ותהליך כזה עדיין לא נתמך בחיבור. אפשר להמשיך להעלות קבצים.`;
    case "TIMEOUT": return `האתר של ${provider.name} לא סיים את הכניסה בזמן.${approval}`;
    default: return `הכניסה או קריאת הנתונים מ־${provider.name} נכשלו — ייתכן שהאתר השתנה.${approval}`;
  }
}

function lastDigits(accountNumber: string): string {
  return accountNumber.replace(/\D/g, "").slice(-4);
}

// Conditional on "running": a final status is final, so a late write from a dying run cannot undo a cancel.
async function finish(syncId: number, status: SyncStatus, message: string | null, outcome: SyncOutcomeItem[] = [], errorType: string | null = null) {
  await prisma.connectionSync.updateMany({
    where: { id: syncId, status: "running" },
    data: { status, message: message?.slice(0, 500) ?? null, errorType, outcome: json(outcome), finishedAt: new Date() },
  });
}

/**
 * Watermarks: rows on or before a day are already stored. A sync's own rows get
 * an overlap (a card row can post days after its purchase) because the same
 * wording comes back and duplicate review matches it exactly. A file's last day is
 * reopened itself — the file may have closed before that day did — and a differently
 * worded copy of a row it held is caught by the sync's near-duplicate review (banker 2026-10-17).
 */
interface Target {
  key: string;
  label: string;
  storedThrough: string | null;
  /** Card only, by charge date — a later instalment of an old purchase is still new. */
  chargedThrough: string | null;
  /** The file watermarks alone: a pending row never reopens the window below them. */
  filesThrough: string | null;
  filesChargedThrough: string | null;
  answers: { kind: "bank"; accountId: number } | { kind: "credit"; cardId: number } | null;
}

export { SYNC_FILE_PREFIX };
const OVERLAP_DAYS = { bank: 3, card: 14 };

const day = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;
const fileEdge = (date: Date | null | undefined) => { const last = day(date); return last === null ? null : addDays(last, -1); };
const firstSyncDay = () => addDays(israelDay(new Date().toISOString()), -FIRST_SYNC_DAYS);
const later = (a: string | null, b: string | null) => (a === null ? b : b === null || a > b ? a : b);

// A card statement holds its whole charge cycle, so by charge date a file's last day is complete.
function watermark(fromSync: Date | null, fromFiles: Date | null, overlap: number, fileDay: typeof day = fileEdge): string | null {
  const synced = day(fromSync);
  return later(synced === null ? null : addDays(synced, -overlap), fileDay(fromFiles));
}

const syncedFile = { startsWith: SYNC_FILE_PREFIX };

async function bankTarget(accountId: number, label: string): Promise<Target> {
  const [synced, files] = await Promise.all([
    prisma.bankTransaction.aggregate({ where: { bankAccountId: accountId, statementImport: { is: { fileName: syncedFile } } }, _max: { transactionDate: true } }),
    prisma.bankTransaction.aggregate({ where: { bankAccountId: accountId, OR: [{ statementImportId: null }, { statementImport: { is: { fileName: { not: syncedFile } } } }] }, _max: { transactionDate: true } }),
  ]);
  return { key: `bank:${accountId}`, label, storedThrough: watermark(synced._max.transactionDate, files._max.transactionDate, OVERLAP_DAYS.bank), chargedThrough: null, filesThrough: fileEdge(files._max.transactionDate), filesChargedThrough: null, answers: { kind: "bank", accountId } };
}

async function cardTarget(cardId: number, label: string): Promise<Target> {
  const [synced, files] = await Promise.all([
    prisma.creditTransaction.aggregate({ where: { cardId, creditImport: { fileName: syncedFile } }, _max: { transactionDate: true, chargeDate: true } }),
    prisma.creditTransaction.aggregate({ where: { cardId, creditImport: { fileName: { not: syncedFile } } }, _max: { transactionDate: true, chargeDate: true } }),
  ]);
  return {
    key: `card:${cardId}`, label,
    storedThrough: watermark(synced._max.transactionDate, files._max.transactionDate, OVERLAP_DAYS.card),
    chargedThrough: watermark(synced._max.chargeDate, files._max.chargeDate, OVERLAP_DAYS.card, day),
    filesThrough: fileEdge(files._max.transactionDate), filesChargedThrough: day(files._max.chargeDate),
    answers: { kind: "credit", cardId },
  };
}

/**
 * Rows still pending last time may settle with another amount or name, so the
 * window reopens to their day — but never below what a file already covered.
 */
function windowFor(target: Target, carried: PendingRef[]): { after: string; chargeAfter: string } {
  const pendingFloor = carried.length ? addDays(carried.map((ref) => ref.date).sort()[0], -1) : null;
  const reopen = (stored: string | null, files: string | null) => {
    const base = stored ?? addDays(firstSyncDay(), -1);
    return later(pendingFloor !== null && pendingFloor < base ? pendingFloor : base, files)!;
  };
  return {
    after: reopen(target.storedThrough, target.filesThrough),
    chargeAfter: reopen(target.chargedThrough ?? target.storedThrough, target.filesChargedThrough ?? target.filesThrough),
  };
}

function isNewFor(target: Target, carried: PendingRef[]): (txn: ScrapedTransaction) => boolean {
  const { after, chargeAfter } = windowFor(target, carried);
  if (target.answers?.kind !== "credit") return (t) => israelDay(t.date) > after;
  const filesEnd = target.filesThrough && addDays(target.filesThrough, 1);
  const filesCharged = target.filesChargedThrough;
  return (t) => purchaseDay(t) > after
    || (!!t.installments && t.installments.number > 1 && israelDay(t.processedDate) > chargeAfter)
    // Bought within the files' period but charged after the last file's charge day: no uploaded file can hold it.
    || (filesEnd !== null && filesCharged !== null && purchaseDay(t) <= filesEnd && israelDay(t.processedDate) > filesCharged);
}

async function carriedPending(connectionId: number): Promise<Map<string, PendingRef[]>> {
  const last = await prisma.connectionSync.findFirst({ where: { connectionId, status: "succeeded" }, orderBy: { id: "desc" } });
  const items = Array.isArray(last?.outcome) ? (last.outcome as unknown as SyncOutcomeItem[]) : [];
  return new Map(items.map((item) => [item.key, Array.isArray(item.pending) ? item.pending : []]));
}

async function importTarget(userId: number, connectionId: number, provider: ProviderInfo, target: Target, txns: ScrapedTransaction[], carried: PendingRef[], siteBalance: number | null = null): Promise<SyncOutcomeItem> {
  const fresh = freshTransactions(txns, isNewFor(target, carried));
  const workbook = target.answers?.kind === "credit" || !target.answers && provider.kind === "card" ? cardWorkbook(fresh) : bankWorkbook(fresh);
  const base = { key: target.key, target: target.label, rows: workbook.rows, skippedPending: workbook.skippedPending, skippedForeign: workbook.skippedForeign, skippedZero: workbook.skippedZero, storedThrough: target.storedThrough, pending: workbook.pending, foreign: workbook.foreign, siteBalance };
  if (!target.answers) return { ...base, importSessionId: null, note: `${target.label} לא מוגדר במערכת. יש להוסיף אותו במסך הכרטיסים ולרענן שוב — התנועות שלו יילקחו אז.` };
  await cancelUnapproved(userId, connectionId, target.key);
  if (!workbook.rows) return { ...base, importSessionId: null, note: "אין תנועות חדשות" };
  const fileName = `${SYNC_FILE_PREFIX}${provider.name} ${target.label} ${israelDay(new Date().toISOString())}.xlsx`;
  const session = await importSessions.create(userId, fileName, workbook.buffer, target.answers, "sync");
  // An identical file returns its earlier session, which may already be approved.
  if (["review", "completed"].includes(session.status)) return { ...base, importSessionId: null, note: "התנועות האלה כבר נקלטו" };
  return { ...base, importSessionId: session.id };
}

function pickBankAccount(connection: ConnectionRow, accounts: ScrapedAccount[]): ScrapedAccount {
  const hint = connection.accountHint?.replace(/\D/g, "");
  const matches = hint ? accounts.filter((a) => a.accountNumber.replace(/\D/g, "").endsWith(hint)) : accounts;
  if (matches.length !== 1) {
    const endings = accounts.map((a) => lastDigits(a.accountNumber)).join(", ");
    const ask = hint ? `הספרות שנשמרו בחיבור (${hint}) לא מתאימות לאף אחד מהם — יש לתקן אותן.` : "יש לכתוב בחיבור את ספרות החשבון הרצוי.";
    throw ApiError.badRequest(`בכניסה הזו יש ${accounts.length} חשבונות (מסתיימים ב־${endings}). ${ask}`);
  }
  return matches[0];
}

function validAccounts(result: ScrapeResult): ScrapedAccount[] {
  return (result.accounts ?? []).filter((a) => typeof a.accountNumber === "string" && Array.isArray(a.txns));
}

/** One scrape window for the whole login: the oldest day any of its targets still needs. */
function scrapeFrom(targets: Target[], carried: Map<string, PendingRef[]>): Date {
  const days = targets.length
    ? targets.flatMap((t) => Object.values(windowFor(t, carried.get(t.key) ?? [])))
    : [addDays(firstSyncDay(), -1), ...[...carried.values()].flat().map((ref) => addDays(ref.date, -1))];
  // The library dates rows at Israeli midnight (21:00Z the day before); a day's margin keeps the first day, isNew trims the extra.
  return new Date(`${days.sort()[0]}T00:00:00Z`);
}

function setPhase(syncId: number, phase: SyncPhase, deadlineAt: Date | null = null) {
  return prisma.connectionSync.updateMany({ where: { id: syncId, status: "running" }, data: { phase, deadlineAt } });
}

async function run(userId: number, connection: ConnectionRow, syncId: number, factory: ScraperFactory, control: RunControl): Promise<void> {
  const provider = providerInfo(connection.provider);
  if (!provider) return finish(syncId, "failed", "ספק החיבור אינו נתמך");
  const method = connection.loginMethod as LoginMethod;
  // Chained so a late progress write can never overwrite the final status.
  let progress: Promise<unknown> = Promise.resolve();
  let reached: SyncPhase = "launching";
  // Her own credential values, so a library or thrown error that echoes them is redacted in the log.
  let secrets: string[] = [];
  try {
    if (method === "password" && !connection.credentials) throw ApiError.badRequest("חסרים פרטי כניסה לחיבור הזה");
    const credentials = method === "password" ? openCredentials(userId, connection.credentials!) : {};
    secrets = Object.values(credentials);
    if (provider.kind === "bank" && !connection.bankAccountId) throw ApiError.badRequest("יש לבחור לאיזה חשבון בנק במערכת נכנסות התנועות");
    const cards = provider.kind === "card" ? await prisma.creditCard.findMany({ where: { userId }, select: { id: true, lastFour: true } }) : [];
    const known = provider.kind === "bank"
      ? [await bankTarget(connection.bankAccountId!, "חשבון הבנק")]
      : await Promise.all(cards.map((c) => cardTarget(c.id, `כרטיס ${c.lastFour ?? "ללא ספרות ידועות"}`)));
    const carried = await carriedPending(connection.id);
    const defaultTimeout = method === "password" && provider.approvalHint ? APPROVAL_WAIT_MS : PAGE_WAIT_MS;
    const scraper = await factory({
      companyId: provider.id, startDate: scrapeFrom(known, carried), defaultTimeout, loginMethod: method, loginWaitMs: OFFICIAL_LOGIN_WAIT_MS,
      ...(provider.kind === "bank" ? { decideFollowUp: (checking: ScrapeResult) => decideLoanFollowUp(userId, checking) } : {}),
    });
    control.scraper = scraper;
    if (control.cancelled) scraper.cancel();
    await setPhase(syncId, "launching");
    scraper.onProgress((type) => {
      // LOGGING_IN fires once the form is submitted (password) or the bank's page is open (official window).
      // It says nothing about whether the bank asked for an approval, so the phase does not claim one.
      const next: [SyncPhase, Date | null] | null = type === "LOGGING_IN"
        ? [method === "official_window" ? "awaiting_user" : "awaiting_bank", new Date(Date.now() + (method === "official_window" ? OFFICIAL_LOGIN_WAIT_MS : defaultTimeout))]
        : type === "LOGIN_SUCCESS" ? ["fetching", null] : null;
      if (next) reached = next[0];
      if (next) progress = progress.then(() => setPhase(syncId, ...next)).catch((error: unknown) => logError("[סנכרון] עדכון מצב נכשל", error));
    });
    const result = await scraper.scrape(credentials);
    await progress;
    // Checked and flagged in one synchronous step, so cancel() either wins here or is refused.
    control.importing = true;
    // A cancel she sent while the fetch was finishing still wins: nothing read after it is offered.
    if (control.cancelled) return finish(syncId, "cancelled", failureMessage(provider, "CANCELLED", method), [], "CANCELLED");
    if (!result.success) {
      // The library's own reason, redacted: the stored message is for her, this line is for whoever debugs it.
      console.warn(`[סנכרון] ${provider.name}: נכשל (${result.errorType ?? "לא ידוע"}) בשלב ${reached}: ${redactLog(result.errorMessage ?? "", secrets).replace(/\s+/g, " ").slice(0, 300)}`);
      if (result.errorType === "CANCELLED") return finish(syncId, "cancelled", failureMessage(provider, "CANCELLED", method), [], "CANCELLED");
      // In the official window she types nothing of ours; a "wrong password" there is not a stored-credentials problem.
      if (method === "password" && (BLOCKING_ERRORS as readonly string[]).includes(result.errorType ?? "")) {
        await prisma.financialConnection.update({ where: { id: connection.id }, data: { blockedReason: result.errorType } });
      }
      return finish(syncId, "failed", failureMessage(provider, result.errorType, method, reached, result.errorMessage), [], result.errorType ?? "GENERAL_ERROR");
    }
    await setPhase(syncId, "building_import");
    await prisma.financialConnection.update({ where: { id: connection.id }, data: { verifiedAt: connection.verifiedAt ?? new Date() } });
    const accounts = validAccounts(result);
    const outcome: SyncOutcomeItem[] = [];
    let notCollected: string[] = [];
    if (provider.kind === "bank") {
      const account = pickBankAccount(connection, accounts);
      const checking = await importTarget(userId, connection.id, provider, known[0], account.txns, carried.get(known[0].key) ?? [], account.balance ?? null);
      // A test factory can run the follow-up with the flag unset; its report is the proof it ran.
      const followedUp = process.env.CONNECTION_LOANS_DEPARTMENT === "1" || !!result.extras?.followUp;
      const loans = await importScrapedLoans(userId, connection.id, provider, result.extras)
        .catch((): { items: SyncOutcomeItem[]; stage: SyncStage } => ({ items: [], stage: { stage: "loan_schedule_import", state: "failed", code: "IMPORT_FAILED" } }));
      // Each is its own import she approves; one failing costs neither the checking rows nor the other.
      const siteItem = (label: string, write: () => Promise<SyncOutcomeItem | null>) => write().catch((error: unknown) => {
        console.error(`[סנכרון] שמירת ${label} מאתר הבנק נכשלה`, error instanceof Error ? error.name : "unknown");
        return null;
      });
      const details = await siteItem("פרטי הלוואות", () => importLoanDetails(userId, connection.id, provider, connection.bankAccountId!, result.extras));
      const orders = await siteItem("הוראות קבע", () => importStandingOrders(userId, connection.id, provider, connection.bankAccountId!, result.extras));
      const readsStandingOrders = departmentReadList(process.env.CONNECTION_DEPARTMENT_READ).includes("standing_orders");
      const detection = loanDetectionStage(account.txns);
      const stages: SyncStage[] = [
        { stage: "checking", state: "done", code: null, count: checking.rows },
        detection, ...followUpStages(followedUp, method, result.extras, detection.code !== "NO_LOAN_LINES"), loans.stage,
        ...await standingOrdersStages(userId, connection.bankAccountId!, account.txns, standingOrdersVerificationStage(readsStandingOrders, method, result.extras)),
      ];
      notCollected = notCollectedLabels(stages);
      outcome.push({ ...checking, stages }, ...loans.items, ...[details, orders].filter((item): item is SyncOutcomeItem => item !== null));
    } else {
      for (const account of accounts) {
        const digits = lastDigits(account.accountNumber);
        const card = cards.find((c) => c.lastFour === digits);
        const target = card ? known[cards.indexOf(card)] : { key: `card-digits:${digits}`, label: `כרטיס ${digits}`, storedThrough: null, chargedThrough: null, filesThrough: null, filesChargedThrough: null, answers: null };
        outcome.push(await importTarget(userId, connection.id, provider, target, account.txns, carried.get(target.key) ?? []));
      }
    }
    await prisma.financialConnection.update({ where: { id: connection.id }, data: { lastSyncAt: new Date() } });
    // The checking message stays what it was whatever the follow-up did; loan schedules are counted in their stage.
    const accountItems = outcome.filter((o) => (o.kind ?? "account") === "account");
    const ready = accountItems.filter((o) => o.importSessionId).length;
    console.log(`[סנכרון] ${provider.name}: ${accountItems.map((o) => `${o.target} — ${o.rows} שורות בחלון, ${o.skippedPending} בהמתנה, ${o.skippedForeign} במטבע זר, ${o.skippedZero} בסכום 0`).join(" · ") || "לא נמצאו חשבונות"}`);
    // Counts and codes only: a loan's number, balance or rate never reaches the log (CLAUDE.md §7).
    const stages = outcome.find((o) => o.stages)?.stages;
    if (stages) console.log(`[סנכרון] ${provider.name}: שלבי הסנכרון — ${stages.map((s) => `${s.stage}=${s.state}${s.code ? `/${s.code}` : ""}${s.count !== undefined ? `(${s.count})` : ""}${s.rejected ? ` rejected=${s.rejected}` : ""}`).join(" ")}`);
    const message = ready === 1 ? "דוח אחד מחכה לאישור במסך הייבוא" : ready ? `${ready} דוחות מחכים לאישור במסך הייבוא` : "לא נמצאו תנועות חדשות לאישור";
    await finish(syncId, "succeeded", notCollected.length ? `${message} · לא נאספו: ${notCollected.join(", ")} — ראו פירוט` : message, outcome);
  } catch (error) {
    await progress;
    const message = error instanceof ApiError ? error.message : failureMessage(provider, undefined, method, reached);
    console.error(`[סנכרון] ${provider.name}: שגיאה`, redactLog(error instanceof Error ? error.message : String(error), secrets));
    await finish(syncId, "failed", message, [], error instanceof ApiError ? "APP" : "GENERAL_ERROR");
  }
}

/** Only the holder releases: the claim's own timestamp is its token. */
const releaseLock = (connectionId: number, claimedAt: Date) => prisma.financialConnection.updateMany({ where: { id: connectionId, syncLockedAt: claimedAt }, data: { syncLockedAt: null } });

async function lastSyncOf(connectionId: number) {
  return prisma.connectionSync.findFirst({ where: { connectionId }, orderBy: { id: "desc" }, select: { status: true, errorType: true, finishedAt: true } });
}

export const connectionSync = {
  /**
   * Starts one connection's sync in the background. A failure is recorded on its own sync row only.
   * The DB lock is claimed atomically, so a double click or a second server cannot log in twice.
   */
  async start(userId: number, connectionId: number, factory: ScraperFactory = createIsolatedScraper) {
    const connection = await prisma.financialConnection.findFirst({ where: { id: connectionId, userId } });
    if (!connection) throw ApiError.notFound("החיבור לא נמצא");
    const refuse = (last: Awaited<ReturnType<typeof lastSyncOf>>, current: { loginMethod: string; blockedReason: string | null }) => {
      if (last?.status === "running" || active.has(connectionId)) return ApiError.conflict("הסנכרון של החיבור הזה כבר רץ");
      const block = retryBlock(current, last);
      return block ? (block.reason === "cooldown" ? ApiError.tooManyRequests(block.message) : ApiError.conflict(block.message)) : null;
    };
    const early = refuse(await lastSyncOf(connectionId), connection);
    if (early) throw early;
    const claimedAt = new Date();
    const { count } = await prisma.financialConnection.updateMany({ where: { id: connectionId, userId, syncLockedAt: null }, data: { syncLockedAt: claimedAt } });
    if (!count) throw ApiError.conflict("הסנכרון של החיבור הזה כבר רץ");
    // Re-read under the lock: a run that ended between the check and the claim may have just blocked retries.
    const locked = await prisma.financialConnection.findUniqueOrThrow({ where: { id: connectionId } });
    const late = refuse(await lastSyncOf(connectionId), locked);
    if (late) {
      await releaseLock(connectionId, claimedAt);
      throw late;
    }
    const control: RunControl = { cancelled: false, importing: false, scraper: null };
    active.set(connectionId, control);
    let sync;
    try {
      sync = await prisma.connectionSync.create({ data: { connectionId, userId, status: "running", phase: "queued", method: connection.loginMethod, ownerPid: process.pid } });
    } catch (error) {
      active.delete(connectionId);
      await releaseLock(connectionId, claimedAt);
      throw error;
    }
    const done = run(userId, locked, sync.id, factory, control)
      .catch((error: unknown) => console.error("[סנכרון] כשל לא צפוי", redactLog(error instanceof Error ? error.stack ?? error.message : String(error))))
      .finally(async () => {
        active.delete(connectionId);
        await releaseLock(connectionId, claimedAt).catch((error: unknown) => logError("[סנכרון] שחרור נעילה נכשל", error));
      });
    return { sync, done };
  },

  /** Stops a login or fetch this process runs. Once the rows are read, the import screen is where to reject them. */
  async cancel(userId: number, connectionId: number) {
    const sync = await prisma.connectionSync.findFirst({ where: { connectionId, userId, status: "running" }, orderBy: { id: "desc" } });
    if (!sync) throw ApiError.conflict("אין רענון פעיל לבטל");
    const control = active.get(connectionId);
    if (!control) throw ApiError.conflict("הרענון רץ בתהליך שרת אחר ולא ניתן לבטל אותו מכאן.");
    if (control.importing) throw ApiError.conflict("התנועות כבר נקראו ומוכנות לבדיקה. אפשר לדחות אותן במסך הייבוא.");
    control.cancelled = true;
    control.scraper?.cancel();
    await prisma.connectionSync.updateMany({ where: { id: sync.id }, data: { cancelRequestedAt: new Date() } });
  },

  /**
   * A restart kills the browser mid-login; its sync must not look alive forever. Only syncs whose
   * process is gone are failed — a test run or a second server must not end a live one.
   */
  async failInterrupted() {
    const running = await prisma.connectionSync.findMany({ where: { status: "running" }, select: { id: true, connectionId: true, ownerPid: true, startedAt: true } });
    const abandonedBefore = Date.now() - ABANDONED_SYNC_MS;
    // The age check covers a dead owner whose pid was since reused by an unrelated process.
    const orphaned = running.filter((s) => s.ownerPid === null || s.startedAt.getTime() < abandonedBefore
      || (s.ownerPid === process.pid ? !active.has(s.connectionId) : !processAlive(s.ownerPid)));
    if (orphaned.length) {
      await prisma.connectionSync.updateMany({
        where: { id: { in: orphaned.map((s) => s.id) }, status: "running" },
        data: { status: "failed", errorType: "INTERRUPTED", message: "השרת הופעל מחדש באמצע הסנכרון. אפשר לנסות שוב.", finishedAt: new Date() },
      });
      console.warn(`[סנכרון] ${orphaned.length} סנכרונים שנקטעו סומנו ככושלים`);
    }
    const live = running.filter((s) => !orphaned.includes(s)).map((s) => s.connectionId);
    // An orphan's lock goes at once; a lock with no sync row at all (a crash between claim and create) after a minute.
    await prisma.financialConnection.updateMany({
      where: {
        id: { notIn: [...live, ...active.keys()] },
        OR: [{ id: { in: orphaned.map((s) => s.connectionId) } }, { syncLockedAt: { lt: new Date(Date.now() - STALE_LOCK_MS) } }],
      },
      data: { syncLockedAt: null },
    });
    const swept = sweepStaleRuns();
    if (swept) console.warn(`[סנכרון] נוקו ${swept} תיקיות דפדפן שנשארו מסנכרון שנקטע`);
  },
};
