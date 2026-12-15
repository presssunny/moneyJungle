import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { fingerprint, json } from "../journey/journey.utils";

/** `sourceRow`: the sheet row as the bank printed it — lineage kept in ImportRow.original even when rows were reordered. */
/** `card`: the last four printed in a multi-card statement's own "כרטיס" cell; a row is a duplicate only of a row on that card. */
export interface PreviewRow { date: string | null; name: string; amount: number; chargeDate?: string | null; installment?: number | null; sourceRow?: number; card?: string | null }
export type RowAnswers = { accountId?: number; cardId?: number; month?: string; cardMap?: Record<string, number> };
/** The card each printed card resolves to: her answer, else the preview's unique last-four match. */
export const withCards=(answers:RowAnswers,cards?:Array<{lastFour:string;cardId:number|null}>):RowAnswers=>
  cards?{...answers,cardMap:Object.fromEntries(cards.flatMap(c=>c.cardId?[[c.lastFour,c.cardId]]:[]))}:answers;
export type ImportOrigin = "file" | "sync";
export interface SourceRef { kind: "expense" | "credit" | "bank" | "loan_schedule"; id: number; fingerprint: string }
interface Candidate extends SourceRef { date: string; name: string; amount: number; installment?: number | null; cardId?: number | null; chargeDate?: string | null }
export const rowEditSchema = z.object({
  version: z.number().int().nonnegative(),
  normalized: z.object({date:z.iso.date().nullable(),name:z.string().trim().min(1).max(255),amount:z.number().finite().min(-9999999999).max(9999999999),chargeDate:z.iso.date().nullable().optional()}).optional(),
  resolution:z.enum(["include","duplicate","review"]),
  candidateId:z.number().int().positive().optional(), candidateKind:z.enum(["expense","credit","bank","loan_schedule"]).optional(),
}).strict();
const decisionSchema = z.object({
  rowNumber:z.number().int().positive(),
  resolution:z.enum(["include","duplicate","review"]),
  candidateId:z.number().int().positive().optional(), candidateKind:z.enum(["expense","credit","bank","loan_schedule"]).optional(),
}).strict();
/** Several rows decided at once: a dry run first, then the same rows confirmed with the token that preview returned. */
export const decisionsSchema = z.object({
  version:z.number().int().nonnegative(),
  dryRun:z.boolean(),
  previewToken:z.string().regex(/^[0-9a-f]{64}$/).optional(),
  decisions:z.array(decisionSchema).min(1).max(10000),
}).strict().refine(b=>b.dryRun||!!b.previewToken,{message:"אישור החלטות מחייב תצוגה מקדימה",path:["previewToken"]});
export interface RowView { filter?: "review" | "duplicate" | "include"; match?: "exact" | "near"; card?: string }

