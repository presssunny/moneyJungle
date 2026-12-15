import { test, expect, type Page } from '@playwright/test';

// The home page as the financial workspace. Every figure is the server's; the page only places and labels it.
const SESSION = '00000000-0000-4000-8000-0000000000e1';
const empty = { spendingCount: 0, spendingTotal: 0, financingCount: 0, pendingCount: 0 };
const availability = (pending = 0) => ({
 months: [{ monthKey: '2026-11', incomeCount: 1, expenseCount: 4, bankCount: 2, credit: { ...empty, spendingCount: 27, spendingTotal: 3169.55, financingCount: 2, pendingCount: pending } }],
 combined: { firstDate: '2026-05-01', lastDate: '2026-11-15', latestMonth: '2026-11', monthCount: 7 },
 credit: { firstDate: '2026-05-01', lastDate: '2026-11-11', latestMonth: '2026-11', monthCount: 7, latestPendingMonth: pending ? '2026-11' : null },
});
const summary = (o: { coverage?: object; budgetTotal?: number; unknownLoans?: number } = {}) => ({
 incomeTotal: 12000, expenseTotal: 9000, balance: 3000, creditTotal: 3169.55, savingsMonthly: 0, dataVersion: 'v1',
 coverage: o.coverage ?? { state: 'complete', from: '2026-11-01', to: '2026-11-30' },
 bankReview: { pendingCount: 0, pendingPrincipal: 0, unresolvedCount: 0, needsAttention: 800 },
 bankMonth: { income: 12000, spend: 5000, financingCharged: 0, financingCredited: 0, financingNet: 0, debtReduction: 1226.29, principal: 0, loanUnsplit: 0, loanDrawdown: 0, cardSettled: 3100, unitemizedCard: 800, internalTransfer: 0, manualExcluded: 0, unresolvedTotal: 0, unresolvedCount: 0 },
 budget: { total: o.budgetTotal ?? 10000, used: 9000, usedPercent: o.budgetTotal === 0 ? 0 : 90, overrunCount: 1 },
 loans: { monthlyPayment: 1226.29, monthlyInterest: 0, annualInterest: 0, totalBalance: 50324.91, count: 1 + (o.unknownLoans ?? 0), unknownBalanceCount: o.unknownLoans ?? 0, unknownInterestCount: 0 },
});
const home = { picture: { stage: 'reviewed', inventoryKnown: true, hasUsefulData: true, sufficient: true, requiredGaps: [], situation: { bankAccounts: 1, creditCards: 1, loans: 1, cashActivity: false }, next: null, actions: [], sources: [], capabilities: [], areas: [] },
 today: '2026-12-03', end: '2026-12-31', dataVersion: 'a'.repeat(64), profile: { onboarding: 'completed', scope: { accountsListed: true, cardsListed: true, commitmentsListed: true, manualOnly: false }, cashBuffer: '0', essentialReserve: '0', savedReserve: '0' },
 sources: [{ key: 'bank:20', name: 'עו״ש פועלים', kind: 'bank', asOf: '2026-11-15', observedFrom: '2026-11-15', observedTo: '2026-11-15', limitation: '' }, { key: 'credit:1', name: 'כאל', kind: 'credit', asOf: null, observedFrom: '2026-05-01', observedTo: '2026-11-11', limitation: '' }],
 balances: [{ id: 20, name: 'עו״ש פועלים', balance: 2415.67, explanation: '', anchor: { coverageTo: '2026-11-15', fileName: 'x.xlsx' } }, { id: 21, name: 'חשבון ישן', balance: null, explanation: '', anchor: null }],
 cards: [], events: [], issues: [], blockers: [], coverageAcknowledged: true, actions: [], actionCount: 0,
 upcoming: [{ key: 'loan:8:2026-12-10', date: '2026-12-10', name: 'הלוואה', amount: 1226.29, kind: 'loan', fingerprint: 'f', decision: null, note: null, to: '/accounts?tab=loans' }],
 allowance: { amount: null, shortfall: null, state: 'unavailable', cash: 2415.67, reserves: 0, essentialReserve: 0, formula: 'יתרה פחות התחייבויות', assumptions: [] } };
const walletSummary = { total: 3169.55, previousTotal: null, delta: null, nextCharge: { date: '2026-12-10', amount: 685.35 }, categories: [], transactions: [], financingTotal: 1970.78 };

