import { prisma } from "../../config/database";
import { collectAttentionCandidates, mergeAttention } from "../dashboard/attention.service";
import type { financialStatus } from "./coverage.service";
import { nextDate } from "./journey.utils";
import { goalProgress, withLoan } from "../savings/savings.service";

export interface JourneyAction {
  id: string;
  topic: string;
  title: string;
  reason: string;
  to: string;
  priority: number;
  dueDate?: string;
}

export function rankActions(candidates: JourneyAction[]): JourneyAction[] {
  const topics = new Map<string, JourneyAction>();
  for (const candidate of candidates) {
    const current = topics.get(candidate.topic);
    if (!current || candidate.priority < current.priority) topics.set(candidate.topic, candidate);
  }
  return [...topics.values()].sort((a,b) => a.priority-b.priority || (a.dueDate??"9999").localeCompare(b.dueDate??"9999") || a.id.localeCompare(b.id));
}

type FinancialStatus = Awaited<ReturnType<typeof financialStatus>>;

export function upcomingCommitments(state: Pick<FinancialStatus, "today" | "events">) {
  const through = nextDate(state.today, 30);
  return state.events.filter(e => e.date >= state.today && e.date <= through && !["paid", "duplicate"].includes(e.decision ?? ""));
}

export async function journeyActions(userId: number, state: Awaited<ReturnType<typeof financialStatus>>) {
  const [year,month] = state.today.split("-").map(Number);
  const [attention,goals] = await Promise.all([
    collectAttentionCandidates(userId,year,month),
    prisma.savingsGoal.findMany({where:{userId},include:withLoan,orderBy:[{targetDate:"asc"},{id:"asc"}]}),
  ]);
  const candidates: JourneyAction[] = state.issues.map(issue => ({
    id:issue.key, topic:issue.topic ?? issue.key, title:issue.title, to:issue.to,
    reason:issue.blocking ? "המידע הזה חוסם תמונה פיננסית שניתן לבדוק" : "השלמת הפירוט תקל על מעקב ההוצאות", priority:issue.blocking ? 0 : 50,
  }));
  for(const action of state.picture.actions.filter(a=>a.priority<80)) candidates.push({...action,topic:action.id});
  const past = state.events.filter(event => event.date < state.today && (event.amount === null || event.amount > 0));
  const undecided = past.filter(event => event.decision === null);
  const banks = state.sources.filter(source => source.kind === "bank");
  const outsideBankSpan = (date: string) => banks.every(source =>
    !source.observedFrom || !source.observedTo || date < source.observedFrom || date > source.observedTo);
  const withoutEvidence = undecided.filter(event => outsideBankSpan(event.date));
  const awaitingReview = undecided.length - withoutEvidence.length;
  if (awaitingReview) candidates.push({
    id: "past-unconfirmed", topic: "past-unconfirmed", title: `${awaitingReview} חיובים מהעבר בלי אישור תשלום`,
    reason: "יש לבדוק אם שולמו לפי דפי החשבון ופרטי אמצעי התשלום.",
    to: "/commitments", priority: 16,
  });
  if (withoutEvidence.length) candidates.push({
    id: "past-outside-bank-span", topic: "past-outside-bank-span",
    title: `${withoutEvidence.length} חיובים מהעבר שלא ניתן לאמת`,
    reason: "התאריכים מחוץ לטווח דפי הבנק שנקלטו.",
    to: "/commitments", priority: 17,
  });
  for (const event of past.filter(event => event.decision === "unpaid")) {
    candidates.push({ id: event.key, topic: event.key, dueDate: event.date, title: `חוב פתוח: ${event.name}`,
      reason: "סומן על ידך כלא שולם", to: "/commitments", priority: 15 });
  }
  for (const event of upcomingCommitments(state).filter(event => event.date < nextDate(state.today, 7))) {
    if (event.amount !== null && event.amount <= 0) continue;
    candidates.push({id:event.key,topic:event.key,dueDate:event.date,title:`חיוב קרוב: ${event.name}`,reason:`יש לוודא כיסוי לחיוב בתאריך ${event.date}`,to:"/commitments",priority:20});
  }
  const detailedBank = state.issues.some(i=>i.key.startsWith("bank:"));
  const detailedCredit = state.issues.some(i=>i.key.startsWith("credit:"));
  for (const item of mergeAttention(attention)) {
    const candidate = attention.find(a=>a.id===item.id)!;
    if ((detailedBank && ["bank-unresolved","bank-review","bank-coarse"].includes(candidate.topic)) || (detailedCredit && candidate.topic==="credit-pending") || ["reminder","upcoming"].includes(candidate.source)) continue;
    candidates.push({id:item.id,topic:candidate.topic,title:item.text,reason:"לפי התנועות והתקציב הרשומים בחודש הנוכחי",to:item.to,priority:item.tone==="critical" ? 25 : 40});
  }
  const goal = goals.filter(g=>{const progress=goalProgress(g);return !progress.complete&&progress.source!=="unavailable";}).sort((a,b)=>(a.targetDate?.getTime()??Infinity)-(b.targetDate?.getTime()??Infinity)||Number(b.monthlyTarget??0)-Number(a.monthlyTarget??0))[0];
  if(goal) candidates.push({id:`goal:${goal.id}`,topic:`goal:${goal.id}`,title:`בדיקת ההתקדמות ביעד: ${goal.goalName}`,reason:goal.targetDate?`זהו היעד הפתוח הקרוב ביותר, לתאריך ${goal.targetDate.toISOString().slice(0,10)}`:"יעד פתוח עם סכום שנותר להשלמה",to:"/accounts?tab=savings",priority:60});
  return rankActions(candidates);
}
