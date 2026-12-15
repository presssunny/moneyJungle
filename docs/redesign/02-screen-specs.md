# 02 - Screen Specs

Legend. Ref = reference screen 1-9 (1 home, 2 transactions, 3 budget, 4 accounts, 5 calendar, 6 reports, 7 commitments, 8 goals, 9 settings); "extrap." = extrapolated, absent from the reference. Zones: D = desktop 1200, P = phone 390. States: L loading, E empty, X error (per-section, retry), Pa partial, U unknown, C complete, Pr privacy-masked, V VIEWER. Every screen supports L/X/Pr/V by default via SectionBoundary, MoneyValue and role guards; only exceptions are listed. All URLs and `?tab=` params are unchanged (proposed sidebar is a re-grouping only).

Global chrome (all app screens): topbar = month selector (consistent selected month), search/command palette, notifications bell (-> /alerts), privacy toggle, upload button ("העלאת דוחות" -> /imports), user menu. P: bottom bar (בית, תנועות, תקציב, חשבונות, עוד). Back path default: browser back; hub tab back = previous tab; deep link opened from elsewhere shows a visible "חזרה" breadcrumb (JourneyReturn).

## A. Auth and entry
| Route | Ref | Zones D / P | Key components | States | Entry / back | Confirm / undo |
|---|---|---|---|---|---|---|
| /login, /gate | extrap. | centered card 420px / full-width card; brand mark on top | LoginForm, ErrorMessage, retry | L (session check), X (network, wrong password, rate-limit), no Pr | app start; /gate redirects when signed in; no back | none; logout in user menu with ConfirmDialog |
| /onboarding | extrap. | stepper left + content / stepper top, single column | Wizard, DropZone, DataGapNotice, "דילוג" | E (nothing uploaded), Pa (some sources), C; defer allowed | first run via RequireOnboarding; "להמשיך לבית עם המידע הקיים" | skip confirm; resumable |
| unknown route | extrap. | redirect to / | - | - | - | - |

## B. Home /  (Ref 1)
| Zone | D | P |
|---|---|---|
| 1 | Greeting + month + FreshnessStamp | topbar + month selector |
| 2 | **BalanceStrip** נכנס / יצא / נשאר (hero) + certainty chip + progress ring (budget use, only if server verdict exists) | same, one row, visible in first viewport |
| 3 | CoveragePanel compact + DataGapNotice | one line, expands to sheet |
| 4 | 2-col: NextDebit (card/amount/DateChip charge date) + near-debits list; trend chart | stacked: NextDebit, then list |
| 5 | Dated obligations, ActionCenter, AddData, weekly review, balances, loans, financial picture | collapsible sections (default collapsed except ActionCenter) |
| 6 | Insights, Achievements, recent activity (kept, lower priority - see 00) | collapsed group "עוד" |
Components: KpiTile, MoneyValue, CertaintyChip, SectionBoundary per tile, NotificationSummary, TrendTile. States: month with no data -> MonthDataNotice (jump to last month with data); Pa/U show chips, `נשאר` null -> "לא ידוע"; section error isolated. Entry: login, logo, nav. Back: none (root). Drill-downs: נכנס/יצא -> /transactions with month; נשאר -> /budgets?tab=month; next debit -> card wallet; coverage -> /data. No destructive actions; dismissals toast with undo.

## C. Transactions /transactions (Ref 2)
| Route/tab | Ref | D | P | Components | States | Notes |
|---|---|---|---|---|---|---|
| ?tab=expenses | 2 | FilterBar row + Table (select, date, desc, category chip, amount, source chip, overflow) + side analysis toggle | search + filter sheet, row-cards, FAB QuickAdd | Table, FilterBar, Pager, QuickAdd, CategoryPicker, BulkCategoryBar, OutgoingMoneyPanel, TransactionsAnalysis | E (no month data vs filtered-empty), Pa (credit not itemized), U (amount unknown), V (no add/edit) | source-specific edit restrictions shown as disabled reason text; credit row -> source link (card) |
| ?tab=incomes | 2 | same layout, income direction | same | IncomingMoneyPanel, CategoryBarChart | same | classify/revert with undo |
| uncategorized view | extrap. | filter preset "לא מסווגות" | same | BulkCategoryBar | E = success message | bulk assign: confirm + undo toast |
| ?tab=import | - | redirect to /imports | | | | |
Entry: home drill, budget drill, search. Back: to origin (breadcrumb if from budget/home). Confirm: delete (ConfirmDialog, names the row), bulk assign (preview count + undo), cash allocation (undo).

