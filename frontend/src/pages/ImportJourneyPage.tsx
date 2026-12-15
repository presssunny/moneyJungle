import { Icon } from "../components/common/Icon";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Card } from "../components/common/Card";
import { Button } from "../components/common/Button";
import { DropZone } from "../components/common/DropZone";
import { Input } from "../components/common/Input";
import { Select } from "../components/common/Select";
import { CARD_ISSUER_OPTIONS } from "../types/models";
import { ImportRowsReview } from "../components/common/ImportRowsReview";
import { AddedCommitments, DetectedCommitments, LoanScheduleNext } from "../components/common/DetectedCommitments";
import { SiteSnapshotReview } from "../components/common/SiteSnapshotReview";
import type { SiteSnapshotPreview } from "../types/models";
import { AsyncSection } from "../components/common/AsyncSection";
import { Loading } from "../components/common/Loading";
import { useAsync } from "../hooks/useAsync";
import { api, apiErrorMessage } from "../services/api";
import { getFinancialStatus, uploadSession, getImportSession, answerSession, actOnSession, type ImportSession } from "../services/journey.service";
import { getCreditImport } from "../services/finance.service";
import { formatAmountText, formatCurrency, formatDate, formatMonthKey } from "../utils/format";

const UPLOAD_TYPES = [
  { icon: "🏦", label: "דף חשבון עו״ש", hint: "ייצוא תנועות מאתר הבנק", formats: "Excel או PDF" },
  { icon: "💳", label: "פירוט עסקאות בכרטיס אשראי", hint: "מאתר חברת הכרטיס — כאל, מקס, ישראכרט", formats: "Excel" },
  { icon: "📉", label: "לוח סילוקין של הלוואה", hint: "מעמוד ההלוואה באתר הבנק", formats: "Excel" },
  { icon: "🧾", label: "רשימת הוצאות", hint: "גיליון שניהלת בעצמך", formats: "Excel או CSV" },
];

const KIND_OPTIONS = [
  { value: "bank", label: "דף חשבון עו״ש" },
  { value: "credit", label: "פירוט עסקאות בכרטיס אשראי" },
  { value: "loan_schedule", label: "לוח סילוקין של הלוואה" },
  { value: "expense_sheet", label: "רשימת הוצאות" },
];

// Kinds the import screen completes right after the commit; a credit import waits for the card screen.
const ROWS_COMPLETE = ["bank", "expense_sheet", "loan_schedule"];
/** What the bank's pages showed after her sign-in (§7 A2): no rows, her approval is the whole review. */
const SNAPSHOT_KINDS = ["loan_details", "standing_orders"];

/** The file was read, but a check stopped it (blockingIssues): reading was not the problem, so do not say it was. */
const FAILED_CHECK_TEXT = "הקובץ נקרא, אבל הייבוא נעצר בבדיקה ולא נוסף דבר. הסיבה מפורטת למטה.";
const STATUS_TEXT: Record<string, string> = {
  failed: "לא הצלחנו לקרוא את הקובץ. אפשר לתקן את הפרטים ולנסות שוב.",
  uploaded: "הקובץ התקבל.",
  processing: "הקובץ בעיבוד. אם זה נעצר, אפשר לנסות שוב.",
  needs_input: "נשאר להשלים את הפרטים הבאים כדי להוסיף את הדוח.",
  ready_for_review: "הדוח נקרא. אפשר להוסיף את התנועות באישור אחד.",
  review: "התנועות נוספו. נשאר להשלים את הייבוא.",
  completed: "הייבוא הושלם.",
  cancelled: "הייבוא בוטל. לא נוסף דבר.",
  rolled_back: "הייבוא בוטל, והתנועות שנוספו ממנו הוסרו.",
};

const siteSnapshotTitle = (snapshot: SiteSnapshotPreview) => snapshot.kind === "loan_details"
  ? `נקראו ${snapshot.loans.length} מסלולי הלוואה מאתר הבנק`
  : `נקראו ${snapshot.orders.length} הוראות קבע והרשאות מאתר הבנק`;

