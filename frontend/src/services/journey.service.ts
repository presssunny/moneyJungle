import { api } from "./api";
import type { ReviewItem, Commitment, Profile, FinancialStatus, ImportSession, ImportDecision, ImportDecisionPreview, CheckInView, JourneyAction, HomeStatus, CommitmentsMonth } from "../types/journey.types";
export type { ReviewItem, Commitment, Profile, FinancialStatus, ImportSession, CheckInView, JourneyAction, HomeStatus, DetectedCommitment } from "../types/journey.types";
export async function getFinancialStatus():Promise<FinancialStatus>{return (await api.get('/journey/status')).data;}
export async function getProfile():Promise<Profile>{return (await api.get('/journey/profile')).data;}
export async function saveProfile(input:unknown):Promise<Profile>{return (await api.patch('/journey/profile',input)).data;}
export async function confirmCoverage(dataVersion:string,sourceKeys:string[],quietSourceKeys:string[]=[]){return (await api.post('/journey/coverage',{dataVersion,sourceKeys,quietSourceKeys,confirmed:true})).data;}
export async function finishOnboarding(noActivity:boolean){return (await api.post('/journey/onboarding/complete',{reviewed:true,noActivity})).data;}
export async function getReview():Promise<ReviewItem[]>{return (await api.get('/journey/review')).data;}
export async function getCommitments():Promise<Commitment[]>{return (await api.get('/journey/commitments')).data;}
export async function getCommitmentsMonth(month:string):Promise<CommitmentsMonth>{return (await api.get('/journey/commitments/month',{params:{month}})).data;}
export async function decideCommitment(input:unknown){return (await api.post('/journey/commitments/decision',input)).data;}
export type ImportSessionSummary=Pick<ImportSession,'id'|'fileName'|'status'|'kind'>&{failureReason?:string|null;accountId?:number|null;rowCount?:number|null;dateFrom?:string|null;dateTo?:string|null};
export async function listImportSessions():Promise<ImportSessionSummary[]>{return (await api.get('/imports/sessions')).data;}
/** A statement read and waiting for her approval (or her final check): its data is not in the accounts yet. */
export const AWAITING_APPROVAL=['needs_input','ready_for_review','review'];
export const pendingBankImports=(sessions:ImportSessionSummary[]|null|undefined,accountId?:number)=>
 (sessions??[]).filter(s=>s.kind==='bank'&&AWAITING_APPROVAL.includes(s.status)&&(accountId===undefined||s.accountId===accountId));
export async function getImportSession(id:string):Promise<ImportSession>{return (await api.get(`/imports/sessions/${id}`)).data;}
export async function uploadSession(file:File,answers:unknown):Promise<ImportSession>{const form=new FormData();form.append('file',file);form.append('answers',JSON.stringify(answers));return (await api.post('/imports/sessions',form)).data;}
export async function answerSession(session:ImportSession,answers:unknown):Promise<ImportSession>{return (await api.patch(`/imports/sessions/${session.id}/answers`,{version:session.version,answers})).data;}
export async function actOnSession(session:ImportSession,action:'commit'|'complete'|'cancel',extra:{acceptCommitments?:string[]}={}):Promise<ImportSession>{return (await api.post(`/imports/sessions/${session.id}/${action}`,{version:session.version,...extra})).data;}
/** Bulk row decisions: a dry run returns the preview and its token; only that token, unchanged, applies the same rows. */
export async function previewImportDecisions(session:ImportSession,decisions:ImportDecision[]):Promise<ImportDecisionPreview>{return (await api.post(`/imports/sessions/${session.id}/rows/decisions`,{version:session.version,dryRun:true,decisions})).data;}
export async function applyImportDecisions(session:ImportSession,decisions:ImportDecision[],previewToken:string):Promise<ImportSession>{return (await api.post(`/imports/sessions/${session.id}/rows/decisions`,{version:session.version,dryRun:false,previewToken,decisions})).data;}
export async function getCheckIn():Promise<CheckInView>{return (await api.get('/journey/check-in')).data;}
export async function startCheckIn(){return (await api.post('/journey/check-in')).data;}
export async function advanceCheckIn(id:string,step:number){return (await api.patch(`/journey/check-in/${id}`,{step})).data;}
export async function completeCheckIn(id:string,token:string){return (await api.post(`/journey/check-in/${id}/complete`,{token})).data;}

export async function getHomeStatus():Promise<HomeStatus>{return (await api.get("/journey/home")).data;}
export async function getJourneyActions():Promise<JourneyAction[]>{return (await api.get("/journey/actions")).data;}

export async function saveSituation(input:import("../types/picture.types").Situation){return (await api.patch("/journey/situation",input)).data;}
export async function getFunding():Promise<import("../types/journey.types").FundingOverview>{return (await api.get("/journey/funding")).data;}
export async function saveFunding(input:import("../types/journey.types").FundingInput):Promise<import("../types/journey.types").FundingOverview>{return (await api.put("/journey/funding",input)).data;}