## D. Budget /budgets (Ref 3)
| Tab | Ref | D | P | Components | States |
|---|---|---|---|---|---|
| ?tab=month | 3 | Top: target / spent / remaining tiles + ring; category table (target, spent, %, remaining, status chip, actions) with cards/table switch; unbudgeted + uncategorized panels; comparison to previous month | tiles in 2x2, category cards, actions in overflow | KpiTile, Table, CertaintyChip, ProgressBar, AmountField, SegmentedControl (כרטיסים/טבלה) | no-budget ("אין תקציב") vs zero-budget vs overrun vs unknown vs within (see 03); zero target shows no %; unknown spending -> "לא ידוע"; overlap/coverage notices; V: read-only |
| ?tab=plan, history | extrap. | SmartBudgetPlanner (basis, exclusions, preview) + plan list/detail | stepper-style single column | Wizard-like flow, ExclusionsModal, PlanPreviewModal, BudgetPlanHistory | stale preview -> blocking notice + re-preview; provenance chip (ידני / מהמלצה); nothing saved on navigation |
Actions: add/edit/delete budget (ConfirmDialog), copy previous (preview + undo), apply plan (explicit consent, must match preview). Entry: home, category drill, alerts. Back: to home/transactions via breadcrumb.

## E. Accounts /accounts (Ref 4; goals Ref 8)
| Tab | Ref | D | P | Components | States / notes |
|---|---|---|---|---|---|
| ?tab=credit | 4 (cards) | card wallet grid + NextDebitHero + statements + billing terms + filters | card carousel, next debit first | CreditWallet, WalletCardArt, CardBillingPanel, CardSettlementPanel (flag-gated), CardIdentityMark | identity ambiguity banner (never merge by last4), missing charge date shown "לא ידוע", import landing notice (purchase vs debit month), feature gates hide not disable-with-no-reason |
| ?tab=bank | 4 | accounts list, balances, anchors, statements, transactions, funding, pending | list + detail drawer | BankPage, FundingPlan, PendingImports | Pa (stale anchor), reset/undo confirm |
| reconcile | extrap. | split: review buckets + selected row detail | single column buckets | BankReconcilePage | link/exclude/reset each with undo; unresolved stays visible |
| ?tab=connections | 4 | provider tiles + management list | list | ConnectDialog, SyncJourney, SyncSummary | unsupported provider = "עוד לא זמין"; no credential fields; challenge/session-lost -> stop, no retry; explicit user-triggered sync only |
| ?tab=loans | 4 | open/closed cards, schedule drawer, reconciliation, interest card | cards | LoanCard, LoanScheduleDrawer, LoanReconciliationPanel, Early/CloseLoan dialogs, export menu | principal vs interest separate; unsplit payments in review |
| ?tab=savings (+assets) | 8 | goals cards w/ progress, deposits, assets, net worth; sidebar item יעדים is the only entry (no duplicate tab or totals in the Accounts hub) | cards | SavingsPage, AssetsPage | incomplete-value notice; net worth Pa |

## F. Reports /reports (Ref 6)
| Tab | Ref | D | P | Components | States |
|---|---|---|---|---|---|
| ?tab=monthly | 6 | KPI row + donut + 6/12-month bars | stacked, chart then legend list | charts, KpiTile, SegmentedControl (6/12) | Pa months hatched; deltas null when incomplete |
| ?tab=comparison | 6 | month-vs-month table + delta | table -> cards | ComparisonPage | null deltas "אין השוואה" |
| ?tab=forecast | 6 | assumptions + scenario controls + impact | single column | ForecastPage | projected style distinct from observed; reset with confirm; saved prefs |