// The server's own counts of what the approval wrote.
function snapshotOutcome(session: ImportSession): string {
  const d = session.result?.details;
  if (session.kind === "loan_details") return d?.updated ? `עודכנו פרטים ב־${d.updated} הלוואות.` : "לא עודכנה אף הלוואה — הנתונים הוצגו להשוואה בלבד.";
  const parts = [d?.labelled ? `${d.labelled} תשלומים קבועים סומנו 'אומת באתר הבנק'` : "", d?.added ? `נוספו ${d.added} תשלומים קבועים` : ""].filter(Boolean);
  return parts.length ? `${parts.join(' · ')}.` : "לא סומן ולא נוסף תשלום קבוע.";
}

type Status = Awaited<ReturnType<typeof getFinancialStatus>>;

type CreditApproval = { state: "loading" } | { state: "pending" | "confirmed"; count: number } | { state: "error"; message: string };
const RETURN_GAP_MS = 1000;

/**
 * The card statement's approval as the server holds it: finishing waits for "confirmed" (importSession.finish).
 * Read again when she comes back to the tab; focus and visibilitychange arrive together, so one read serves both.
 */
function useCreditApproval(creditImportId: number | undefined) {
  const [approval, setApproval] = useState<CreditApproval>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!creditImportId) return;
    // Per run: a retry or leaving the screen ends this run, and its late reply is dropped.
    let active = true;let inFlight = false;let lastRead = 0;
    const read = async () => {
      if (inFlight) return;
      inFlight = true;lastRead = Date.now();
      try {
        const detail = await getCreditImport(creditImportId);
        if (active) setApproval({ state: detail.status === "confirmed" ? "confirmed" : "pending", count: detail.totalTransactions });
      } catch (e) {
        if (active) setApproval({ state: "error", message: apiErrorMessage(e, "לא הצלחנו לבדוק אם פירוט הכרטיס אושר.") });
      } finally {
        inFlight = false;
      }
    };
    void read();
    const onReturn = () => { if (document.visibilityState === "visible" && Date.now() - lastRead >= RETURN_GAP_MS) void read(); };
    window.addEventListener("focus", onReturn);document.addEventListener("visibilitychange", onReturn);
    return () => {
      active = false;
      window.removeEventListener("focus", onReturn);document.removeEventListener("visibilitychange", onReturn);
    };
  }, [creditImportId, attempt]);
  return { approval, retry: () => { setApproval({ state: "loading" });setAttempt((n) => n + 1); } };
}

const FINISH_HINT = "credit-finish-hint";
function CreditApprovalStep({ approval, onRetry }: { approval: CreditApproval; onRetry: () => void }) {
  if (approval.state === "loading") return <p role="status" id={FINISH_HINT}>בודקים אם פירוט הכרטיס אושר…</p>;
  if (approval.state === "error") return <div id={FINISH_HINT}><p role="alert">{approval.message} אי אפשר לסיים לפני שיודעים שהפירוט אושר.</p><Button variant="outline" size="sm" onClick={onRetry}>בדיקה חוזרת</Button></div>;
  if (approval.state === "pending") return <p role="status" id={FINISH_HINT}><strong>הצעד הבא: לאשר את פירוט הכרטיס.</strong> {approval.count} העסקאות נשמרו, אבל לא נספרות בהוצאות עד שמאשרים אותן במסך הכרטיס. אחרי האישור חוזרים לכאן לסיום.</p>;
  return <p role="status">פירוט הכרטיס אושר ✓ — אפשר לסיים את הייבוא.</p>;
}