async function candidatesFor(userId:number,kind:string,answers:RowAnswers):Promise<Candidate[]> {
  if(kind==="bank") {
    const rows=await prisma.bankTransaction.findMany({where:{userId,bankAccountId:answers.accountId??-1},orderBy:{id:"asc"}});
    return rows.map(r=>({kind:"bank",id:r.id,fingerprint:fingerprint(r),date:r.transactionDate.toISOString().slice(0,10),name:r.description??"",amount:Number(r.amount)*(r.type==="deposit"?1:-1)}));
  }
  if(!["credit","expense_sheet"].includes(kind)) return [];
  const [expenses,credit]=await Promise.all([
    prisma.expense.findMany({where:{userId},orderBy:{id:"asc"}}),
    prisma.creditTransaction.findMany({where:{userId,...(kind==="credit"?{OR:[answers.cardMap?{cardId:{in:Object.values(answers.cardMap)}}:{cardId:answers.cardId??null},{cardId:null}]}:{})},orderBy:{id:"asc"}}),
  ]);
  return [
    ...expenses.map(r=>({kind:"expense" as const,id:r.id,fingerprint:fingerprint(r),date:r.expenseDate.toISOString().slice(0,10),name:r.businessName??"",amount:Number(r.amount)})),
    ...credit.map(r=>({kind:"credit" as const,id:r.id,fingerprint:fingerprint(r),date:r.transactionDate.toISOString().slice(0,10),name:r.businessName,amount:Number(r.amount),installment:r.installmentNumber,...(answers.cardMap?{cardId:r.cardId,chargeDate:r.chargeDate?.toISOString().slice(0,10)??null}:{})})),
  ];
}
// Two installments of one purchase share date, name and amount; only their number tells them apart.
const cents=(amount:number)=>Math.round(amount*100);
const sameInstalment=(r:PreviewRow,c:Candidate)=>!(r.installment!=null&&c.installment!=null&&r.installment!==c.installment);
const matches=(r:PreviewRow,c:Candidate)=>r.date===c.date&&r.name.trim()===c.name.trim()&&cents(r.amount)===cents(c.amount)&&sameInstalment(r,c);
const monthEnd=(day:string)=>{const [y,m]=day.split("-").map(Number);return new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);};
// The bank's website words a row differently from its files, so a synced row with a stored
// row's day and signed amount may be that row. Instalment n>1 bought on the 29th–31st comes
// back clamped to its month's end, earlier than the stored purchase day (banker 2026-10-17).
// Bank and card rows only: a manual expense is not a reworded copy of a card charge.
const near=(r:PreviewRow,c:Candidate)=>c.kind!=="expense"&&cents(r.amount)===cents(c.amount)&&sameInstalment(r,c)
  &&!!r.date&&(r.date===c.date||(r.installment!=null&&r.installment>1&&r.date.slice(8)>="28"&&c.date>r.date&&c.date<=monthEnd(r.date)));
/** Which stored rows a source row may be declared a duplicate of. File uploads keep exact matching only. */
// A card row may be a duplicate only of a stored row on its own card (or one not yet given a card): the same purchase
// on two cards is two purchases. A row whose printed card has no card of hers yet matches unassigned rows only.
const ownCard=(answers:RowAnswers,r:PreviewRow)=>r.card&&answers.cardMap?answers.cardMap[r.card]??null:answers.cardId??null;
const sameCard=(answers:RowAnswers)=>(r:PreviewRow,c:Candidate)=>c.kind!=="credit"||c.cardId==null||c.cardId===ownCard(answers,r);
const linkable=(origin:string,answers:RowAnswers={})=>(r:PreviewRow,c:Candidate)=>(matches(r,c)||(origin==="sync"&&near(r,c)))&&sameCard(answers)(r,c);
// A bank row equal in date, description and signed amount on the same account is the
// same bank transaction. Expense and credit rows only suggest a match, so they ask — and so does a near one.
const initialResolution=(kind:string,exact:boolean,close=false)=>exact?(kind==="bank"?"duplicate":"review"):close?"review":"include";

type StoredRow = { id:number; rowNumber:number; normalized:unknown; candidates:unknown; resolution:string; matchRef:unknown };
const refKey=(ref:unknown)=>{const r=ref as {kind?:string;id?:number}|null|undefined;return r?.kind&&r.id?`${r.kind}:${r.id}`:null;};
const firstCandidate=(row:Pick<StoredRow,"candidates">)=>Array.isArray(row.candidates)?(row.candidates as unknown as Candidate[])[0]:undefined;
// Exact = the rule that would settle a bank row by itself; near = a reworded synced row. Neither is ever decided for her.
const matchOf=(row:Pick<StoredRow,"candidates"|"normalized">)=>{const c=firstCandidate(row);return c?(matches(row.normalized as unknown as PreviewRow,c)?"exact" as const:"near" as const):null;};

