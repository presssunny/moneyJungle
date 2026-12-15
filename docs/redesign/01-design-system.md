# 01 - Design System (M1 specification only)

Scope: extend `themes.css` (primitives) and `tokens.css` (semantic) - never replace. No product code in M1. Placeholders only (₪X,XXX). The server owns every financial number; the UI formats and labels.

## 1. Token layering
| Layer | File | Contents | Rule |
|---|---|---|---|
| L0 primitives | `themes.css` | per-theme `--bg --bg-card --bg-sidebar --border --primary --secondary --success --warning --danger --text --text-muted --glow` | one block per `[data-theme]`; 8 themes |
| L1 semantic | `tokens.css` | `--certainty-*`, `--money-*`, type/space/radius/motion/z, `--elev-*` | derived from L0 via `color-mix`; no hex |
| L2 component | component CSS | `--tone`, scoped vars set by modifier class | never global |

Existing tokens are kept. New tokens (names proposed, additive):

## 2. Reference palette -> semantic roles
The reference is one dark purple theme with a neon-green accent; it is rendered as the `neon-purple` theme plus new semantic roles, not hard-coded colors.
| Reference element | Role token | Source primitive |
|---|---|---|
| Deep purple canvas | `--bg`, `--bg-sidebar` | L0 |
| Glass card, violet hairline border | `--surface`, `--border`, `--ring-hairline` | existing |
| Neon green accent (active tab, CTA, progress ring, positive amount) | `--accent` (NEW, = `--success` in most themes) | L0 `--success` |
| Violet chip / active nav pill | `--primary` / `--surface-pressed` | existing |
| Red amount, overdue | `--danger` | L0 |
| Yellow partial | `--warning` | L0 |
| Gray no-data | `--text-muted` | L0 |
Note: in `red-cyan`, `--success` is cyan and `--danger` equals `--primary`; semantic components must therefore never use `--primary` to mean "good" or "bad". Rule: status color comes only from `--success/--warning/--danger/--text-muted`.

## 3. Certainty tokens (data trust)
Extends existing `--certainty-{verified,rule,reported,estimated,missing}`. Add aliases so product vocabulary maps 1:1 to the server states:
| State (server) | Hebrew chip | Token family | Icon | Reference legend |
|---|---|---|---|---|
| confirmed (complete) | מאומת | `--certainty-verified` | check-circle | green |
| partial | חלקי | `--certainty-estimated` | circle-half | yellow |
| to_date | עד כה | `--certainty-reported` | clock | yellow (dashed border) |
| unknown | לא ידוע | `--certainty-missing` | help-circle | gray |
| estimated | הערכה | `--certainty-estimated` + dotted underline | tilde | yellow |
| projected | תחזית | dashed border (any theme) + explicit text label; no dependence on hue | trend-up | any hue; the dashed border and the label carry the meaning |
| alert/overdue | חריגה / באיחור | `--danger` (+ `-bg/-border/-ink` set, NEW) | alert-triangle | red |
Rules: chip always has icon + text; color only tints. Projected and observed never share a style. Each family exposes `-ink/-bg/-border` (4 tokens); `alert` family is the only addition.

## 4. Direction tokens (never color-only)
| Direction | Color | Mark | Label for AT |
|---|---|---|---|
| income | `--money-positive` | leading "+" and arrow-down-left icon | "הכנסה" |
| expense | `--money-negative` | leading "−" and arrow-up-right icon | "הוצאה" |
| neutral/transfer | `--money-neutral` | no sign, arrows-horizontal icon | "העברה" |
Sign is a Unicode minus rendered inside the isolated number. Direction is taken from the server field (physical credit/debit), never inferred in the UI.

## 5. Typography
Face: existing `--font-ui` (Heebo); digits `--font-num` with `tabular-nums lining-nums`. Scale reuses `--fs-xs..3xl`.
| Role | Token | Weight | Use |
|---|---|---|---|
| Hero balance | `--fs-3xl` | 700 | נשאר on home (one per screen) |
| KPI value | `--fs-2xl` | 700 | KpiTile |
| Page title | `--fs-xl` | 650 | header |
| Section title | `--fs-lg` | 600 | Card header |
| Body | `--fs-base` 15 | 400 | default |
| Table/dense | `--fs-md` 14 | 400 | rows |
| Caption/chip | `--fs-sm`/`--fs-xs` | 500 | min 12px, never below |
Hebrew line-height `--lh-base`. No italics for Hebrew; no letter-spacing on Hebrew.