/** What is already in the picture and what is still missing — so the household knows which file to fetch. */
function Inventory({ status }: { status: Status }) {
  const picture = status.picture;
  const sources = (picture?.sources ?? []).filter((s) => ["bank", "credit", "loan"].includes(s.kind));
  const missing = (picture?.areas ?? []).filter((a) => a.status === "missing");
  if (!sources.length && !missing.length) return <p className="text-muted">עוד לא הועלו דוחות. אפשר להתחיל מכל אחד מהסוגים.</p>;
  return (
    <div className="import-inventory">
      {sources.length > 0 && (
        <div>
          <h3 className="import-inventory-title">כבר במערכת</h3>
          <ul>{sources.map((s) => <li key={s.key}><Icon name="check" size={16} /><span><strong>{s.name}</strong> <span className="text-muted">· {s.summary}</span></span></li>)}</ul>
        </div>
      )}
      {missing.length > 0 && (
        <div>
          <h3 className="import-inventory-title">חסר כדי שהתמונה תהיה מלאה</h3>
          <ul>{missing.map((a) => <li key={a.key}><span aria-hidden>•</span><span><strong>{a.title}</strong> <span className="text-muted">· {a.actual} מתוך {a.expected} שציינת</span></span></li>)}</ul>
        </div>
      )}
    </div>
  );
}

// Each session gets a fresh screen, so nothing from the previous one has to be reset.
/** What a finished card statement holds, read from the server each time (also after a page refresh). */
function ImportedMonths({ id }: { id: number }) {
  const detail = useAsync(() => getCreditImport(id), [id], "לא הצלחנו לטעון את פירוט החודשים");
  const link = (monthKey: string) => `/accounts?tab=credit&importId=${id}&month=${monthKey}`;
  return <AsyncSection resource={detail} errorTitle="לא הצלחנו לטעון את פירוט החודשים" skeleton={<Loading/>}>{(d) => <section className="imported-months" aria-label="החודשים שבפירוט">
    {d.firstBillingDate && d.lastBillingDate && <p>הפירוט כולל רכישות מ־{formatDate(d.firstBillingDate)} עד {formatDate(d.lastBillingDate)}{d.status === "confirmed" ? "" : " — עוד לא אושר, ולכן לא נספר בהוצאות"}.</p>}
    {d.transactions.some((row) => row.chargeDate === null) && <p>ממתין לחיוב: {d.transactions.filter((row) => row.chargeDate === null).length} עסקאות ללא מועד חיוב.</p>}
    {d.monthlyBreakdown.length === 0 ? <p className="text-muted">אין בפירוט עסקאות שנספרות כהוצאה.</p> : <>
      <ul className="imported-months-list">{d.monthlyBreakdown.map((m) => <li key={m.monthKey}><Link to={link(m.monthKey)}>{formatMonthKey(m.monthKey)}</Link> · {m.count} {d.status === "confirmed" ? "עסקאות נספרו" : "עסקאות ממתינות לאישור"} · <span className="mono">{formatCurrency(m.total)}</span></li>)}</ul>
      <p className="text-muted">רק חודשים עם עסקאות שנספרות כהוצאה (לפי חודש הקנייה). מימון והלוואה מחברת האשראי אינם כלולים.</p>
      <Link className="btn btn-outline btn-sm" to={link(d.monthlyBreakdown[0].monthKey)}>מעבר ל{formatMonthKey(d.monthlyBreakdown[0].monthKey)}, החודש האחרון בפירוט</Link>
    </>}
  </section>}</AsyncSection>;
}

export default function ImportJourneyPage(){
 const [params]=useSearchParams();const id=params.get('session');
 return <ImportJourney key={id??'new'}/>;
}