/** The session she may still decide rows in, checked against the stored rows it was previewed with. */
async function decidable(userId:number,sessionId:string,version:number) {
  const session=await prisma.importSession.findFirst({where:{id:sessionId,userId}});
  if(!session) throw ApiError.notFound("הייבוא לא נמצא");
  if(session.version!==version||!["ready_for_review","needs_input"].includes(session.status)) throw ApiError.conflict("הייבוא השתנה או כבר הוסיף תנועות — יש לרענן");
  const rowAnswers=withCards(session.answers as RowAnswers,(session.preview as {cards?:Array<{lastFour:string;cardId:number|null}>}|null)?.cards);
  const allCandidates=await candidatesFor(userId,session.kind,rowAnswers);
  if((session.preview as {sourceVersion?:string}|null)?.sourceVersion!==fingerprint(allCandidates)) throw ApiError.conflict("התנועות הקיימות השתנו. יש להפעיל בדיקת פרטים מחדש לפני עריכת השורות");
  return {session,rowAnswers,allCandidates};
}
type Decision = { resolution:"include"|"duplicate"|"review"; candidateId?:number; candidateKind?:string };
/** One row's decision against the stored rows as they are now: "duplicate" names a row it still matches, "review" needs one to compare with. */
function resolveRow(origin:string,answers:RowAnswers,all:Candidate[],normalized:PreviewRow,decision:Decision,fallback?:Candidate) {
  const candidates=all.filter(c=>linkable(origin,answers)(normalized,c));
  const wanted=decision.candidateId!==undefined?{id:decision.candidateId,kind:decision.candidateKind}:fallback;
  const matched=decision.resolution==="duplicate"?candidates.find(c=>c.id===wanted?.id&&c.kind===wanted?.kind):undefined;
  if(decision.resolution==="duplicate"&&!matched) throw ApiError.conflict("התנועה המקושרת אינה תואמת עוד. יש לבדוק מחדש");
  if(decision.resolution==="review"&&!candidates.length) throw ApiError.conflict("לשורה הזו אין תנועה קיימת דומה, ולכן אין החלטה להחזיר");
  return {candidates,matched};
}
const money=(n:number)=>Math.round(n*100)/100;
type Planned = { row:StoredRow; normalized:PreviewRow; resolution:Decision["resolution"]; matched?:Candidate };
function decisionPreview(planned:Planned[],cards:Array<{lastFour:string;label?:string}>) {
  const label=new Map(cards.map(c=>[c.lastFour,c.label??c.lastFour]));
  const sum=(list:Planned[])=>({count:list.length,amount:money(list.reduce((s,p)=>s+p.normalized.amount,0))});
  const byCard=new Map<string,Planned[]>();
  for(const p of planned){const k=p.normalized.card??"";byCard.set(k,[...(byCard.get(k)??[]),p]);}
  return {
    ...sum(planned),
    byResolution:Object.fromEntries((["duplicate","include","review"] as const).map(r=>[r,sum(planned.filter(p=>p.resolution===r))])),
    byCard:[...byCard].map(([card,list])=>({card:card||null,label:card?label.get(card)??card:null,...sum(list)})),
    match:{exact:planned.filter(p=>matchOf(p.row)==="exact").length,near:planned.filter(p=>matchOf(p.row)==="near").length},
    unchanged:planned.filter(p=>p.row.resolution===p.resolution&&refKey(p.row.matchRef)===refKey(p.matched)).length,
    rows:planned.slice(0,10).map(p=>({rowNumber:p.row.rowNumber,date:p.normalized.date,name:p.normalized.name,amount:p.normalized.amount,resolution:p.resolution,existingId:p.matched?.id??null})),
  };
}
/** What the stored row a source row points at is, beside it: card, charge date, instalment and the import it came from. */
async function existingEvidence(userId:number,rows:StoredRow[]) {
  const refs=rows.flatMap(r=>{const c=(r.resolution==="duplicate"?r.matchRef:firstCandidate(r)) as Candidate|null|undefined;return c?[c]:[];});
  const creditIds=refs.filter(c=>c.kind==="credit").map(c=>c.id);
  const credit=creditIds.length?await prisma.creditTransaction.findMany({where:{userId,id:{in:creditIds}},select:{id:true,chargeDate:true,installmentNumber:true,paymentCount:true,
    card:{select:{name:true,lastFour:true}},creditImport:{select:{id:true,status:true,createdAt:true}}}}):[];
  const byId=new Map(credit.map(t=>[t.id,t]));
  return new Map(refs.map(c=>{const t=c.kind==="credit"?byId.get(c.id):undefined;return [refKey(c)??"",{kind:c.kind,id:c.id,date:c.date,name:c.name,amount:c.amount,
    installment:t?.installmentNumber??c.installment??null,paymentCount:t?.paymentCount??null,chargeDate:t?.chargeDate?.toISOString().slice(0,10)??c.chargeDate??null,
    card:t?.card?{name:t.card.name,lastFour:t.card.lastFour}:null,importId:t?.creditImport.id??null,importedAt:t?.creditImport.createdAt.toISOString()??null,importStatus:t?.creditImport.status??null}] as const;}));
}