## G. Calendar and commitments /commitments (Ref 5, 7)
| Tab | Ref | D | P | Components | States |
|---|---|---|---|---|---|
| ?tab=agenda | 7 | upcoming + decided past (separate sections) | list | MonthAgenda, CommitmentDecisionDialog | past decisions separate; total never exact when items uncertain |
| ?tab=calendar | 5 | month grid + day drawer + horizon list + month totals | compact grid + bottom sheet day | MonthGrid, DayDrawer, HorizonTimeline, MonthTotals | unknown-date items listed apart; E calendar vs no data distinct; server date vs selected month shown |
| ?tab=recurring | 7 (payments/standing orders) | list + add | cards | RecurringPage | confirm delete |
| ?tab=subscriptions | 7 | cards w/ status | cards | SubscriptionsPage | candidates vs managed |
Reminders: ReminderForm (dialog). Entry: home, alerts. Back: previous tab.

## H. Settings and manage (Ref 9)
| Route | Ref | D | P | Notes |
|---|---|---|---|---|
| /settings?tab=preferences | 9 | tile grid then detail | list | themes (8 swatches + current), privacy default |
| ?tab=categories | 9 | CategoriesRulesPage | list | rule add/edit; reapply with preview + undo |
| ?tab=payment-methods | 9 | list + dialog | list | |
| ?tab=family | 9 | members + FamilyMemberWizard | list | role shown; VIEWER read-only |
| /manage | 9 (grouped) | tile grid: assistant, commitments, data, alerts, activity, settings | tile list | legacy tab map kept; documents -> /data |

## I. Data, imports, review, assistant, alerts
| Route | Ref | D | P | Components | States / flow |
|---|---|---|---|---|---|
| /imports (+?session) | extrap. | Wizard: upload -> detect -> map account -> review rows -> decisions -> confirm | steps stacked, sticky action bar | DropZone, ImportRowsReview, ImportDecisionDialog, duplicate review | resumable, cancel = "ביטול הייבוא — שום דבר לא יתווסף"; summary shows where it landed (purchase month, debit month, pending approval) |
| /data | extrap. | file/source breakdown, archive, rows | list | FinancialDataPage, DocumentPreviewModal | rollback with confirm |
| /documents | extrap. | archive table | row-cards | DocumentsPage | removal safeguards |
| /review | extrap. | blocking items list with source links | list | ReviewPage | non-blocking != complete |
| /check-in | extrap. | steps | steps | CheckInPage | resumable |
| /assistant | extrap. | household picture + questions | stacked | AskBox, DuplicateReview | provider unavailable state; duplicate undo |
| /alerts | extrap. | list + detail + prefs | list | AlertsPage | read/all, snooze ("דחייה לשבוע"), dismiss with undo |
| /activity | extrap. | history table | cards | ActivityPage | E, X |

## J. CRM (separate layout, extrap.)
| Route | D | P | States |
|---|---|---|---|
| /crm -> /crm/customers | table + "+ לקוח חדש" modal | row-cards | V = read-only (no create/edit), USER = no access screen; no delete control exists |
| /crm/customers/:id | sections + edit form | stacked | save/cancel; back "חזרה לרשימת הלקוחות"; "חזרה לאפליקציה" |

## K. Legacy redirects (preserved, no UI)
/incomes, /expenses -> /transactions?tab=incomes|expenses; /credit, /bank, /loans, /savings -> /accounts?tab=...; /recurring, /subscriptions, /calendar -> /commitments?tab=...; /comparison -> /reports?tab=comparison; /categories, /payment-methods, /family -> /settings?tab=...  Query/hash preserved; /documents kept as a route.

