# MoneyJungle 2.0 - אב־טיפוס אינטראקטיבי (M2)

אב־טיפוס חזותי מבודד של העיצוב מחדש, לאישור ויזואלי. עברית RTL, נתונים סינתטיים בלבד.

- הפעלה (WSL): `cd prototype && npx vite` ואז http://127.0.0.1:5180 (פורט קבוע, strictPort).
- בדיקות: `npm run typecheck`, `npm run build`, ובזמן שהשרת רץ `node scripts/verify.mjs` (צילומי מסך ב-`screenshots/`).
- מתג "תצוגה" בסרגל העליון: 8 ערכות נושא + תרחישים (מלא / חלקי / לא ידוע / ריק / שגיאה / צפייה בלבד).
- בידוד: אין פרוקסי, אין `fetch`/XHR (שומר ב-`main.tsx` זורק על כל בקשת `/api`), אין DB ואין backend.
- מייבא קריאה בלבד מ-`frontend/src/styles` (themes.css, tokens.css) בלבד; כל הרכיבים והטיפוסים מקומיים.
- כל הנתונים בדויים (שמות בתי עסק וסכומים מומצאים). מה מומש ומה לא: `COVERAGE.md`.
- אין כתיבה מחוץ לתיקיית `prototype/`.

## M3 structure
- `src/state/mockServer.ts` — single mock store (mutations, undo, VIEWER block); `src/state/actions.ts` — `useAct` toasts.
- `src/data/rules.ts` — rule views, conflicts, previews.
- `src/pages/BudgetPlan.tsx`, `CategoryRules.tsx`, `ClassifyPanel.tsx`, `SettlementPanel.tsx`; `src/dialogs/Extra.tsx` (inside-amount drawer).
- `src/styles/m3.css` — FAB gutter, a11y, plan styles.
- `node scripts/verify.mjs` runs 8 cases (dev server up) and writes screenshots.