export interface ResolutionCounts { included:number; duplicate:number; pending:number }
const tally=(rows:{resolution:string}[]):ResolutionCounts=>{
  const counts={included:0,duplicate:0,pending:0};
  for(const row of rows) {
    if(row.resolution==="include") counts.included++;
    else if(row.resolution==="duplicate") counts.duplicate++;
    else counts.pending++;
  }
  return counts;
};

export const importRows = {
  async replace(userId:number,sessionId:string,kind:string,answers:RowAnswers,rows:PreviewRow[],origin:string="file") {
    const candidates=await candidatesFor(userId,kind,answers);
    const consumed=new Set<string>();
    const claim=(normalized:PreviewRow,test:(r:PreviewRow,c:Candidate)=>boolean)=>{
      // One existing occurrence suggests one duplicate; repeated source rows remain distinct.
      const match=candidates.find(c=>!consumed.has(`${c.kind}:${c.id}`)&&test(normalized,c)&&sameCard(answers)(normalized,c));
      if(match) consumed.add(`${match.kind}:${match.id}`);
      return match;
    };
    const normalized=rows.map(original=>({...original,date:original.date??(answers.month?`${answers.month}-01`:null)}));
    // Every exact match claims its stored row before any near one may: otherwise a reworded row
    // earlier in the file could take the row that the exact copy, later on, really is.
    const exact=normalized.map(row=>claim(row,matches));
    const close=normalized.map((row,i)=>exact[i]||origin!=="sync"?undefined:claim(row,near));
    await prisma.importRow.deleteMany({where:{sessionId}});
    for(let i=0;i<rows.length;i++) {
      const selected=exact[i]??close[i];
      const resolution=initialResolution(kind,!!exact[i],!!close[i]);
      await prisma.importRow.create({data:{sessionId,rowNumber:i+1,original:json(rows[i]),normalized:json(normalized[i]),candidates:json(selected?[selected]:[]),resolution,matchRef:resolution==="duplicate"?json(selected):undefined}});
    }
    return fingerprint(candidates);
  },
  async list(userId:number,sessionId:string,page=1,view:RowView|"review"={}) {
    const { filter, match, card }:RowView=typeof view==="string"?{filter:view}:view;
    const session=await prisma.importSession.findFirst({where:{id:sessionId,userId}});
    if(!session) throw ApiError.notFound("הייבוא לא נמצא");
    const decisions=await prisma.importRow.findMany({where:{sessionId},orderBy:{rowNumber:"asc"}});
    const shown=decisions.filter(r=>(!filter||r.resolution===filter)&&(!match||matchOf(r)===match)&&(!card||(r.normalized as unknown as PreviewRow).card===card));
    const pageRows=shown.slice((page-1)*50,page*50);
    const evidence=await existingEvidence(userId,pageRows);
    const items=pageRows.map(r=>({...r,match:matchOf(r),existing:evidence.get(refKey(r.resolution==="duplicate"?r.matchRef:firstCandidate(r))??"")??null}));
    const pending=decisions.filter(r=>r.resolution==="review");
    const counts={...tally(decisions),matched:decisions.filter(r=>firstCandidate(r)).length,pendingExact:pending.filter(r=>matchOf(r)==="exact").length,pendingNear:pending.filter(r=>matchOf(r)==="near").length};
    let editedCount=0;
    const answers=session.answers as {month?:string};
    for(const row of decisions) {
      const original=row.original as unknown as PreviewRow;
      const initial={...original,date:original.date??(answers.month?`${answers.month}-01`:null)};
      const first=Array.isArray(row.candidates)?(row.candidates as unknown as Candidate[])[0]:undefined;
      const exact=!!first&&matches(initial,first);
      if(row.resolution!==initialResolution(session.kind,exact,!!first&&!exact)||!isDeepStrictEqual(initial,row.normalized)) editedCount++;
    }
    return {items,total:shown.length,rowNumbers:shown.map(r=>r.rowNumber),page,pageSize:50,pendingCount:counts.pending,counts,editedCount};
  },
  /** The import screen's own counts and status, for screens that only point at a session (the sync summary). */
  async summaries(userId:number,sessionIds:string[]) {
    if(!sessionIds.length) return new Map<string,{status:string;counts:ResolutionCounts}>();
    const [sessions,rows]=await Promise.all([
      prisma.importSession.findMany({where:{userId,id:{in:sessionIds}},select:{id:true,status:true}}),
      prisma.importRow.findMany({where:{sessionId:{in:sessionIds},session:{userId}},select:{sessionId:true,resolution:true}}),
    ]);
    return new Map(sessions.map(s=>[s.id,{status:s.status,counts:tally(rows.filter(r=>r.sessionId===s.id))}]));
  },
  async edit(userId:number,sessionId:string,rowNumber:number,input:unknown) {
    const body=rowEditSchema.parse(input);
    const {session,rowAnswers,allCandidates}=await decidable(userId,sessionId,body.version);
    const row=await prisma.importRow.findUnique({where:{sessionId_rowNumber:{sessionId,rowNumber}}});
    if(!row) throw ApiError.notFound("השורה לא נמצאה");
    const current=row.normalized as unknown as PreviewRow;
    const normalized=body.normalized??current;
    if(["bank","loan_schedule"].includes(session.kind)&&fingerprint(normalized)!==fingerprint(current)) throw ApiError.badRequest("סכומי דוח בנק ולוח סילוקין מאומתים מול המקור. לתיקון יש להעלות קובץ מתוקן; ניתן לבדוק כפילויות כאן");
    if(session.kind==="expense_sheet"&&normalized.amount<=0) throw ApiError.badRequest("סכום הוצאה חייב להיות חיובי");
    if(!normalized.date) throw ApiError.badRequest("יש להשלים תאריך או חודש לפני אישור השורה");
    const {candidates,matched}=resolveRow(session.origin,rowAnswers,allCandidates,normalized,body);
    if(matched) {
      const allocated=await prisma.importRow.findMany({where:{sessionId,resolution:"duplicate",id:{not:row.id}}});
      if(allocated.some(r=>{const ref=r.matchRef as unknown as SourceRef|null;return ref?.kind===matched.kind&&ref.id===matched.id;})) throw ApiError.conflict("התנועה הזו כבר משויכת לשורת מקור אחרת");
    }
    await prisma.importRow.update({where:{id:row.id},data:{normalized:json(normalized),candidates:json(candidates),resolution:body.resolution,matchRef:matched?json(matched):Prisma.DbNull}});
    await prisma.importSession.update({where:{id:sessionId},data:{version:{increment:1}}});
    return prisma.importSession.findUniqueOrThrow({where:{id:sessionId}});
  },
  /**
   * Decides the rows she selected, all or none. The dry run returns what would change and a token bound to this session
   * version, the stored rows and these exact decisions; only that token applies them, so a stale preview is refused.
   */
  async decide(userId:number,sessionId:string,input:unknown) {
    const body=decisionsSchema.parse(input);
    const numbers=body.decisions.map(d=>d.rowNumber);
    if(new Set(numbers).size!==numbers.length) throw ApiError.conflict("אותה שורה נבחרה יותר מפעם אחת. שום החלטה לא נשמרה");
    const {session,rowAnswers,allCandidates}=await decidable(userId,sessionId,body.version);
    const rows=await prisma.importRow.findMany({where:{sessionId,rowNumber:{in:numbers}}});
    if(rows.length!==numbers.length) throw ApiError.notFound("שורה שנבחרה לא נמצאה");
    const byNumber=new Map(rows.map(r=>[r.rowNumber,r]));
    const others=await prisma.importRow.findMany({where:{sessionId,resolution:"duplicate",rowNumber:{notIn:numbers}},select:{rowNumber:true,matchRef:true}});
    const taken=new Map(others.flatMap(o=>{const k=refKey(o.matchRef);return k?[[k,o.rowNumber] as const]:[];}));
    const problems:Array<{rowNumber:number;reason:string}>=[];
    const planned:Planned[]=[];
    for(const decision of [...body.decisions].sort((a,b)=>a.rowNumber-b.rowNumber)) {
      const row=byNumber.get(decision.rowNumber)!;
      const normalized=row.normalized as unknown as PreviewRow;
      try {
        if(decision.resolution!=="review"&&!normalized.date) throw ApiError.badRequest("יש להשלים תאריך או חודש לפני אישור השורה");
        const {matched}=resolveRow(session.origin,rowAnswers,allCandidates,normalized,decision,firstCandidate(row));
        const key=refKey(matched);
        if(key){const holder=taken.get(key);if(holder!==undefined) throw ApiError.conflict(`התנועה הקיימת כבר משויכת לשורה ${holder}`);taken.set(key,row.rowNumber);}
        planned.push({row,normalized,resolution:decision.resolution,matched});
      } catch(error) { if(!(error instanceof ApiError)) throw error; problems.push({rowNumber:row.rowNumber,reason:error.message}); }
    }
    if(problems.length) throw new ApiError(409,"חלק מההחלטות אינן תקפות עוד, ולכן שום החלטה לא נשמרה",{problems});
    const previewToken=fingerprint({sessionId,version:session.version,source:fingerprint(allCandidates),decisions:planned.map(p=>[p.row.rowNumber,p.resolution,refKey(p.matched)])});
    const cards=(session.preview as {cards?:Array<{lastFour:string;label?:string}>}|null)?.cards??[];
    if(body.dryRun) return {previewToken,version:session.version,preview:decisionPreview(planned,cards)};
    if(body.previewToken!==previewToken) throw ApiError.conflict("ההחלטות או התנועות השתנו מאז התצוגה המקדימה. שום החלטה לא נשמרה — יש לבדוק שוב");
    const bumped=await prisma.importSession.updateMany({where:{id:sessionId,userId,version:body.version},data:{version:{increment:1}}});
    if(bumped.count!==1) throw ApiError.conflict("הייבוא השתנה בינתיים — יש לרענן");
    for(const p of planned) {
      const candidates=allCandidates.filter(c=>linkable(session.origin,rowAnswers)(p.normalized,c));
      await prisma.importRow.update({where:{id:p.row.id},data:{candidates:json(candidates),resolution:p.resolution,matchRef:p.matched?json(p.matched):Prisma.DbNull}});
    }
    return prisma.importSession.findUniqueOrThrow({where:{id:sessionId}});
  },
  async validate(userId:number,sessionId:string,kind:string,answers:RowAnswers,origin:string="file") {
    const rows=await prisma.importRow.findMany({where:{sessionId},orderBy:{rowNumber:"asc"}});
    if(rows.some(r=>r.resolution==="review")) throw ApiError.conflict("יש להחליט על התנועות שנראות כפולות לפני ההוספה");
    const candidates=await candidatesFor(userId,kind,answers);
    const session=await prisma.importSession.findUniqueOrThrow({where:{id:sessionId}});
    if((session.preview as {sourceVersion?:string}|null)?.sourceVersion!==fingerprint(candidates)) throw ApiError.conflict("התנועות הקיימות השתנו מאז התצוגה המקדימה. יש להפעיל בדיקת פרטים מחדש");
    for(const row of rows) {
      if(row.resolution!=="duplicate") continue;
      const ref=row.matchRef as unknown as SourceRef;
      if(!candidates.some(c=>c.kind===ref.kind&&c.id===ref.id&&c.fingerprint===ref.fingerprint&&linkable(origin,answers)(row.normalized as unknown as PreviewRow,c))) throw ApiError.conflict("מקור ששימש להחלטת כפילות השתנה או נמחק. יש לבדוק שוב את השורה");
    }
    return rows;
  },
};