type Options = { coverage?: object; budgetTotal?: number; unknownLoans?: number; pendingCredit?: number; walletFails?: boolean };
async function mock(page: Page, o: Options = {}) {
 const calls: Record<string, number> = {};
 await page.route('**/api/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname;let body: unknown = [];
  calls[`${req.method()} ${path}`] = (calls[`${req.method()} ${path}`] ?? 0) + 1;
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/journey/home' || path === '/api/journey/status') body = home;
  else if (path === '/api/dashboard/summary') body = summary(o);
  else if (path === '/api/dashboard/data-months') body = availability(o.pendingCredit);
  else if (path === '/api/dashboard/charts') body = { trend: [{ monthKey: '2026-11', incomeTotal: 12000, expenseTotal: 9000, balance: 3000 }], byCategory: [], creditByCategory: [], loanSplit: [] };
  // Secondary analysis widgets fail here on purpose: each must fail alone, leaving the trend chart and the rest standing.
  else if (['/api/dashboard/insights', '/api/dashboard/achievements', '/api/dashboard/recent-transactions'].includes(path)) return route.fulfill({ status: 503, json: { error: { message: 'לא זמין' } } });
  else if (path === '/api/credit/wallet') {
   if (o.walletFails) return route.fulfill({ status: 500, json: { error: { message: 'השרת לא זמין כרגע' } } });
   body = { lastConfirmedImportAt: '2026-12-03T09:33:00Z', updatedAt: '2026-12-03T09:33:00Z', pendingCount: o.pendingCredit ? 1 : 0, cards: [], all: walletSummary, unassigned: walletSummary };
  } else if (path === '/api/imports/sessions' && req.method() === 'POST') body = { id: SESSION, fileName: 'statement.xlsx', kind: 'bank', status: 'needs_input', version: 1, answers: { kind: 'bank' }, preview: null, result: null };
  else if (path === '/api/imports/sessions') body = [{ id: 'a1', fileName: 'בנק.xlsx', kind: 'bank', status: 'ready_for_review', updatedAt: '2026-12-03T10:00:00Z', failureReason: null }, { id: 'a2', fileName: 'ישן.pdf', kind: 'bank', status: 'failed', updatedAt: '2026-12-02T10:00:00Z', failureReason: 'בדיקת היתרות מצאה 1 אי־התאמות בדוח' }];
  else if (path.includes('/imports/sessions/')) body = { id: SESSION, fileName: 'statement.xlsx', kind: 'bank', status: 'needs_input', version: 1, answers: { kind: 'bank' }, preview: { rows: [], count: 0, total: 0, questions: ['יש לבחור את חשבון הבנק שאליו שייך הדף, או להוסיף אותו'], warnings: [] }, result: null };
  await route.fulfill({ json: body });
 });
 return calls;
}
const section = (page: Page, name: string) => page.getByRole('region', { name });

test('The home page shows the month, today and what is coming, with analysis loaded and data entry first', async ({ page }) => {
 const calls = await mock(page);
 await page.goto('/?month=2026-11');
 await expect(page.getByRole('button', { name: 'הוספת מידע כספי' })).toBeVisible();
 const month = section(page, 'החודש שנבחר — נובמבר 2026');
 await expect(month.getByText('הוצאות רשומות', { exact: true })).toBeVisible();
 await expect(month).toContainText('מתוכן באשראי');
 await expect(month).toContainText('מימון והלוואות — לא הוצאה');
 await expect(month).toContainText('90%');
 const today = section(page, 'היום');
 await expect(today).toContainText('נכון ל־15.11.2026');
 await expect(today).toContainText('לא אומתה מול דף בנק');
 await expect(today).toContainText('יתרת הלוואות');
 await expect(section(page, 'צפוי בקרוב')).toContainText('החיוב הקרוב בכרטיסים');
 await expect(section(page, 'מקורות ומצב הנתונים')).toContainText('בדיקת היתרות מצאה 1 אי־התאמות בדוח');
 await expect(page.getByText('הכנסות והוצאות — שישה חודשים')).toBeVisible();
 // One loader per source. The dev server runs React StrictMode, which mounts every effect twice: 2 is one loader,
 // more would mean two components fetching the same thing.
 for (const key of ['GET /api/journey/home', 'GET /api/dashboard/summary', 'GET /api/dashboard/data-months', 'GET /api/credit/wallet', 'GET /api/imports/sessions']) expect(calls[key], key).toBeLessThanOrEqual(2);
 await page.screenshot({ path: `test-results/dashboard-home-${test.info().project.name}.png`, fullPage: true });
});

test('Partial coverage, pending approval and unknown values are named, never shown as zero', async ({ page }) => {
 await mock(page, { coverage: { state: 'partial', from: '2026-11-15', to: '2026-11-15' }, budgetTotal: 0, unknownLoans: 1, pendingCredit: 3 });
 await page.goto('/?month=2026-11');
 const month = section(page, 'החודש שנבחר — נובמבר 2026');
 await expect(month).toContainText('מכוסה חלקית');
 await expect(month).toContainText('לא הוגדר תקציב');
 await expect(month).toContainText('פירוט כרטיס ממתין לאישור');
 await expect(section(page, 'היום')).toContainText('1 הלוואות ללא יתרה ידועה');
});

test('Adding a bank statement from the home page opens its review and approves nothing', async ({ page }) => {
 const calls = await mock(page);
 await page.goto('/?month=2026-11');
 await page.getByRole('button', { name: 'הוספת מידע כספי' }).click();
 await page.getByRole('radio', { name: 'דף חשבון בנק' }).check();
 await page.locator('.home-add-data input[type=file]').setInputFiles({ name: 'statement.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('x') });
 await expect(page).toHaveURL(new RegExp(`/imports\\?session=${SESSION}`));
 expect(calls['POST /api/imports/sessions']).toBe(1);
 expect(Object.keys(calls).some(k => /commit|complete|confirm/.test(k))).toBe(false);
});

test('One failing source shows its own error while the rest of the dashboard works', async ({ page }) => {
 await mock(page, { walletFails: true });
 await page.goto('/?month=2026-11');
 await expect(page.getByText('נתוני האשראי לא נטענו')).toBeVisible();
 await expect(section(page, 'החודש שנבחר — נובמבר 2026').getByText('הוצאות רשומות', { exact: true })).toBeVisible();
 await expect(section(page, 'היום')).toContainText('יתרת הלוואות');
});
