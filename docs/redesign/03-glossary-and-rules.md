# 03 - Glossary and Rules

## 1. Terminology (Hebrew label -> meaning -> rule)
| Term | Meaning | Rule |
|---|---|---|
| תאריך קנייה | date of the purchase (stored as `billingDate`, historical name); attributes spending to a month | label every purchase date with this text |
| מועד חיוב | date the card is charged in the bank (`chargeDate`); cash-flow only | never shown as the spending month; missing => "לא ידוע", never invented |
| ממתין לחיוב | purchase made, charge date in the future | DateChip "מועד חיוב" + chip; not a debt total unless server says so |
| חלקי | some sources/period covered | yellow chip + what is missing |
| לא ידוע | no observation exists | gray chip; never rendered as ₪0 or 0% |
| ₪0 | server states a known zero | only with evidence |
| עד כה, לפי הנתונים שהתקבלו | to_date: month not closed or sources incomplete | caption beside any to-date total |
| לא ניתן לאמת | cannot be verified from available evidence | used when completeness/scope cannot be established; with link "מה חסר?" |
| אין תקציב | no target set (no_budget) | neutral, not "0" and not overrun |
| תקציב אפס | explicit zero target | shows no percentage; any spend is overrun |
| חריגה | overrun: sum of positive category excesses | not offset by unused room elsewhere |
| בתוך התקציב | within; requires complete positive targets | else partial |
| הערכה / תחזית | estimated / projected | styled distinct from observed; never summed silently with actuals |
| נכנס / יצא / נשאר | income / spending (incl. credit) / balance | server values; no client recompute |
| ממתין לאישור | imported, not confirmed | not counted until confirmed |

## 2. Status legend (maps to reference footer)
| Reference | Meaning | Product state | Chip text |
|---|---|---|---|
| green | complete / OK | confirmed, verified | מאומת / תקין |
| yellow | partial | partial, to_date, estimated | חלקי / עד כה / הערכה |
| gray | no data | unknown, missing | אין נתונים / לא ידוע |
| red | alert / overdue | overrun, overdue, error | חריגה / באיחור |
Always icon + text. Projected = dashed border + the label תחזית, in any theme; it has no legend color.

## 3. Writing rules
Hebrew, second person feminine as existing UI ("נסי שוב"); say what happened, why, and the next action; no jargon (parser, lineage); no "הכול תקין" unless complete evidence; numbers never in running sentences without isolation.

## 4. Functionality preservation checklist (current -> proposed)
Proposed sidebar (8): בית, תנועות, תקציב, חשבונות, יומן, דוחות, יעדים, הגדרות. Bell in topbar = התראות. URLs unchanged.
| Current item | New location |
|---|---|
| בית / | בית |
| תנועות ?tab=expenses, incomes | תנועות (tabs) |
| תקציב ?tab=month, plan, history | תקציב (tabs) |
| חשבונות וחובות ?tab=credit | חשבונות > כרטיסי אשראי |
| ?tab=bank, reconcile | חשבונות > חשבונות בנק (+ התאמה) |
| ?tab=connections | חשבונות > חיבורים |
| ?tab=loans | חשבונות > הלוואות |
| ?tab=savings, assets | יעדים (sidebar). Single owner: the route stays /accounts?tab=savings (assets and net worth are sections inside it). The Accounts hub does not show a second savings tab or copy; at most a text link to יעדים. No financial value is rendered in two places |
| דוחות ?tab=monthly, comparison, forecast | דוחות (tabs) |
| /commitments agenda, calendar | יומן (tabs) |
| /commitments recurring, subscriptions | יומן > התחייבויות (tabs; reference screen 7) |
| /manage hub | הגדרות page, group "ניהול" (tile) |
| /settings preferences, categories, payment-methods, family | הגדרות (tiles) |
| /assistant, /check-in | הגדרות > ניהול tiles AND home weekly-review entry |
| /data, /documents, /review, /imports | הגדרות > ניהול tiles; upload button in topbar; home AddData and ActionCenter |
| /alerts | topbar bell + manage tile |
| /activity | manage tile |
| command palette destinations (all 22) | unchanged list, labels updated if renamed |
| /onboarding, /login, /gate, /crm/* | unchanged |
| 13 legacy redirects | unchanged |
| Home sections (coverage, freshness, notifications, near debits, dated obligations, action center, add data, weekly review, balances, loans, trend, picture, insights, achievements, recent activity) | home, collapsed groups; nothing removed |
| Month selector, privacy, theme, search, quick-add, sentence add, bulk bars, export CSV/PDF, undo flows, feature-gated settlement panel | persist |
Test for sign-off (QA, later): every row above reachable in <=3 taps on phone; every deep link resolves; no tab lost.

## 5. Calculation rule (clarified)
Verified existing calculations and API contracts are preserved as they are; nothing valid is replaced to match the mockup. The UI never invents a new financial formula. A reference figure with no existing server field shows "לא ידוע" and is recorded as a request, not built client-side.
