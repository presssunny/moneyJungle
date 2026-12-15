import type { AmountBasis, KnownSum, SiteSnapshotPreview } from "./models";
import type { FinancialPicture, Situation } from "./picture.types";
export interface ReviewItem {key:string;title:string;to:string;blocking:boolean;fingerprint:string}
/** UX2 contract: certainty/source come from the obligations projection (read-only pass-through, never inferred in the browser). */
export type EventCertainty = "verified" | "user_reported" | "estimated" | "unknown";
export type EventSource = "statement" | "fixed_terms" | "card_rows" | "loan_schedule" | "loan_estimate" | "recurring" | "subscription" | "reminder" | "history";
export interface Commitment {key:string;date:string;name:string;amount:number|null;kind:string;fingerprint:string;decision:string|null;note:string|null;to:string;basis?:AmountBasis;
 certainty?:EventCertainty;source?:EventSource;
 /** Who marked it paid: her own decision, or the automatic bank-row verification. null = not decided. */
 decisionOrigin?:"user"|"auto"|null;
 /** Card bills only: the card it belongs to (null = rows without a card). */
 cardId?:number|null}
/** An income she marked recurring, projected from its last record. Never part of any outflow total. */
export interface ExpectedIncome {key:string;date:string;name:string;amount:number|null;certainty:"estimated"|"unknown";basis:"last_record";lastDate:string}
/** One calendar month of the agenda list, with the server's totals. */
export interface CommitmentsMonth {month:string;events:Commitment[];total:KnownSum;heaviestDay:{date:string;count:number;total:KnownSum}|null;
 /** A fixed payment charged to a card may also be inside a card bill this month — nothing links them yet. */
 possibleCardOverlap:boolean;
 /** UX2: the server's today (the calendar never uses the browser clock). */
 today?:string;
 /** UX2: the month total split by certainty — the server's, not the browser's. */
 totals?:{verified:KnownSum;estimated:KnownSum;userReported:KnownSum;unknownCount:number};
 expectedIncome?:ExpectedIncome[]}
export interface Profile {situation?:Situation|null;onboarding:string;scope:{accountsListed:boolean;cardsListed:boolean;commitmentsListed:boolean;manualOnly:boolean}|null;cashBuffer:string;essentialReserve:string;savedReserve:string}
export interface FinancialStatus {
 picture?:FinancialPicture;quietSourceKeys?:string[];
 sources:Array<{key:string;name:string;kind:string;asOf:string|null;observedFrom:string|null;observedTo:string|null;limitation:string}>;
 hasActivity:boolean;
 today:string;end:string;dataVersion:string;profile:Profile;
 balances:Array<{id:number;name:string;balance:number|null;explanation:string;anchor:{coverageTo:string;fileName:string}|null}>;
 cards:Array<{id:number;name:string}>;events:Commitment[];issues:ReviewItem[];blockers:string[];coverageAcknowledged:boolean;
 allowance:{amount:number|null;shortfall:number|null;state:string;cash:number|null;reserves:number;essentialReserve:number;formula:string;assumptions:string[]};
}
/** A fixed monthly debit found in a bank statement and not tracked yet. */
export interface DetectedCommitment {key:string;kind:"loan"|"recurring";name:string;amount:number;dayOfMonth:number;months:number;lastDate:string;nextDate:string;loanNumber:string|null}
export interface ImportSession {
 error?:string|null;
 id:string;fileName:string;kind:string;status:string;version:number;answers:Record<string,string|number>;
 preview:{rows:Array<{date:string|null;name:string;amount:number}>;count:number;total:number;warnings:string[];questions:string[];previousImportId?:number;chargeDateEnrichments?:number;cards?:Array<{lastFour:string;label:string;count:number;total:number;cardId:number|null}>;cardLoan?:{amount:number;repayments:number};blockingIssues?:string[];details?:string[];validation?:{balanceChecked:boolean;balanceMismatchCount:number;rejectedRowCount:number;reviewRowCount:number;balanceMode?:"per_transaction"|"daily"};commitments?:DetectedCommitment[];
  /** loan_details | standing_orders sessions only; after approval, the server re-matched view. */
  siteSnapshot?:SiteSnapshotPreview};
 result:{creditImportId?:number;accountId?:number;statementImportId?:number;details?:{loanId?:number;expenseIds?:number[];commitments?:DetectedCommitment[];kind?:string;updated?:number;labelled?:number;added?:number}}|null;
}
export interface ImportRowValue {date:string|null;name:string;amount:number;chargeDate?:string|null;installment?:number|null;card?:string|null}
export interface ImportRowCandidate extends ImportRowValue {kind:string;id:number}
/** The stored row an import row points at, as the server reads it now. */
export interface ImportRowExisting {kind:string;id:number;date:string;name:string;amount:number;installment:number|null;paymentCount:number|null;chargeDate:string|null;card:{name:string;lastFour:string|null}|null;importId:number|null;importedAt:string|null;importStatus:string|null}
export type ImportResolution = "include"|"duplicate"|"review";
export interface ImportRow {id:number;rowNumber:number;original:ImportRowValue;normalized:ImportRowValue;resolution:string;candidates:ImportRowCandidate[];outputRef:{kind:string;id:number}|null;match?:"exact"|"near"|null;existing?:ImportRowExisting|null}
export interface ImportRowPage {items:ImportRow[];total:number;rowNumbers?:number[];pageSize:number;pendingCount:number;
 counts:{included:number;duplicate:number;pending:number;matched?:number;pendingExact?:number;pendingNear?:number};editedCount:number}
export interface ImportDecision {rowNumber:number;resolution:ImportResolution}
type CountSum = {count:number;amount:number};
export interface ImportDecisionPreview {previewToken:string;version:number;preview:CountSum&{byResolution:Record<ImportResolution,CountSum>;
 byCard:Array<CountSum&{card:string|null;label:string|null}>;match:{exact:number;near:number};unchanged:number;
 rows:Array<{rowNumber:number;date:string|null;name:string;amount:number;resolution:ImportResolution;existingId:number|null}>}}
export interface CheckInView {draft:{id:string;step:number}|null;previousCompletedAt:string|null;due:boolean;token:string;action:{title:string;to:string;reason?:string};status:FinancialStatus & {upcoming:Commitment[]};comparison:{baseline:boolean;added:number|null;late:number|null;changed:number|null;removed:number|null;cashChange:number|null;limited:boolean;historyChanged:boolean|null}}
export interface JourneyAction {id:string;topic:string;title:string;reason:string;to:string;priority:number}
export interface HomeStatus extends FinancialStatus {actions:JourneyAction[];actionCount:number;upcoming:Commitment[]}

export interface FundingSource {
  sourceKey: string;
  name: string;
  kind: string;
  assignedAccountId: number | null;
  suggestedAccountId: number | null;
  suggestionReason: string | null;
}

export interface FundingOverview {
  accounts: Array<{ id: number; name: string }>;
  spendingAccountId: number | null;
  savedReserve: number;
  savedReserveLocation: "spending" | "elsewhere" | null;
  sources: FundingSource[];
}

export interface FundingInput {
  spendingAccountId?: number | null;
  savedReserveLocation?: "spending" | "elsewhere" | null;
  assignments?: Array<{ sourceKey: string; bankAccountId: number | null }>;
}