## L. Dialog / drawer / wizard coverage (appendix A)
| Pattern | Items | Spec |
|---|---|---|
| Confirm (destructive) | useConfirm/ConfirmDialog: delete expense/income/budget/loan/connection/import/rule; CloseLoanDialog; remove member | verb button, names target, undo stated, focus on cancel |
| Form modal (P: bottom sheet) | ExpenseEditor, AssignCategoryDialog, ReminderForm, CommitmentDecisionDialog, ExclusionsModal, PlanPreviewModal, ImportDecisionDialog, EarlyRepaymentDialog, QuoteDialog, ConnectDialog, CategoryPicker, DocumentPreviewModal | focus trap, Esc, save disabled with reason, unsaved-guard |
| Drawer | Drawer, DayDrawer, LoanScheduleDrawer, MetricExplanation | desktop side, P bottom sheet |
| Wizard | Wizard, FamilyMemberWizard, ImportJourney, Onboarding, CheckIn, SmartBudgetPlanner | stepper, resumable |
| Celebration | LoanCelebration | reduced-motion: static message |
| Menus/overlays | ActionMenu, CommandPalette, Tooltip/Term, Toaster, QuickAddFab, BottomNav | tooltips also tap-accessible |

## M. Key flow 1: home -> month -> budget -> category
1. Home: BalanceStrip shows month (selected via topbar). Tap `נשאר` (or "לתקציב") -> /budgets?tab=month for the same month (month persists; breadcrumb "בית").
2. Budget: tiles + category list. Verdict chip (within / overrun / unknown / no-budget). Overrun categories are sorted first and are labeled with amount and text.
3. Tap category row -> category detail drawer (target, spent, remaining, % unless zero target, source/provenance) with "לתנועות בקטגוריה" -> /transactions?tab=expenses filtered by category+month (filter chip visible, "ניקוי מסננים").
4. Back: browser back or breadcrumb returns to budget scroll position; month unchanged. Edit target inside drawer: save -> toast with undo.
Edge: category with unknown spending -> "לא ידוע", link "מה חסר?" opens DataGapNotice sheet.

## N. Key flow 2: home -> next debit -> card -> import source
1. Home NextDebit tile: card name + last-4 (isolated LTR), amount (MoneyValue; estimated chip if from statement), DateChip "מועד חיוב" with purchase vs charge label. Missing charge date -> "לא ידוע".
2. Tap -> /accounts?tab=credit with that card selected (card art, billing terms, statement list, month transactions).
3. Statement row shows source chip (קובץ / חיבור) and status (ממתין לאישור / מאושר). Tap source -> import session/document (/data or /imports?session=...) showing file, rows, and "where it landed".
4. If no source for the debit: DataGapNotice "אין פירוט כרטיס לחיוב הזה" with action "ייבוא דוח" -> /imports Wizard preselected for this card; on completion the summary links back to the card and notes that purchase month may differ from the selected month.
Back path: each step has breadcrumb (בית > כרטיסי אשראי > מקור); import returns to the card via JourneyReturn.

## O. Actions matrix (preserve supported actions and permissions)
Rule: the prototype exposes exactly the actions the current product supports, with the same permission rules (VIEWER read-only, source-specific edit restrictions shown as a disabled reason). Edit and delete are visible icon buttons (44px) on desktop and an always-rendered overflow button on phone; never hover-only. The prototype agent fills the exact support per entity from the existing page code before drawing it; nothing is added.
| Entity | Edit | Delete | Undo / confirm | Notes |
|---|---|---|---|---|
| Manual expense / income | yes | yes | ConfirmDialog | imported/credit rows: edit restricted by source, reason shown |
| Budget (category target) | yes | yes | ConfirmDialog, copy-previous preview | manual upsert resets generated provenance |
| Category, matching rule | yes | yes | reapply with preview + undo | |
| Payment method, family member | yes | yes | ConfirmDialog | |
| Credit card | existing add + edit form, kept as is | per current code | per current code | restyle only; no identity/merge/confirm-digits UI |
| Loan | yes | per current code | close / early repayment dialogs | |
| Recurring, subscription, reminder | yes | yes | ConfirmDialog | |
| Savings goal, deposit, asset | per current code | per current code | | |
| Import session | row decisions | cancel | explicit confirm, "nothing added" copy | |
| Connection | manage | remove | ConfirmDialog | no credential fields |
| Alert | read / snooze | dismiss | undo toast | |
| CRM customer | ADMIN edit | none exists | save/cancel | VIEWER read-only, USER no access |

## P. Home shortcut to the calendar
Phone bottom bar has no יומן slot. Home always shows a visible "ליומן" link beside the next-debit tile (also in the near-debits list header). Every checklist row stays reachable in 3 taps or fewer.
