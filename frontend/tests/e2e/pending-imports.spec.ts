import { test, expect, type Page } from '@playwright/test';

// A bank statement that was read but not approved has added nothing: its account says so, links straight to it,
// and keeps saying so until the import is completed. The API is mocked end to end.
const FIBI = 'c94e0000-0000-4000-8000-000000000001', POALIM = '60a20000-0000-4000-8000-000000000002';
const unknown = { balance: null, basis: 'unknown', anchor: null, afterAnchorNet: 0, afterAnchorCount: 0, explanation: 'יתרה לא ידועה' };
const account = (id: number, accountName: string, balance: number | null = null) => ({ id, bankName: 'בנק', accountName, initialBalance: null, currentBalance: balance,
 balanceDetail: balance === null ? unknown : { ...unknown, balance, basis: 'statement' }, _count: { transactions: balance === null ? 0 : 330 } });
const session = (id: string, accountId: number, status: string, rowCount: number, dateFrom: string, dateTo: string) =>
 ({ id, fileName: `${id.slice(0, 4)}.xlsx`, kind: 'bank', status, updatedAt: '2026-12-03T12:43:08Z', failureReason: null, accountId, rowCount, dateFrom, dateTo });
const home = { picture: { stage: 'reviewed', inventoryKnown: true, hasUsefulData: true, sufficient: true, requiredGaps: [], situation: { bankAccounts: 2, creditCards: 0, loans: 0, cashActivity: false }, next: null, actions: [], sources: [], capabilities: [], areas: [] },
 today: '2026-12-03', end: '2026-12-31', dataVersion: 'a'.repeat(64), profile: { onboarding: 'completed', scope: { accountsListed: true, cardsListed: true, commitmentsListed: true, manualOnly: false }, cashBuffer: '0', essentialReserve: '0', savedReserve: '0' }, sources: [], balances: [], cards: [], events: [], issues: [], blockers: [],
 coverageAcknowledged: true, actions: [], actionCount: 0, upcoming: [], allowance: { amount: null, shortfall: null, state: 'unavailable', cash: null, reserves: 0, essentialReserve: 0, formula: '', assumptions: [] } };

async function mock(page: Page, state: { fibi: string; poalim: string; malformedInsights?: boolean }) {
 await page.route('**/api/**', async route => {
  const path = new URL(route.request().url()).pathname;let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/journey/home' || path === '/api/journey/status') body = home;
  else if (path === '/api/bank/accounts') body = { accounts: [account(20273, 'בינלאומי', state.fibi === 'completed' ? 4210.5 : null), account(20267, 'פועלים')], totals: { totalBalance: null, unknownBalanceCount: 2 } };
  else if (path === '/api/journey/funding') body = { accounts: [{ id: 20273, name: 'בינלאומי' }, { id: 20267, name: 'פועלים' }], spendingAccountId: null, savedReserve: 0, savedReserveLocation: null, sources: [] };
  else if (path === '/api/imports/sessions') body = [session(FIBI, 20273, state.fibi, 330, '2025-12-04', '2026-12-02'), session(POALIM, 20267, state.poalim, 2, '2026-11-29', '2026-11-30'),
   { ...session('cccc0000-0000-4000-8000-000000000003', 20273, 'ready_for_review', 5, '2026-11-01', '2026-11-30'), kind: 'credit' }];
  else if (path === '/api/dashboard/summary') body = { incomeTotal: 0, expenseTotal: 0, balance: 0, creditTotal: 0, savingsMonthly: 0, dataVersion: 'v1', coverage: { state: 'none', from: null, to: null },
   bankReview: { pendingCount: 0, pendingPrincipal: 0, unresolvedCount: 0, needsAttention: 0 },
   bankMonth: { income: 0, spend: 0, financingCharged: 0, financingCredited: 0, financingNet: 0, debtReduction: 0, principal: 0, loanUnsplit: 0, loanDrawdown: 0, cardSettled: 0, unitemizedCard: 0, internalTransfer: 0, manualExcluded: 0, unresolvedTotal: 0, unresolvedCount: 0 },
   budget: { total: 0, used: 0, usedPercent: 0, overrunCount: 0 }, loans: { monthlyPayment: 0, monthlyInterest: 0, annualInterest: 0, totalBalance: 0, count: 0, unknownBalanceCount: 0, unknownInterestCount: 0 } };
  else if (path === '/api/dashboard/data-months') body = { months: [], combined: { firstDate: null, lastDate: null, latestMonth: null, monthCount: 0 }, credit: { firstDate: null, lastDate: null, latestMonth: null, monthCount: 0, latestPendingMonth: null } };
  // Shaped as the server sends them (DashboardInsights, Achievements, recent activity). `malformedInsights` sends a body
  // the panel cannot render, to prove that one broken widget leaves the rest of the home page standing.
  else if (path === '/api/dashboard/insights') body = state.malformedInsights ? [] : { healthScore: null, scoreComponents: [], scoreLabel: '', safePerDay: null, daysLeft: 28, projection: null, paceAlert: null, insights: [] };
  else if (path === '/api/dashboard/achievements') body = { streak: { months: 0, onTrackThisMonth: false, hasTarget: false, label: '' }, monthsTracked: 0, earnedCount: 0, badges: [] };
  else if (path === '/api/dashboard/recent-transactions') body = { expenses: [], incomes: [], credit: [] };
  else if (path === '/api/dashboard/charts') body = { trend: [], byCategory: [], creditByCategory: [], loanSplit: [] };
  else if (path === '/api/credit/wallet') { const w = { total: 0, previousTotal: null, delta: null, nextCharge: null, categories: [], transactions: [], financingTotal: 0 };
   body = { lastConfirmedImportAt: null, updatedAt: '2026-12-03T00:00:00Z', pendingCount: 0, cards: [], all: w, unassigned: w }; }
  else if (path === '/api/loans') body = { loans: [], summary: { activeCount: 0 }, totals: { totalBalance: 0, unknownBalanceCount: 0 } };
  else if (path === '/api/savings') body = { goals: [], summary: { savedTotal: 0 } };
  await route.fulfill({ json: body });
 });
}
const notice = (page: Page, id: string) => page.getByTestId(`pending-import-${id}`);