function ImportJourney(){
 const [params,setParams]=useSearchParams();const id=params.get('session');
 const [session,setSession]=useState<ImportSession|null>(null);const [busy,setBusy]=useState(Boolean(id));const [error,setError]=useState('');const [pendingCount,setPendingCount]=useState<number|null>(null);const [editedCount,setEditedCount]=useState(0);
 const onRowsSummary=useCallback((pending:number,edited:number)=>{setPendingCount(pending);setEditedCount(edited);},[]);
 const [answers,setAnswers]=useState<Record<string,string|number|boolean|Record<string,number>>>({});const [newName,setNewName]=useState('');const [lastFour,setLastFour]=useState('');const [cardIssuer,setCardIssuer]=useState('');const [acceptedCommitments,setAcceptedCommitments]=useState<Set<string>>(new Set());
 const toggleCommitment=(key:string)=>setAcceptedCommitments(old=>{const next=new Set(old);if(next.has(key))next.delete(key);else next.add(key);return next;});
 const sources=useAsync(getFinancialStatus,[]);const loans=useAsync(async()=> (await api.get('/loans')).data.loans as Array<{id:number;loanName:string}>,[]);
 useEffect(()=>{setAcceptedCommitments(new Set());},[id]);
 const credit=useCreditApproval(session?.kind==='credit'&&session.status==='review'?session.result?.creditImportId:undefined);
 const awaitingApproval=session?.kind==='credit'&&credit.approval.state!=='confirmed';
 useEffect(()=>{let alive=true;if(id){getImportSession(id).then(s=>{if(alive){setSession(s);setAnswers(s.answers??{});}}).catch(e=>{if(alive)setError(apiErrorMessage(e));}).finally(()=>{if(alive)setBusy(false);});}return()=>{alive=false;};},[id]);
 async function run(action:()=>Promise<ImportSession>){setBusy(true);setError('');try{const next=await action();setSession(next);setAnswers(next.answers??{});setPendingCount(null);if(id!==next.id)setParams({session:next.id});}catch(e){setError(apiErrorMessage(e));}finally{setBusy(false);}}
 // A Select or text input shows only a scalar answer; flags and card maps are never a field value.
 const field=(key:string):string|number=>{const v=answers[key];return typeof v==='string'||typeof v==='number'?v:'';};
 function inputNumber(key:string,value:string){setAnswers(old=>({...old,[key]:value?Number(value):''}));}
 const cleanAnswers=()=>Object.fromEntries(Object.entries(answers).filter(([,v])=>v!==''));
 async function commit(){
  if(!session)return;
  await run(async()=>{
   const committed=await actOnSession(session,'commit',{acceptCommitments:[...acceptedCommitments]});
   setSession(committed);
   if([...ROWS_COMPLETE,...SNAPSHOT_KINDS].includes(committed.kind)&&committed.status==='review'){
    try{return await actOnSession(committed,'complete');}
    catch(e){setError(`התנועות נוספו ונשמרו, אך הסיום לא הושלם. ${apiErrorMessage(e)}`);}
   }
   return committed;
  });
 }
 async function createSource(){setBusy(true);setError('');try{
   if((answers.kind??session?.kind)==='bank'){const {data}=await api.post('/bank/accounts',{bankName:newName,accountName:newName});setAnswers(old=>({...old,accountId:data.id}));}
   else{const {data}=await api.post('/credit/cards',{name:newName,issuer:cardIssuer,lastFour});
     // A statement of several cards: the new card takes the place of the printed card with the same last four.
     setAnswers(old=>session?.preview?.cards?.some(c=>c.lastFour===lastFour)?{...old,cardMap:{...cardMap,[lastFour]:data.id}}:{...old,cardId:data.id});}
   setNewName('');sources.reload();
 }catch(e){setError(apiErrorMessage(e));}finally{setBusy(false);}}
 const kind=String(answers.kind??session?.kind??'');
 const cardMap=(answers.cardMap??{}) as Record<string,number>;
 const editable=session&&['uploaded','processing','failed','needs_input','ready_for_review'].includes(session.status);
 const answersChanged=Boolean(session)&&JSON.stringify(cleanAnswers())!==JSON.stringify(session?.answers??{});
 const destination=session?.result?.creditImportId?`/accounts?tab=credit&importId=${session.result.creditImportId}`:session?.kind==='bank'?'/accounts?tab=reconcile':['loan_schedule','loan_details'].includes(session?.kind??'')?'/accounts?tab=loans':session?.kind==='standing_orders'?'/commitments?tab=recurring':'/transactions?tab=expenses';
 const isSnapshot=SNAPSHOT_KINDS.includes(session?.kind??'');const snapshot=session?.preview?.siteSnapshot;
 const sourceName=kind==='bank'?sources.data?.balances.find(a=>a.id===Number(answers.accountId))?.name:kind==='credit'?sources.data?.cards.find(c=>c.id===Number(answers.cardId))?.name:undefined;
 const needsDetails=session&&(!session.preview||session.preview.questions.length>0||kind==='unknown');
 return <div className="journey-page import-journey-page">
  <ol className="flow-progress" aria-label="שלבי העלאת דוח">{['העלאה','סיכום ואישור','סיום'].map((label,index)=>{const current=session?.status==='completed'?2:id&&!['cancelled','rolled_back'].includes(session?.status??'')?1:0;return <li key={label} aria-current={index===current?'step':undefined} data-state={index<current?'done':index===current?'current':'upcoming'}><span className="flow-step-number" aria-hidden="true">{index<current?<Icon name="check" size={18}/>:index+1}</span><span>{label}</span></li>;})}</ol>
  {error&&<p role="alert" className="error-message">{error}</p>}
  {!id&&<Card title="איזה דוח מעלים?">
   <p className="text-muted">מורידים את הקובץ מאתר הבנק או חברת הכרטיס ומעלים אותו כאן. הסוג מזוהה אוטומטית, והמערכת בודקת את התנועות לפני האישור שלך.</p>
   <DropZone onFile={file=>run(()=>uploadSession(file,Object.fromEntries(['accountId','cardId','loanId'].flatMap(k=>params.get(k)?[[k,Number(params.get(k))]]:[]))))} accept=".xlsx,.xls,.csv,.pdf" title="גררי לכאן את הקובץ או לחצי לבחירה" hint="Excel, CSV או PDF" busy={busy}/>
   <h3 className="import-inventory-title">מה אפשר להעלות</h3>
   <ul className="upload-kinds">
    {UPLOAD_TYPES.map(t=><li key={t.label} className="upload-kind"><Icon name={t.icon} size={20}/><div><strong>{t.label}</strong><span className="text-muted">{t.hint}</span><span className="upload-kind-format">{t.formats}</span></div></li>)}
   </ul>
   <AsyncSection resource={sources} errorTitle="לא הצלחנו לבדוק מה כבר קיים" skeleton={<Loading/>}>{data=><Inventory status={data}/>}</AsyncSection>
   <Link to="/data">דוחות שהועלו בעבר</Link></Card>}
  {busy&&!session&&<Loading/>}
  {session&&<>
   <Card title={session.fileName}><p role="status">{isSnapshot&&session.status==='ready_for_review'?'הפרטים נקראו מאתר הבנק. שום דבר לא נשמר עד שתאשרי.':session.status==='failed'&&!session.error&&(session.preview?.blockingIssues??[]).length?FAILED_CHECK_TEXT:STATUS_TEXT[session.status]??session.status}</p>{sourceName&&<p>חשבון: <strong>{sourceName}</strong></p>}</Card>
   {session.error&&<p role="alert">{session.error}</p>}
   {editable&&!isSnapshot&&<Card><details open={Boolean(needsDetails)}><summary>פרטי הקובץ ושיוך החשבון</summary>
    <Select label="סוג הדוח" value={kind==='unknown'?'':kind} placeholder="בחירת סוג" options={KIND_OPTIONS} onChange={e=>setAnswers(old=>({...old,kind:e.target.value}))}/>
    <AsyncSection resource={sources} errorTitle="לא ניתן לטעון חשבונות וכרטיסים" skeleton={<Loading/>}>{data=><>
     {kind==='bank'&&<Select label="חשבון בנק" value={field('accountId')} placeholder="בחירת חשבון" options={data.balances.map(a=>({value:a.id,label:a.name}))} onChange={e=>inputNumber('accountId',e.target.value)}/>}
     {kind==='credit'&&(session.preview?.cards?.length??0)<2&&<Select label="כרטיס אשראי" value={field('cardId')} placeholder="בחירת כרטיס" options={data.cards.map(c=>({value:c.id,label:c.name}))} onChange={e=>inputNumber('cardId',e.target.value)}/>}
     {kind==='credit'&&(session.preview?.cards?.length??0)>1&&<fieldset className="card-map"><legend>בפירוט יש {session.preview!.cards!.length} כרטיסים. כל עסקה תירשם לכרטיס שמופיע לידה בפירוט.</legend>{session.preview!.cards!.map(c=><Select key={c.lastFour} label={`${c.label} · ${c.count} עסקאות · ${formatAmountText(c.total)}`} value={String(cardMap[c.lastFour]??c.cardId??'')} placeholder="בחירת הכרטיס שלך" options={data.cards.map(o=>({value:o.id,label:o.name}))} onChange={e=>setAnswers(old=>({...old,cardMap:{...cardMap,[c.lastFour]:Number(e.target.value)}}))}/>)}</fieldset>}
     {kind==='credit'&&(session.preview?.chargeDateEnrichments??0)>0&&<label className="filter-toggle"><input type="checkbox" checked={answers.enrichChargeDates===true} onChange={e=>setAnswers(old=>({...old,enrichChargeDates:e.target.checked}))}/>להשלים מועד חיוב ל־{session.preview!.chargeDateEnrichments} עסקאות שכבר שמורות בלי מועד חיוב (רק לשורות שיסומנו ככפולות)</label>}
     {['bank','credit'].includes(kind)&&<details><summary>{kind==='bank'?'החשבון לא ברשימה? הוספת חשבון':'הכרטיס לא ברשימה? הוספת כרטיס'}</summary><Input label={kind==='bank'?'שם החשבון (למשל: עו״ש משפחתי)':'שם הכרטיס (למשל: ויזה כאל)'} value={newName} onChange={e=>setNewName(e.target.value)}/>{kind==='credit'&&<><Input label="4 הספרות האחרונות של הכרטיס" inputMode="numeric" maxLength={4} value={lastFour} onChange={e=>setLastFour(e.target.value)}/><Select label="חברת האשראי" placeholder="בחירת חברה" value={cardIssuer} onChange={e=>setCardIssuer(e.target.value)} options={[...CARD_ISSUER_OPTIONS.map(name=>({value:name,label:name==='אחר'?'אחרת — החיוב בבנק לא יותאם לכרטיס':name}))]}/></>}<Button disabled={busy||!newName||(kind==='credit'&&(!/^\d{4}$/.test(lastFour)||!cardIssuer))} onClick={createSource}>הוספה</Button></details>}
    </>}</AsyncSection>
    {kind==='credit'&&session.preview?.cardLoan&&<Select label={`הלוואה מחברת האשראי (זיכוי של ${formatAmountText(session.preview.cardLoan.amount)}) — איך לרשום אותה?`} value={field('cardLoans')} placeholder="בחירה" options={[{value:'financing',label:'מימון — הזיכוי והתשלומים לא ייספרו כהוצאה'},{value:'spending',label:'כמו בדוח — זיכוי ותשלומים רגילים'}]} onChange={e=>setAnswers(old=>({...old,cardLoans:e.target.value}))}/>}
    {kind==='loan_schedule'&&<Select label="לאיזו הלוואה שייך הלוח?" value={answers.newLoan?'new':String(answers.loanId??'')} placeholder="זיהוי אוטומטי לפי מספר ההלוואה" options={[{value:'new',label:'הלוואה חדשה — תיווצר מהלוח רק אחרי האישור'},...(loans.data??[]).map(l=>({value:l.id,label:l.loanName}))]} onChange={e=>setAnswers(old=>{const {newLoan:_n,loanId:_l,replaceSchedule:_r,...rest}=old;return e.target.value==='new'?{...rest,newLoan:true}:e.target.value?{...rest,loanId:Number(e.target.value)}:rest;})}/>}
    {kind==='loan_schedule'&&!!answers.loanId&&<label className="filter-toggle"><input type="checkbox" checked={answers.replaceSchedule===true} onChange={e=>setAnswers(old=>({...old,replaceSchedule:e.target.checked}))}/>להחליף את לוח התשלומים הקיים של ההלוואה שנבחרה בלוח הזה</label>}
    {kind==='expense_sheet'&&<Input label="לאיזה חודש לשייך שורות בלי תאריך?" type="month" value={field('month')} onChange={e=>setAnswers(old=>({...old,month:e.target.value}))}/>}
    {editedCount>0&&<p className="text-muted">שינוי הפרטים או בדיקה מחדש יבטלו את התיקונים והחלטות הכפילות ששמרת בדוח הזה.</p>}
    <Button disabled={busy||!kind||kind==='unknown'} onClick={()=>run(()=>answerSession(session,cleanAnswers()))}>המשך לבדיקת התנועות</Button>
   </details></Card>}
   {session.preview&&isSnapshot&&<Card title={snapshot?siteSnapshotTitle(snapshot):'פרטים מאתר הבנק'}>
    {(session.preview.blockingIssues??[]).map((issue,i)=><p key={i} role="alert">{issue}</p>)}
    {session.preview.warnings.map((w,i)=><p key={i} className="text-muted">{w}</p>)}
    {snapshot&&<SiteSnapshotReview snapshot={snapshot} accepted={acceptedCommitments} onToggle={toggleCommitment} disabled={busy||session.status!=='ready_for_review'} approved={['review','completed'].includes(session.status)}/>}
   </Card>}
   {session.preview&&!isSnapshot&&<Card title={`נקראו ${session.preview.count} תנועות`}>
    {session.preview.questions.map((q,i)=><p key={i} role="status">{q}</p>)}
    {(session.preview.blockingIssues??[]).map((issue,i)=><p key={i} role="alert">{issue}</p>)}
    {(session.preview.blockingIssues??[]).length>0&&(session.preview.details??[]).length>0&&<details><summary>פירוט השורות שלא אומתו ({session.preview.details!.length})</summary><ul>{session.preview.details!.map((d,i)=><li key={i}>{d}</li>)}</ul></details>}
    {session.preview.validation?.balanceChecked&&session.preview.validation.balanceMismatchCount===0&&session.preview.validation.rejectedRowCount===0&&<p role="status">{session.preview.validation.balanceMode==='daily'?'יתרות סוף היום תואמות לתנועות שנקראו.':'היתרות בדוח תואמות לתנועות שנקראו.'}</p>}
    {session.preview.warnings.length>0&&<details><summary>מידע נוסף על קריאת הדוח ({session.preview.warnings.length})</summary><ul>{session.preview.warnings.map((w,i)=><li key={i}>{w}</li>)}</ul></details>}
    <ImportRowsReview session={session} onSummary={onRowsSummary} onSaved={next=>{setSession(next);setPendingCount(null);}}/>
   </Card>}
   {editable&&!isSnapshot&&['failed','processing','needs_input','ready_for_review'].includes(session.status)&&<div>
    {editedCount>0&&!needsDetails&&<p className="text-muted">בדיקה מחדש תבטל תיקונים והחלטות כפילות ששמרת בדוח הזה.</p>}
    <Button variant="outline" disabled={busy} onClick={()=>run(()=>answerSession(session,cleanAnswers()))}>בדיקה מחדש של הקובץ</Button>
   </div>}
   {session.status==='ready_for_review'&&isSnapshot&&<Card title="אישור"><p>{session.kind==='loan_details'?'באישור יישמרו רק השדות שמופיעים תחת "מה יישמר באישור". לא נוספות תנועות או הוצאות.':'באישור יסומנו התשלומים הקבועים שתואמים, ויתווספו רק אלה שסימנת. לא נוספות תנועות או הוצאות.'}</p>
    <Button disabled={busy||!snapshot} onClick={commit}>{busy?'שומר…':'אישור ושמירה'}</Button>
   </Card>}
   {session.status==='ready_for_review'&&!isSnapshot&&<Card title="אישור והוספה"><p>אין צורך לעבור על כל שורה. אפשר לפתוח את הפירוט לפי הצורך.</p>
    {pendingCount!==null&&pendingCount>0&&<p role="status">נשאר להחליט על {pendingCount} תנועות שעשויות להיות כפולות.</p>}
    {answersChanged&&<p role="status">פרטי הקובץ השתנו. יש להפעיל בדיקה מחדש לפני ההוספה.</p>}
    <DetectedCommitments items={session.preview?.commitments??[]} accepted={acceptedCommitments} onToggle={toggleCommitment} disabled={busy}/>
    <Button disabled={busy||pendingCount!==0||answersChanged} onClick={commit}>{busy?'מוסיף…':'הוספת התנועות'}</Button>
   </Card>}
   {session.status==='review'&&<Card title={session.kind==='credit'?'אישור עסקאות האשראי':isSnapshot?'הפרטים נשמרו':'התנועות נוספו'}>{session.kind==='credit'?<CreditApprovalStep approval={credit.approval} onRetry={credit.retry}/>:<p>{isSnapshot?'האישור נשמר. נשאר רק להשלים את הסיום.':'התנועות נשמרו. אפשר להשלים את הסיום בלי להוסיף אותן שוב.'}</p>}<div className="row-actions">
    <Link className={awaitingApproval?'btn btn-primary btn-md':undefined} to={destination+`&returnTo=${encodeURIComponent('/imports?session='+session.id)}`}>{session.kind!=='credit'?'פתיחת התנועות שנוספו':awaitingApproval?'לאישור פירוט הכרטיס':'צפייה בעסקאות שנוספו'}</Link>
    <Button variant={awaitingApproval?'outline':'primary'} disabled={busy||awaitingApproval} aria-describedby={awaitingApproval?FINISH_HINT:undefined} onClick={()=>run(()=>actOnSession(session,'complete'))}>{session.kind==='credit'?'בדקתי — סיום':'השלמת הייבוא'}</Button>
   </div></Card>}
   {editable&&<Button variant="ghost" disabled={busy} onClick={()=>run(()=>actOnSession(session,'cancel'))}>ביטול הייבוא — שום דבר לא יתווסף</Button>}
   {session.status==='completed'&&isSnapshot&&<Card title="הפרטים מאתר הבנק נשמרו"><p role="status">{snapshotOutcome(session)}</p><div className="row-actions"><Link to={destination}>{session.kind==='loan_details'?'למסך ההלוואות':'לתשלומים הקבועים'}</Link><Link to="/accounts?tab=connections">לחיבורים לבנק</Link><Link to="/">לדף הבית</Link></div></Card>}
   {session.status==='completed'&&!isSnapshot&&<Card title="הדוח נוסף לתמונה"><AddedCommitments items={session.result?.details?.commitments??[]}/>{session.kind==='credit'&&session.result?.creditImportId&&<ImportedMonths id={session.result.creditImportId}/>}{session.kind==='bank'&&<LoanScheduleNext items={session.preview?.commitments??[]} busy={busy} error={error} onFile={file=>run(()=>uploadSession(file,{kind:'loan_schedule'}))}/>}<div className="row-actions"><Link to={destination}>צפייה בתנועות שנוספו</Link><Link to="/data">דוחות ואפשרות ביטול הייבוא</Link><Link to="/">לדף הבית</Link><Link to="/check-in">לבדיקה השבועית</Link><Link to="/onboarding">להמשך ההיכרות</Link><Button variant="outline" onClick={()=>setParams({})}>העלאת דוח נוסף</Button></div></Card>}
   {['cancelled','rolled_back'].includes(session.status)&&<Button onClick={()=>setParams({})}>העלאת דוח אחר</Button>}
  </>}
 </div>;
}
