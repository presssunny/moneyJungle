import { readFile } from "node:fs/promises";
import { Prisma } from "../../../generated/prisma/client";
import { z } from "zod";
import { prisma, withFinancialTransaction } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { documentStorage } from "../documents/documentStorage.service";
import { documentsService } from "../documents/documents.service";
import { bankService } from "../bank/bank.service";
import { describeIngestionIssueCounts, describeIngestionIssues, describeIngestionReport, isDirectDebitIssue, parseBankStatement, parseBankStatementPdf, readPdfText, type ParsedBankStatement } from "../bank/bankParser.service";
import { creditService } from "../credit/credit.service";
import { withSettlementGuard } from "../cardSettlement/settlementGuard.service";
import { applyCardLoanAnswer, findCardLoans, parseCreditFile, type ParsedCreditRow } from "../credit/creditParser.service";

/** The cards a statement names, in file order, with their row count and net total. A row naming no card is its own group. */
function cardGroups(rows: ParsedCreditRow[]): Array<{ lastFour: string; label: string; count: number; total: number }> {
  const groups = new Map<string, { lastFour: string; label: string; count: number; total: number }>();
  for (const row of rows) {
    if (row.cardLabel === undefined) continue;
    const lastFour = row.cardLastFour ?? "";
    const group = groups.get(lastFour) ?? { lastFour, label: row.cardLabel || "בלי כרטיס", count: 0, total: 0 };
    group.count += 1; group.total = Math.round((group.total + row.amount) * 100) / 100;
    groups.set(lastFour, group);
  }
  return [...groups.values()];
}
import { loanScheduleService, matchingScheduleLoan } from "../loans/loanSchedule.service";
import { parseLoanSchedule } from "../loans/loanSchedule.parser";
import { importsService } from "./imports.service";
import { parseExpensesFile } from "./importsParser.service";
import { detectStatement, hashFile, isScheduleText } from "./statementDetector.service";
import { importRows, withCards, type ImportOrigin, type PreviewRow, type SourceRef } from "./importRows.service";
import { json } from "../journey/journey.utils";
import { statementCommitmentsService } from "../bank/statementCommitments.service";
import type { DetectedCommitment } from "../../types/commitments.types";
import type { SiteSnapshotPreview } from "../../types/siteSnapshot.types";
import { commitSiteSnapshot, isSiteSnapshotKind, prepareSiteSnapshot, type SiteSnapshotSession } from "./siteSnapshotImport";