test('Each bank account shows its own statement awaiting approval, links straight to it, and does not ask for another upload', async ({ page }) => {
 await mock(page, { fibi: 'ready_for_review', poalim: 'ready_for_review' });
 await page.goto('/accounts?tab=bank');
 const fibi = page.locator('.bank-account-choice').filter({ hasText: 'בינלאומי' });
 await expect(fibi.getByTestId(`pending-import-${FIBI}`)).toContainText('330 תנועות · 04.12.2025–02.12.2026');
 await expect(fibi).toContainText('ממתין לאישור — התנועות עוד לא נוספו לחשבון');
 await expect(fibi.getByTestId(`pending-import-${POALIM}`)).toHaveCount(0);
 await expect(page.locator('.bank-account-choice').filter({ hasText: 'פועלים' }).getByTestId(`pending-import-${POALIM}`)).toContainText('2 תנועות');
 await expect(page.locator('[data-testid^=pending-import-cccc]')).toHaveCount(0);
 await expect(page.getByText('ואין צורך להעלות דוח נוסף')).toBeVisible();
 await expect(page.getByText('או להעלות דוח הכולל יתרה')).toHaveCount(0);
 await expect(page.getByText('השיוך לא מוסיף תנועות ולא קובע יתרות')).toBeVisible();
 await notice(page, FIBI).getByRole('link', { name: 'לאישור והוספת התנועות' }).click();
 await expect(page).toHaveURL(new RegExp(`/imports\\?session=${FIBI}`));
});

test('The home page leads with the bank statements awaiting approval, and a broken analysis widget fails alone', async ({ page }) => {
 await mock(page, { fibi: 'ready_for_review', poalim: 'review', malformedInsights: true });
 await page.goto('/?month=2026-12');
 const banner = page.locator('.home-pending-imports');
 await expect(banner).toContainText('2 דוחות בנק ממתינים לך');
 await expect(page.getByRole('alert').filter({ hasText: 'הניתוח לא הוצג' })).toBeVisible();
 await expect(banner).toBeVisible();
 await expect(page.getByRole('region', { name: 'היום' })).toBeVisible();
 await expect(notice(page, POALIM).getByRole('link', { name: 'לסיום הבדיקה' })).toHaveAttribute('href', `/imports?session=${POALIM}`);
 await notice(page, FIBI).getByRole('link', { name: 'לאישור והוספת התנועות' }).click();
 await expect(page).toHaveURL(new RegExp(`/imports\\?session=${FIBI}`));
});

test('A pending import stays on its account through review and disappears once completed, with the account refreshed', async ({ page }) => {
 const state = { fibi: 'ready_for_review', poalim: 'ready_for_review' };
 await mock(page, state);
 await page.goto('/accounts?tab=bank');
 await expect(notice(page, FIBI)).toContainText('ממתין לאישור');
 // The API layer dispatches this after every successful change, the import's commit and completion included.
 const changed = () => page.evaluate(() => window.dispatchEvent(new CustomEvent('money-jungle:changed', { detail: { domain: 'imports' } })));
 state.fibi = 'review';await changed();
 await expect(notice(page, FIBI)).toContainText('התנועות נוספו — נשאר לסמן שהבדיקה הסתיימה');
 state.fibi = 'completed';await changed();
 await expect(notice(page, FIBI)).toHaveCount(0);
 await expect(notice(page, POALIM)).toBeVisible();
 await expect(page.locator('.bank-account-choice').filter({ hasText: 'בינלאומי' })).toContainText('330 תנועות');
});