## 6. Spacing, radius, elevation, glow
- Grid: 4px base; steps `--space-1..12` (4..48). Card padding `--pad-card`; gap between cards `--gap-lg` (desktop) / `--gap-md` (phone).
- Radius: control `--radius-md`; card `--radius-xl`; chips/pills `--radius-pill`; table cells 0.
- Elevation: `--elev-1` cards, `--elev-2` menus/popovers, `--elev-3` modal/drawer.
- Glow (reference's neon halo): NEW `--glow-accent: 0 0 0 1px color-mix(accent 40%), 0 0 24px -6px color-mix(accent 45%)`; use only on the single primary CTA, active nav item, hero progress ring. Light theme: glow replaced by `--elev-1` + 1px border (no glow on white). Glow is decorative; never the only focus/selection cue.

## 7. Iconography
Decision (approved 2026-12-15): reuse the existing icon component (frontend/src/components/common/Icon.tsx, ~25 hand-drawn stroke paths, currentColor). No external library, no emoji in application controls, navigation or status. Extend it additively with the missing glyphs in the same stroke language: circle-half, clock, help-circle, tilde, trend-up, arrow-down-left, arrow-up-right, arrows-horizontal, plus any other glyph a spec row needs. User-selected category icons are user content and are never replaced. Directional icons (chevrons, arrows, back) mirror in RTL; check, clock, plus do not.

## 8. Motion
`--dur-fast/base/slow` + `--ease-out`. Allowed: fade/translate 8px on sheets, progress-ring sweep, skeleton shimmer. No parallax, no looping glow. `prefers-reduced-motion`: durations already 0ms; additionally shimmer becomes static tint, ring renders final value, confetti (LoanCelebration) is suppressed.

## 9. Focus and touch
`:focus-visible` uses `--focus-ring` (3px, offset 3px, 45% mix) on every interactive element, both on dark and light; contrast of the ring vs adjacent surface at least 3:1. Min target 44x44 (`--control-h-md`); dense table row actions use 44px hit area through padding even if the glyph is 20px. Skip link and `.sr-only` stay. No hover-only actions: every hover affordance has a persistent visible equivalent (overflow menu button, always rendered).

## 10. Layouts and navigation
| Breakpoint | Layout | Navigation |
|---|---|---|
| Desktop >=1200 | sidebar (right, RTL) 240px + topbar + content max 1280, 12-col grid | sidebar, 8 items + secondary group |
| Tablet 768-1199 | sidebar collapses to 72px icon rail; content 8-col | rail with tooltips AND visible active label |
| Phone <=767 (target 390) | single column; sticky topbar (month selector, privacy, search) | bottom bar, 5 slots: בית, תנועות, תקציב, חשבונות, עוד |
Bottom bar "עוד" opens a sheet listing יומן, דוחות, יעדים, הגדרות and the manage destinations (assistant, data, alerts, activity). Safe-area padding; bar z `--z-nav`; QuickAdd FAB sits above bar, never over the balance strip.
First phone viewport (390x~700) contract: topbar (<=56px), month selector, a BalanceStrip with נכנס / יצא / נשאר in one row (hero נשאר, certainty chip beside it), then coverage/data-gap line. Nothing above it except the topbar. Next-debit and actions follow below the fold.

## 11. Themes
- All eight themes (dark-luxury, forest, light, neon-purple, ocean, red-cyan, rose-gold, sunset) are preserved and selectable in the prototype. All components use L0/L1 tokens only; neon-purple is the reference look. Every theme gets the same visual pass; contrast is audited per theme before live integration, red-cyan first (danger = primary there).
- Light: `--accent` derives from `--success` darkened via `color-mix(in srgb, var(--success) 78%, var(--text))` for 4.5:1 text contrast on white; glow off; card art keeps its deep-card inversion.
- Contrast: body 4.5:1, large/hero 3:1, chip ink on chip-bg 4.5:1, UI boundaries 3:1. Checked per theme, in particular `red-cyan` (danger = primary) and `forest`/`sunset` yellow vs white-ish ink.
- New themes are out of scope; any later addition needs `themes.css` + `ThemeContext` + `settings.validation`.

## 12. Bidi and numbers
- Page `dir="rtl"`. Every money value, percent, date, phone, account/card last-4 and any Latin text (e.g. Netflix, VISA) is wrapped in an isolated run: `<bdi>`/`unicode-bidi: isolate; direction: ltr` for numbers, `dir=auto` for merchant names.
- Money format: `₪X,XXX.XX` with the shekel sign on the visual left of the digits; negatives `−₪X,XXX`; no mixed-order strings built by concatenation, one `MoneyValue` only.
- Tabular digits in tables. Numeric cells are an isolated LTR run (direction: ltr; unicode-bidi: isolate). One global token --num-align (default: the visual left edge of the cell, so the end of the LTR number lines up) is used by every numeric column in every table; changing it flips all tables at once. No per-table alignment.
- Dates: `DD.MM.YYYY` (and `DD.MM` when year is implied); always paired with a role label (תאריך קנייה / מועד חיוב).
- Chart axes and legends: Hebrew labels RTL, numeric ticks LTR isolates.

## 13. Privacy masking
Preserve the existing PrivacyContext behavior exactly (what is masked, how, persistence, export). The redesign only restyles the toggle and the masked glyph presentation; it does not change what is hidden or revealed. Null stays "לא ידוע" when masked (it is not an amount). Toggle is a persistent topbar button (eye / eye-off icon + text label in sheet).

## 14. Component catalog
States common to all: default, hover (never sole), focus, active/pressed, disabled, loading, error. "VIEWER" = read-only role: mutating controls hidden-not-disabled-silently; a visible note explains read-only mode where an action would normally be.

| Component | Variants | Key states / rules |
|---|---|---|
| MoneyValue | size (hero/kpi/body/dense), direction (income/expense/neutral), signed, compact | **value null/undefined => "לא ידוע" with certainty-missing chip-ish style, never ₪0**. Zero renders `₪0` only when server states a known zero. Masked. Estimated/projected adds marker. Decimal-string input is formatted without float arithmetic |
| KpiTile | plain, with delta, with certainty, clickable (drill) | delta null => "אין השוואה" (never 0%). Whole tile is one 44px+ button when drillable |
| CertaintyChip | the 7 states in section 3; sm/md | icon+text always; tooltip content is also reachable by tap (popover) |
| DateChip | purchase date, charge date, due, range | Always label+date; wraps as a unit (no mid-date break); overdue variant |
| Tabs / SegmentedControl | tabs (route-bound `?tab=`), segmented (local filter) | roving tabindex, arrow keys mirrored in RTL; scrollable on phone with edge fade; selected = fill + underline, not color-only; count badge optional |
| Table | dense, comfortable, selectable, sortable, sticky header | phone: collapses to row-cards (date, description, amount, one overflow menu); selection column 44px; empty/skeleton rows; row actions always visible via overflow |
| Card | plain, hero, glass, warning, card-art | header (title + action), body, footer; no nested cards beyond one level |
| Drawer / Sheet | side drawer (desktop), bottom sheet (phone) | focus trap, Esc closes, drag handle visible, back button closes, scroll lock, unsaved-change guard |
| Modal / ConfirmDialog | info, form, destructive-confirm | destructive: verb-specific button (e.g. "מחיקה"), default focus on cancel, states what is affected and whether undo exists |
| Toast | success, info, warning, error, with Undo | `role=status`/`alert`; 8s (undo: 10s), pausable; never the only record of an error |
| EmptyState | first-use, filtered-empty, no-permission | says why empty and the next action; distinguishes "no data" from "no results for filter" |
| ErrorMessage + retry | inline, section, page | Hebrew plain cause, "ניסיון נוסף" button, preserves other sections |
| Skeleton | kpi-row, card, chart, rows | matches final geometry (no layout shift); `aria-busy`; announced once |
| SectionBoundary | per section | isolates failure; shows ErrorMessage with retry; other sections stay live |
| Pager | numbered (desktop), prev/next (phone) | 44px, shows "X-Y מתוך Z"; Z unknown shown as "לא ידוע" |
| FilterBar | inline (desktop), sheet with active-count (phone) | active filters as removable chips; "ניקוי מסננים" always visible when active |
| QuickAdd | sentence bar, FAB, bottom-sheet form | parses sentence into a preview the user confirms before save; Undo toast; VIEWER: hidden |
| Wizard | linear stepper, resumable | step list with status, "דילוג" where allowed, back never loses input, exit confirm, resumable by session |
| CoveragePanel | compact line, expanded | per source: freshness, scope, gaps; uses certainty chips; actions "העלאת מידע", "בדקתי — המידע מעודכן להיום" |
| DataGapNotice | inline, banner | states exactly what is missing and the one action to fill it; never says total is complete when it is not |
Additional shared: BalanceStrip (נכנס/יצא/נשאר), StatusLegend (footer legend, section 3 mapping), FreshnessStamp, PrivacyToggle.