export const answersSchema = z.object({
  kind: z.enum(["bank", "credit", "loan_schedule", "expense_sheet", "loan_details", "standing_orders"]).optional(),
  accountId: z.number().int().positive().optional(), cardId: z.number().int().positive().optional(),
  loanId: z.number().int().positive().optional(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  /** A card loan in the statement: "financing" keeps its proceeds and repayments out of spending. */
  cardLoans: z.enum(["financing", "spending"]).optional(),
  /** A loan schedule: create a new loan from it (her explicit choice), or replace the schedule of the loan it points at. */
  newLoan: z.boolean().optional(), replaceSchedule: z.boolean().optional(),
  /** A statement of several cards: last four digits as printed -> her card. */
  cardMap: z.record(z.string().regex(/^\d{4}$/), z.number().int().positive()).optional(),
  /** Her consent to fill a missing charge date on stored card rows this statement repeats (never overwrites one). */
  enrichChargeDates: z.boolean().optional(),
}).strict();
type Answers = z.infer<typeof answersSchema>;
export interface ImportPreview {
  rows: PreviewRow[]; total: number; count: number; warnings: string[]; questions: string[];
  /** A card loan the statement shows: the amount paid at once and how many of its instalments are in the file. */
  cardLoan?: { amount: number; repayments: number };
  /** A statement of several cards: each card as printed, its rows, and the card of hers it goes to (null = not yet). */
  cards?: Array<{ lastFour: string; label: string; count: number; total: number; cardId: number | null }>;
  /** Stored card rows without a charge date that this statement repeats with one — filled only with her consent. */
  chargeDateEnrichments?: number;
  blockingIssues?: string[]; details?: string[];
  validation?: { balanceChecked: boolean; balanceMismatchCount: number; rejectedRowCount: number; reviewRowCount: number; balanceMode?: "per_transaction" | "daily" };
  previousImportId?: number;
  /** Fixed debits the statement proves that nothing tracks yet — offered pre-checked. */
  commitments?: DetectedCommitment[];
  /** loan_details | standing_orders: what the bank's pages showed, matched to what she already has. */
  siteSnapshot?: SiteSnapshotPreview;
}
async function owned(userId: number, id: string) {
  const session = await prisma.importSession.findFirst({ where: { id, userId } });
  if (!session) throw ApiError.notFound("הייבוא לא נמצא");
  return session;
}
async function bytes(storagePath: string) {
  const path = documentStorage.resolve(storagePath);
  if (!path) throw ApiError.badRequest("הקובץ אינו זמין — יש להעלות אותו מחדש");
  try { return await readFile(path); } catch { throw ApiError.badRequest("הקובץ אינו זמין — יש לבטל את הייבוא ולהעלות אותו מחדש"); }
}
/**
 * importSchedule would carve the oldest statement placeholder, or attach to whichever loan came first:
 * with several candidates for the same loan number that is a guess, so she picks (answers.loanId).
 */
async function ambiguousTrack(userId: number, loanNumber: string, trackNumber: string | null): Promise<boolean> {
  if (await prisma.loan.findFirst({ where: { userId, loanNumber, trackNumber }, select: { id: true } })) return false;
  const placeholders = await prisma.loan.count({ where: { userId, loanNumber, scheduleSource: "statement", status: { not: "finished" } } });
  return placeholders > 1 || (trackNumber === null && await prisma.loan.count({ where: { userId, loanNumber } }) > 1);
}
async function prepare(userId: number, buffer: Buffer, fileName: string, answers: Answers, session: SiteSnapshotSession) {
  if (isSiteSnapshotKind(answers.kind)) {
    const { blockingIssues, warnings, siteSnapshot } = await prepareSiteSnapshot(userId, answers.kind, buffer, answers, session);
    const preview: ImportPreview = { rows: [], total: 0, count: 0, warnings, questions: [], blockingIssues, ...(siteSnapshot ? { siteSnapshot } : {}) };
    return { kind: answers.kind, preview };
  }
  const detected = detectStatement(buffer, fileName);
  const isPdf = /\.pdf$/i.test(fileName) || buffer.subarray(0,5).toString() === "%PDF-";
  let kind: string = answers.kind ?? (isPdf ? "unknown" : detected.kind);
  let detectedBank: ParsedBankStatement | undefined;
  // Whatever kind was chosen: a schedule read as a statement turns its future payments into transactions.
  if (isPdf && isScheduleText(await readPdfText(buffer).catch(() => ""))) {
    const preview: ImportPreview = { rows: [], total: 0, count: 0, warnings: [], questions: [],
      blockingIssues: ["לוח סילוקין נקלט כרגע רק מקובץ Excel. אפשר להוריד מהבנק את הלוח כקובץ Excel ולהעלות אותו כאן."] };
    return { kind: "loan_schedule", preview };
  }
  if (kind === "unknown" && isPdf) {
    // Physical table headers and dated rows establish the kind; an extension cannot.
    try { detectedBank = await parseBankStatementPdf(buffer, { requireColumns: true }); kind = "bank"; }
    catch { /* An unrecognized document still needs a type selection. */ }
  }
  if (kind === "unknown" && !isPdf) {
    try { if (parseExpensesFile(buffer).length) kind = "expense_sheet"; } catch { /* Ask, do not import. */ }
  }
  const preview: ImportPreview = { rows: [], total: 0, count: 0, warnings: [], questions: [], blockingIssues: [] };
  if (kind === "unknown") { preview.questions.push("יש לבחור את סוג הדוח. קובץ PDF נתמך כאן רק כדף חשבון עו״ש."); return { kind, preview }; }
  if (kind === "bank") {
    const parsed = detectedBank ?? (isPdf ? await parseBankStatementPdf(buffer) : parseBankStatement(buffer));
    preview.rows = parsed.rows.map(r=>({ date: r.date.toISOString().slice(0,10), name:r.description, amount:r.type === "deposit" ? r.amount : -r.amount, ...(typeof r.raw.sourceRow === "number" ? { sourceRow: r.raw.sourceRow } : {}) }));
    if (!answers.accountId || !await prisma.bankAccount.findFirst({where:{id:answers.accountId,userId}})) preview.questions.push("יש לבחור את חשבון הבנק שאליו שייך הדף, או להוסיף אותו");
    else preview.commitments = await statementCommitmentsService.detect(userId, answers.accountId, parsed.rows);
    const { rejected, balanceMismatches, review } = parsed.report;
    const readingIssues = review.filter(issue => issue.kind === "reading");
    const directDebitIssues = review.filter(isDirectDebitIssue);
    const loanCreditIssues = review.filter(issue => issue.kind === "classification" && !isDirectDebitIssue(issue));
    if (rejected.length) preview.blockingIssues!.push(`לא הצלחנו לקרוא ${rejected.length} שורות בדוח. לא נוסף דבר. אפשר לנסות עיבוד מחדש או להעלות את הדוח בפורמט Excel.`);
    if (balanceMismatches.length) preview.blockingIssues!.push(`בדיקת היתרות מצאה ${balanceMismatches.length} אי־התאמות בדוח: היתרה שהבנק הדפיס לא מתאימה לתנועות שלפניה. לא נוסף דבר. ${isPdf ? "אפשר לנסות עיבוד מחדש או להעלות את הדוח בפורמט Excel."
      : balanceMismatches.filter(m => m.printed === 0).length * 2 >= balanceMismatches.length ? "ברוב השורות האלה הבנק הדפיס יתרה 0, כנראה יתרה שמודפסת רק בסוף היום בפריסה שעדיין לא נתמכת. זה לא אומר שהקובץ חסר."
      : "כדאי לבדוק שזה הייצוא המלא מהבנק, בלי סינון, מיון או עריכה."}`);
    if (readingIssues.length && !balanceMismatches.length) preview.blockingIssues!.push(`לא הצלחנו לאמת את הקריאה של ${readingIssues.length} שורות בדוח. לא נוסף דבר. אפשר להעלות את הדוח בפורמט Excel.`);
    // Each mismatch already names the row, so its paired reading issue would repeat it.
    preview.details = describeIngestionIssues({ rejected, balanceMismatches, review: balanceMismatches.length ? [] : [...readingIssues, ...directDebitIssues] });
    console.log(`[תצוגת ייבוא בנק] ${describeIngestionReport(parsed.report)}`);
    const issueCounts = describeIngestionIssueCounts(parsed.report);
    if (issueCounts) console.warn(`[תצוגת ייבוא בנק] ${issueCounts} — הפירוט במסך הייבוא`);
    if (loanCreditIssues.length) preview.warnings.push(`נמצאו ${loanCreditIssues.length} זיכויים המתוארים כתשלומי קרן או הלוואה. הם לא ייספרו כהחזרי הלוואה.`);
    if (directDebitIssues.length) preview.warnings.push(`נמצאו ${directDebitIssues.length} הרשאות לחיוב שלא מציינות חברת כרטיס. הן ייספרו כהוצאה רגילה. אם אחת מהן היא חיוב של כרטיס אשראי, אפשר להחריג אותה במסך ההתאמה אחרי הייבוא.`);
    preview.validation = {
      balanceChecked: parsed.rows.length > 0 && !rejected.length && !readingIssues.length && parsed.rows.every(row => row.balanceCheck === "printed" || row.balanceCheck === "chain"),
      balanceMismatchCount: balanceMismatches.length, rejectedRowCount: rejected.length,
      reviewRowCount: review.length, balanceMode: parsed.report.balanceMode,
    };
    // A file with no running balance (a bank sync, some exports) proves nothing about completeness. A file that has
    // one but failed it is not "without a balance": its mismatch is already the blocking reason, so say nothing here.
    const hasPrintedBalance = parsed.rows.some(row => row.balance !== null);
    const balanceNote = preview.validation.balanceChecked ? "היתרה בחשבון תחושב מהדף."
      : !hasPrintedBalance ? "בדף אין יתרה רצה — שלמות התנועות לא נבדקה, והוא לא מאמת את יתרת החשבון."
      : balanceMismatches.length ? null
      : "חלק מהשורות לא אומתו מול היתרה שהבנק הדפיס, ולכן הדף לא מאמת את יתרת החשבון.";
    if (balanceNote) preview.warnings.push(`${balanceNote} אם יימצאו תנועות דומות לאלו שכבר קיימות, נבקש החלטה רק לגביהן.`);
    if (parsed.report.balanceOrder === "reversed") preview.warnings.push("התנועות בקובץ מסודרות מהחדשה לישנה. סידרנו אותן לפי הזמן, והיתרות שהבנק הדפיס מאשרות את הסדר.");
  } else if (kind === "credit") {
    const rows = parseCreditFile(buffer);
    preview.rows = rows.map(r=>({ date:r.transactionDate.toISOString().slice(0,10), name:r.businessName, amount:r.amount, chargeDate:r.chargeDate?.toISOString().slice(0,10)??null, installment:r.installmentNumber, ...(r.cardLastFour?{card:r.cardLastFour}:{}) }));
    const groups = cardGroups(rows);
    if (groups.length > 1) {
      // One file, several cards: each card is matched to hers by its last four when exactly one of hers has them,
      // or by her answer; a card with neither waits for her. Nothing is created for her.
      const owned = await prisma.creditCard.findMany({where:{userId},select:{id:true,lastFour:true}});
      preview.cards = groups.map(g => {
        const chosen = answers.cardMap?.[g.lastFour];
        const byDigits = owned.filter(c => c.lastFour === g.lastFour);
        return { ...g, cardId: chosen !== undefined && owned.some(c => c.id === chosen) ? chosen : byDigits.length === 1 ? byDigits[0]!.id : null };
      });
      const open = preview.cards.filter(c => c.cardId === null);
      if (open.length) preview.questions.push(`בפירוט יש ${groups.length} כרטיסים. יש לשייך כל אחד לכרטיס שלך, או להוסיף אותו: ${open.map(c => c.label).join(", ")}`);
    } else if (!answers.cardId || !await prisma.creditCard.findFirst({where:{id:answers.cardId,userId}})) preview.questions.push("יש לבחור את כרטיס האשראי שאליו שייך הפירוט, או להוסיף אותו");
    const loans = findCardLoans(rows);
    if (loans.proceeds.length) {
      preview.cardLoan = { amount: loans.amount, repayments: loans.repayments.length };
      if (!answers.cardLoans) preview.questions.push(`בפירוט מופיעה הלוואה מחברת האשראי: זיכוי של ${loans.amount.toLocaleString("he-IL")} ₪ ו־${loans.repayments.length} תשלומי קרדיט שלה. יש לבחור אם לרשום אותה כמימון (לא כהוצאה) או כהוצאה רגילה.`);
    }
    if (rows.some(r=>!r.chargeDate)) preview.warnings.push("חלק מהעסקאות עדיין בקליטה אצל חברת הכרטיס ואין להן מועד חיוב. הן ייספרו בחודש הקנייה, אבל עוד לא בחיוב הבא.");
    const previous = await prisma.creditImport.findFirst({where:{userId,fileHash:hashFile(buffer)}});
    if (previous) { preview.previousImportId=previous.id; preview.warnings.push("הפירוט הזה כבר הועלה. לא יתווספו עסקאות כפולות; נפתח את הפירוט הקיים לבדיקה."); }
    preview.warnings.push("העסקאות בכרטיס ייכנסו להוצאות החודש רק אחרי שתאשרי את הפירוט. מאותו רגע, החיוב המרוכז של הכרטיס בדף הבנק לא נספר שוב כהוצאה.");
  } else if (kind === "loan_schedule") {
    const parsed = parseLoanSchedule(buffer);
    preview.rows = parsed.rows.map(r=>({date:r.paymentDate,name:`תשלום ${r.paymentNumber}`,amount:r.total,sourceRow:r.sourceRow}));
    const target = answers.newLoan ? null : answers.loanId ? await prisma.loan.findFirst({where:{id:answers.loanId,userId}})
      : parsed.loanNumber ? await prisma.loan.findFirst({where:{userId,loanNumber:parsed.loanNumber,trackNumber:parsed.trackNumber}}) : null;
    if (answers.loanId && !answers.newLoan && !target) preview.questions.push("ההלוואה שנבחרה אינה זמינה");
    if (!answers.loanId && !answers.newLoan && !parsed.loanNumber) preview.questions.push("בלוח לא מופיע מספר הלוואה — יש לבחור הלוואה קיימת, או \"הלוואה חדשה\" כדי ליצור אותה מהלוח");
    // Replacing a schedule on record is her decision, never a side effect of pointing the file at a loan.
    if (target && !answers.replaceSchedule && await prisma.loanScheduleEntry.count({where:{loanId:target.id}})) preview.questions.push(`להלוואה "${target.loanName}" כבר יש לוח תשלומים. כדי להחליף אותו בלוח הזה יש לאשר את ההחלפה.`);
    if (answers.newLoan) {
      const twin = await matchingScheduleLoan(userId, parsed);
      if (twin) preview.questions.push(`לוח זהה כבר משויך להלוואה "${twin.loanName}". אפשר לבחור אותה ולאשר החלפה, במקום ליצור הלוואה נוספת.`);
      else preview.warnings.push("באישור תיווצר הלוואה חדשה מהלוח. לפני האישור לא נוצר דבר.");
    }
    preview.warnings.push(`יתרת הקרן ${parsed.currentBalance.toLocaleString("he-IL")} ₪ היא היתרה לפי הלוח לפני התשלום של ${parsed.nextPaymentDate.split("-").reverse().join(".")}${parsed.exportedAt ? ` (הלוח הופק ב־${parsed.exportedAt.split("-").reverse().join(".")})` : ""}. היא לא מאומתת מול הבנק, ותשלום ייחשב כמשולם רק מול תנועת בנק מקושרת.`);
    if (!answers.newLoan && !answers.loanId && parsed.loanNumber && await ambiguousTrack(userId, parsed.loanNumber, parsed.trackNumber)) preview.questions.push(`להלוואה ${parsed.loanNumber} יש כמה מסלולים במערכת — לאיזה מהם שייך הלוח?`);
    if (parsed.originalAmountSource === "reconstructed") preview.warnings.push("סכום ההלוואה המקורי חושב מהלוח ואינו לקוח מהחוזה");
    preview.warnings.push("הלוח ייצור את ההלוואה או יעדכן את לוח התשלומים שלה. הוא לא מוסיף תנועות לחשבון.");
  } else if (detected.kind === "credit") {
    // Card rows that enter as plain expenses are not card rows: the bank's card debit stays "not itemized" and counts again.
    preview.blockingIssues!.push("זה פירוט כרטיס אשראי — יש לייבא אותו כפירוט אשראי, כדי שהחיוב המרוכז בבנק לא ייספר פעמיים.");
    return { kind, preview };
  } else {
    const rows = parseExpensesFile(buffer);
    preview.rows = rows.map(r=>({date:r.date?.toISOString().slice(0,10) ?? null,name:r.name,amount:r.amount}));
    if (rows.some(r=>!r.date) && !answers.month) preview.questions.push("יש לבחור חודש לשורות בלי תאריך; הן יירשמו ב־1 לחודש");
    preview.warnings.push("הוצאות שכבר רשומות לא יתווספו שוב. כדאי לוודא שהרשימה לא כוללת קניות שכבר מופיעות בפירוט כרטיס האשראי.");
  }
  preview.count=preview.rows.length;
  preview.total=Math.round(preview.rows.reduce((sum,r)=>sum+r.amount,0)*100)/100;
  if (!preview.count) preview.blockingIssues!.push("לא מצאנו תנועות בקובץ — כדאי לבדוק שזה הקובץ הנכון");
  if (preview.count > 10000) throw ApiError.badRequest("בקובץ יותר מ־10,000 שורות. יש לפצל אותו לכמה קבצים.");
  return {kind,preview};
}
/** Stored card rows a staged row repeats where the statement now prints a charge date: missing (none stored) or a conflict. */
type ChargeDateFinding={id:number;chargeDate:string;userId:number;kind:"missing"|"conflict"};
async function chargeDateFindings(sessionId:string,resolvedOnly=false):Promise<ChargeDateFinding[]> {
  const rows=await prisma.importRow.findMany({where:{sessionId,resolution:resolvedOnly?"duplicate":{in:["review","duplicate"]}}});
  const pairs=rows.flatMap(r=>{
    const chargeDate=(r.normalized as unknown as PreviewRow).chargeDate;
    const ref=(resolvedOnly?r.matchRef:(r.candidates as unknown[]|null)?.[0]) as {kind?:string;id?:number}|null;
    return chargeDate&&ref?.kind==="credit"&&ref.id?[{id:ref.id,chargeDate}]:[];
  });
  if(!pairs.length) return [];
  const stored=new Map((await prisma.creditTransaction.findMany({where:{id:{in:pairs.map(p=>p.id)}},select:{id:true,userId:true,chargeDate:true}})).map(t=>[t.id,t]));
  return pairs.flatMap(p=>{const t=stored.get(p.id);if(!t)return [];const have=t.chargeDate?.toISOString().slice(0,10)??null;
    const found:ChargeDateFinding[]=have===null?[{...p,userId:t.userId,kind:"missing"}]:have!==p.chargeDate?[{...p,userId:t.userId,kind:"conflict"}]:[];return found;});
}
async function processSession(userId:number,id:string,answers:Answers) {
  const session=await owned(userId,id);
  await prisma.importSession.update({where:{id},data:{status:"processing",answers:json(answers),error:null}});
  try {
    const prepared=await prepare(userId,await bytes(session.storagePath),session.fileName,answers,session);
    const sourceVersion=await importRows.replace(userId,id,prepared.kind,withCards(answers,prepared.preview.cards),prepared.preview.rows,session.origin);
    if(prepared.kind==="credit") {
      const enrich=(await chargeDateFindings(id)).filter(f=>f.kind==="missing").length;
      if(enrich) { prepared.preview.chargeDateEnrichments=enrich; prepared.preview.warnings.push(`${enrich} עסקאות שכבר שמורות בלי מועד חיוב מופיעות כאן עם מועד חיוב. אפשר לאשר להשלים אותו; שום שדה אחר לא משתנה.`); }
    }
    return prisma.importSession.update({where:{id},data:{kind:prepared.kind,preview:json({...prepared.preview,sourceVersion,rows:prepared.preview.rows.slice(0,50)}),status:prepared.preview.blockingIssues?.length?"failed":prepared.preview.questions.length?"needs_input":"ready_for_review",version:{increment:1}}});
  } catch(error) {
    return prisma.importSession.update({where:{id},data:{status:"failed",error:(error instanceof Error?error.message:"עיבוד הקובץ נכשל").slice(0,500),version:{increment:1}}});
  }
}

export const importSessions = {
  async list(userId:number) {
    const sessions=await prisma.importSession.findMany({where:{userId},orderBy:{createdAt:"desc"},take:50,select:{id:true,fileName:true,kind:true,status:true,updatedAt:true,error:true,preview:true,answers:true}});
    // A failed session names its own reason: the processing error, else the first check that stopped it.
    // accountId, rowCount and the date range let an account show the statement still waiting for her approval.
    // The stored preview keeps only its first 50 rows, so the range comes from every staged row.
    const ids=sessions.map(s=>s.id);
    const ranges=ids.length?await prisma.$queryRaw<Array<{sessionId:string;dateFrom:string|null;dateTo:string|null}>>`
      SELECT session_id AS sessionId, MIN(JSON_UNQUOTE(JSON_EXTRACT(original,'$.date'))) AS dateFrom, MAX(JSON_UNQUOTE(JSON_EXTRACT(original,'$.date'))) AS dateTo
      FROM import_rows WHERE session_id IN (${Prisma.join(ids)}) AND JSON_EXTRACT(original,'$.date') IS NOT NULL AND JSON_TYPE(JSON_EXTRACT(original,'$.date'))='STRING' GROUP BY session_id`:[];
    const rangeOf=new Map(ranges.map(r=>[r.sessionId,r]));
    return sessions.map(({error,preview,answers,...session})=>{
      const p=preview as {blockingIssues?:string[];count?:number}|null;
      const accountId=(answers as {accountId?:unknown}|null)?.accountId;
      return {...session,failureReason:session.status==="failed"?error??p?.blockingIssues?.[0]??null:null,
        accountId:typeof accountId==="number"?accountId:null,rowCount:p?.count??null,dateFrom:rangeOf.get(session.id)?.dateFrom??null,dateTo:rangeOf.get(session.id)?.dateTo??null};
    });
  },
  get: owned,
  /** `origin` is the server's word, never the client's: only the bank sync passes "sync". */
  async create(userId:number,fileName:string,buffer:Buffer,input:unknown,origin:ImportOrigin="file") {
    const answers=answersSchema.parse(input);
    const fileHash=hashFile(buffer);
    const session=await withFinancialTransaction(userId,async()=>{
      const previous=await prisma.importSession.findFirst({where:{userId,fileHash,status:{notIn:["cancelled","rolled_back"]}},orderBy:{createdAt:"desc"}});
      if(previous) return previous;
      const storagePath=await documentStorage.save(userId,fileHash,fileName,buffer);
      if(!storagePath) throw ApiError.internal("לא הצלחנו לשמור את הקובץ. לא נוסף דבר; אפשר לנסות שוב.");
      return prisma.importSession.create({data:{userId,fileName,fileHash,storagePath,origin,answers:json(answers),status:"uploaded"}});
    });
    return session.status==="uploaded"?withFinancialTransaction(userId,async()=>{const current=await owned(userId,session.id);return current.status==="uploaded"?processSession(userId,session.id,answers):current;}):session;
  },
  async answer(userId:number,id:string,version:number,input:unknown) {
    return withFinancialTransaction(userId,async()=>{
      const current=await owned(userId,id);
      if(current.version!==version||!["uploaded","processing","failed","needs_input","ready_for_review"].includes(current.status)) throw ApiError.conflict("הייבוא השתנה או כבר הוסיף תנועות — יש לרענן");
      const given=answersSchema.parse(input);
      const merged:Answers={...current.answers as Answers,...given};
      // "New loan" and a chosen loan exclude each other; choosing another loan asks again before replacing its schedule.
      if(given.newLoan) delete merged.loanId;
      if(given.loanId){ delete merged.newLoan; if(given.loanId!==(current.answers as Answers)?.loanId&&given.replaceSchedule===undefined) delete merged.replaceSchedule; }
      const answers=answersSchema.parse(merged);
      return processSession(userId,id,answers);
    });
  },
  /** Detected commitments are opt-in: only the keys she marked are added; nothing is added by default. */
  async commit(userId:number,id:string,version:number,acceptCommitments:string[]=[]) {
    return withFinancialTransaction(userId,async()=>{
      const session=await owned(userId,id);
      if(["completed","review"].includes(session.status)) {
        const prior=session.result as {commitVersion?:number}|null;
        if(prior?.commitVersion!==undefined&&![prior.commitVersion,session.version].includes(version)) throw ApiError.conflict("הייבוא השתנה בינתיים — יש לרענן");
        return session;
      }
      if(session.version!==version || session.status!=="ready_for_review") throw ApiError.conflict("יש להשלים את הפרטים ולרענן לפני ההוספה");
      const buffer=await bytes(session.storagePath);
      const answers=answersSchema.parse(session.answers);
      const check=await prepare(userId,buffer,session.fileName,answers,session);
      const blockers=[...check.preview.questions,...(check.preview.blockingIssues??[])];
      if(blockers.length) throw ApiError.conflict(blockers.join(" · "));
      if(isSiteSnapshotKind(session.kind)) {
        // No rows and no document: it only fills in or labels what she already has, so its approval is the whole review.
        const applied=await commitSiteSnapshot(userId,session.kind,buffer,answers,session,acceptCommitments);
        return prisma.importSession.update({where:{id},data:{status:"review",preview:json({...check.preview,siteSnapshot:applied.preview}),result:json({commitVersion:version,details:applied.details}),version:{increment:1}}});
      }
      if(!await prisma.importRow.count({where:{sessionId:id}})) {
        const sourceVersion=await importRows.replace(userId,id,session.kind,withCards(answers,check.preview.cards),check.preview.rows,session.origin);
        await prisma.importSession.update({where:{id},data:{preview:json({...check.preview,sourceVersion,rows:check.preview.rows.slice(0,50)})}});
      }
      const staged=await importRows.validate(userId,id,session.kind,withCards(answers,check.preview.cards),session.origin);
      const included=staged.filter(r=>r.resolution==="include");
      await prisma.importSession.update({where:{id},data:{status:"committing"}});
      let result: unknown;
      let creditImportId: number | undefined;
      let statementImportId: number | undefined;
      let loanId:number|undefined;
      let expenseIds:number[]=[];
      if(session.kind==="bank") {
        const imported=await bankService.importStatement(userId,answers.accountId!,buffer,session.fileName,included.map(r=>r.rowNumber));
        const offered=((session.preview as ImportPreview|null)?.commitments??[]).map(c=>c.key);
        const commitments=await statementCommitmentsService.apply(userId,answers.accountId!,{accept:acceptCommitments},offered);
        result={...imported,commitments}; statementImportId=imported.statementImportId;
      } else if(session.kind==="credit") {
        const parsed=applyCardLoanAnswer(parseCreditFile(buffer),answers.cardLoans);
        const imported=await creditService.createImport(userId,session.fileName,buffer,{cardId:answers.cardId,...(check.preview.cards?{cardMap:Object.fromEntries(check.preview.cards.map(c=>[c.lastFour,c.cardId!]))}:{}),staged:included.map(row=>{
          const normalized=row.normalized as unknown as PreviewRow;
          return {...parsed[row.rowNumber-1],transactionDate:new Date(normalized.date!),businessName:normalized.name,amount:normalized.amount,chargeDate:normalized.chargeDate?new Date(normalized.chargeDate):null};
        })});
        creditImportId=imported.alreadyImported?imported.previousImport?.id:imported.id;
        result=imported;
      } else if(session.kind==="loan_schedule") {
        const imported=await loanScheduleService.importSchedule(userId,buffer,answers.newLoan?undefined:answers.loanId,true,{newLoan:answers.newLoan});
        loanId=imported.loanId;result=imported;
      } else {
        const month=answers.month ?? check.preview.rows.find(r=>r.date)?.date?.slice(0,7);
        if(!month) throw ApiError.badRequest("יש לבחור חודש");
        const [year,m]=month.split("-").map(Number);
        const parsed=parseExpensesFile(buffer);
        const imported=await importsService.importExpenses(userId,buffer,year,m,included.map(row=>{
          const normalized=row.normalized as unknown as PreviewRow;
          return {...parsed[row.rowNumber-1],date:new Date(normalized.date!),name:normalized.name,amount:normalized.amount};
        }));
        expenseIds=imported.expenseIds;
        result={...imported,expenseIds};
      }
      const dates=staged.flatMap(r=>{const value=r.normalized as unknown as PreviewRow;return value.date?[value.date]:[];}).sort();
      // Required provenance is in the session transaction. Document log remains compatible.
      const documentId=await documentsService.record(userId,{required:true,fileName:session.fileName,fileHash:session.fileHash,sizeBytes:buffer.length,buffer,
        kind:session.kind==="bank"?"bank_statement":session.kind==="credit"?"credit_report":session.kind==="loan_schedule"?"loan_schedule":"expense_sheet",linkedLoanId:loanId,
        linkedAccountId:answers.accountId,linkedCreditImportId:creditImportId,linkedStatementImportId:statementImportId,
        coverageFrom:dates.length?new Date(dates[0]):null,coverageTo:dates.length?new Date(dates[dates.length-1]):null,
        rowsParsed:check.preview.count,rowsImported:included.length,rowsSkipped:staged.length-included.length,note:"נוסף ועדיין בבדיקה"});
      const outputs: Array<{kind:SourceRef["kind"];id:number;name:string;amount:number;date:string}>=[];
      if(statementImportId) for(const row of await prisma.bankTransaction.findMany({where:{userId,statementImportId},orderBy:{id:"asc"}})) outputs.push({kind:"bank",id:row.id,name:row.description??"",amount:Number(row.amount)*(row.type==="deposit"?1:-1),date:row.transactionDate.toISOString().slice(0,10)});
      if(creditImportId) for(const row of await prisma.creditTransaction.findMany({where:{userId,creditImportId},orderBy:{id:"asc"}})) outputs.push({kind:"credit",id:row.id,name:row.businessName,amount:Number(row.amount),date:row.transactionDate.toISOString().slice(0,10)});
      if(loanId) for(const row of await prisma.loanScheduleEntry.findMany({where:{loanId},orderBy:{paymentNumber:"asc"}})) outputs.push({kind:"loan_schedule",id:row.id,name:`תשלום ${row.paymentNumber}`,amount:Number(row.total),date:row.paymentDate.toISOString().slice(0,10)});
      for(const [index,row] of included.entries()) {
        const normalized=row.normalized as unknown as PreviewRow;
        const outputIndex=outputs.findIndex(o=>o.name===normalized.name&&o.date===normalized.date&&o.amount===normalized.amount);
        const output=session.kind==="expense_sheet"?{kind:"expense",id:expenseIds[index]}:outputIndex>=0?outputs.splice(outputIndex,1)[0]:null;
        if(!output) throw ApiError.internal("לא הצלחנו לקשר תנועה לשורה בקובץ. שום דבר לא נוסף.");
        await prisma.importRow.update({where:{id:row.id},data:{outputRef:json(output)}});
        // Reverse lineage: only for rows this commit actually created, never for
        // a matched duplicate — that target keeps pointing at its real origin.
        if(output.kind==="expense") await prisma.expense.update({where:{id:output.id},data:{importRowId:row.id}});
        else if(output.kind==="bank") await prisma.bankTransaction.update({where:{id:output.id},data:{importRowId:row.id}});
        else if(output.kind==="credit") await prisma.creditTransaction.update({where:{id:output.id},data:{importRowId:row.id}});
      }
      for(const row of staged.filter(r=>r.resolution==="duplicate")) await prisma.importRow.update({where:{id:row.id},data:{outputRef:json(row.matchRef)}});
      // A repeated card row that now has its charge date: filled only with her consent, only where none is stored.
      // A different stored charge date is never overwritten — it is reported for her to check.
      let chargeDates: {filled:number[];proposed:number[];conflicts:number[]}|undefined;
      if(session.kind==="credit") {
        const findings=(await chargeDateFindings(id,true)).filter(f=>f.userId===userId);
        const missing=findings.filter(f=>f.kind==="missing");
        const filled:number[]=[];
        if(answers.enrichChargeDates) for(const f of missing) {
          const {count}=await prisma.creditTransaction.updateMany({where:{id:f.id,userId,chargeDate:null},data:{chargeDate:new Date(f.chargeDate)}});
          if(count===1) filled.push(f.id);
        }
        chargeDates={filled,proposed:missing.map(f=>f.id).filter(x=>!filled.includes(x)),conflicts:findings.filter(f=>f.kind==="conflict").map(f=>f.id)};
        // A filled charge date adds a row to a card cycle: a match on that cycle no longer holds (C2).
        if(filled.length) await withSettlementGuard(userId,"charge_dates_filled",async()=>undefined);
      }
      return prisma.importSession.update({where:{id},data:{status:"review",result:json({commitVersion:version,details:result,chargeDates,documentId,loanId,creditImportId,statementImportId,accountId:answers.accountId}),version:{increment:1}}});
    });
  },
  async finish(userId:number,id:string) {
    return withFinancialTransaction(userId,async()=>{
      const session=await owned(userId,id);
      if(!["completed","review"].includes(session.status)) throw ApiError.conflict("יש להוסיף ולבדוק את התנועות לפני הסיום");
      const result=session.result as {creditImportId?:number;statementImportId?:number;loanId?:number;documentId?:number};
      if(result.documentId&&!await prisma.document.findFirst({where:{id:result.documentId,userId,status:"imported"}})) throw ApiError.conflict("מסמך המקור בוטל או נמחק");
      if(result.statementImportId&&!await prisma.bankStatementImport.findFirst({where:{id:result.statementImportId,userId}})) throw ApiError.conflict("דוח הבנק בוטל או נמחק");
      if(result.loanId&&!await prisma.loan.findFirst({where:{id:result.loanId,userId}})) throw ApiError.conflict("ההלוואה שנוצרה מהלוח כבר לא קיימת");
      if(result.creditImportId) {
        const credit=await prisma.creditImport.findFirst({where:{id:result.creditImportId,userId}});
        if(!credit || credit.status!=="confirmed") throw ApiError.conflict("יש לאשר את פירוט הכרטיס לפני הסיום");
      }
      if(result.statementImportId && await prisma.bankTransaction.count({where:{userId,statementImportId:result.statementImportId,resolution:null}})) throw ApiError.conflict("נותרו תנועות בנק ללא משמעות כספית. יש להשלים התאמה.");
      if(session.status==="completed") return session;
      return prisma.importSession.update({where:{id},data:{status:"completed",version:{increment:1}}});
    });
  },
  async cancel(userId:number,id:string) {
    await owned(userId,id); // another household's import is "not found", never a conflict that admits it exists
    const changed=await prisma.importSession.updateMany({where:{id,userId,status:{in:["uploaded","processing","failed","needs_input","ready_for_review"]}},data:{status:"cancelled",version:{increment:1}}});
    if(!changed.count) throw ApiError.conflict("אי אפשר לבטל כאן ייבוא שכבר הוסיף תנועות. אפשר לבטל אותו ממסך המסמכים.");
    return owned(userId,id);
  },
};
