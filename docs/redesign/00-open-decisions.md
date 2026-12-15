# 00 - Open Decisions (for the lead)

Approved 2026-12-15: decisions 1-4, 6-8 as recommended below (nav of 8 with all URLs unchanged; renames of activity and recurring labels; tablet rail; category drill drawer; CRM only inherits tokens, its functionality and navigation unchanged; marketing excluded). 5, 11, 12, 14, 15, 16, 19, 20 are resolved in place. Refinements: preserve privacy behavior, card editing, permissions and all supported actions; do not reintroduce features removed in P1.

| # | Topic | Conflict | Recommendation |
|---|---|---|---|
| 1 | Sidebar 8 vs 5+manage | Reference: בית, תנועות, תקציב, חשבונות, יומן, דוחות, יעדים, הגדרות; current: 5 primary + manage | Adopt the 8; keep all routes; יומן=/commitments, יעדים=/accounts?tab=savings, manage items under הגדרות "ניהול", alerts via topbar bell (03 section 4) |
| 2 | "יומן" vs commitments calendar vs activity log | current "יומן פעילות" (/activity) shares the word | Rename activity to "היסטוריית פעילות"; יומן = calendar+commitments |
| 3 | Reference screen 7 tabs (subscriptions / standing orders / payments) vs current (agenda, calendar, recurring, subscriptions) | names differ | Keep 4 current tabs; label recurring "הוראות קבע ותשלומים"; no route change |
| 4 | Dark-only reference vs 8 themes | reference is one palette | Reference = neon-purple default; semantic tokens only; verify light + neon-purple, smoke the rest |
| 5 | Emoji vs icon set | RESOLVED | Reuse existing Icon component, extend additively; no emoji; user category icons untouched (01 section 7) |
| 6 | Achievements, insights, recent activity on home | not approved for removal; reference omits | Keep, move to collapsed "עוד" group |
| 7 | CRM in/out of scope | not in reference | Out of redesign visuals; inherits tokens only; separate layout unchanged |
| 8 | Marketing banner, capabilities strip, "all-in-one" claim, device-support chip | marketing | Exclude entirely |
| 9 | Client-side formulas the reference implies | ring "81%", budget "נותר", "+12% שינוי", 6-month average, net worth, calendar day totals, "ממוצע חודשי" | All must come from server fields; if a field is missing, show "לא ידוע" and request a server field (listed to architect), never compute in UI |
| 10 | Reference shows "נשאר" as pure number | cannot show unknown | Specify null state "לא ידוע" + chip; reference imagery is illustrative |
| 11 | Projected state | RESOLVED | Dashed border + explicit label, no color dependence (01 section 3) |
| 12 | Savings goals nav | RESOLVED | Separate sidebar item, single data owner, no duplicated data (03 section 4) |
| 13 | Tablet icon rail vs full sidebar | reference shows only full | Rail at 768-1199; confirm |
| 14 | Numeric alignment | RESOLVED | LTR isolated numbers, one global --num-align token (01 section 12) |
| 15 | Privacy | RESOLVED | Preserve existing PrivacyContext behavior; restyle only (01 section 13) |
| 16 | Phone bottom bar | RESOLVED | בית, תנועות, תקציב, חשבונות, עוד; יומן, דוחות, יעדים, הגדרות in עוד + a calendar shortcut on home |
| 17 | Glow on light theme | reference glow is dark-only | Disable glow in light; use border/elevation |
| 18 | Drill-down detail drawer for budget category (not in reference) | new surface | Approve as extrapolated |
| 19 | Card identity UI | RESOLVED | Preserve the existing card add/edit form and its permissions, restyled only. No new identity, merge or confirm-digits UI (P3 not implemented) |
| 20 | Home content order | APPROVED | Balance first, then next debit, then actions. Undecided past bills stay as ONE aggregated action row, never in the upcoming list; home renders only sections the current DashboardPage renders; nothing removed in P1 is reintroduced |
