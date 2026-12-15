import { test, expect, type Page } from '@playwright/test';

// The server's per-month record counts (GET /dashboard/data-months) decide what an empty-looking month means:
// nothing imported, a genuine 0 ₪, card financing only, or a statement still waiting for approval.
const SESSION = '00000000-0000-4000-8000-0000000000d1';
const empty = { spendingCount: 0, spendingTotal: 0, financingCount: 0, pendingCount: 0 };
const month = (monthKey: string, credit: Partial<typeof empty> = {}, incomeCount = 0) => ({ monthKey, incomeCount, expenseCount: 0, bankCount: 0, credit: { ...empty, ...credit } });
const availability = {
 months: [month('2026-05', { spendingCount: 10, spendingTotal: 900 }, 1), month('2026-07', { spendingCount: 2, spendingTotal: 0 }), month('2026-08', { financingCount: 3 }), month('2026-09', { pendingCount: 4 })],
 combined: { firstDate: '2026-05-02', lastDate: '2026-08-20', latestMonth: '2026-08', monthCount: 3 },
 credit: { firstDate: '2026-05-02', lastDate: '2026-08-20', latestMonth: '2026-08', monthCount: 3, latestPendingMonth: '2026-09' },
};
const summary = { incomeTotal: 0, expenseTotal: 0, balance: 0, creditTotal: 0, dataVersion: 'v1', coverage: { state: 'none', from: null, to: null },
 bankReview: { pendingCount: 0, pendingPrincipal: 0, unresolvedCount: 0, needsAttention: 0 },
 bankMonth: { debtReduction: 0, cardSettled: 0, internalTransfer: 0, loanDrawdown: 0, financingNet: 0, unitemizedCard: 0, unresolvedCount: 0 },
 savingsMonthly: 0, budget: { total: 0, used: 0, usedPercent: 0, overrunCount: 0 } };
// The home screen's own status, shaped as in journey.spec (a reviewed picture with nothing pending).
const home = { picture: { stage: 'reviewed', inventoryKnown: true, hasUsefulData: true, sufficient: true, requiredGaps: [], situation: { bankAccounts: 0, creditCards: 1, loans: 0, cashActivity: false }, next: null, actions: [], sources: [], capabilities: [], areas: [] },
 today: '2026-12-03', end: '2026-12-31', dataVersion: 'a'.repeat(64), profile: { onboarding: 'completed', scope: { accountsListed: true, cardsListed: true, commitmentsListed: true, manualOnly: false }, cashBuffer: '0', essentialReserve: '0', savedReserve: '0' },
 sources: [], balances: [], cards: [], events: [], issues: [], blockers: [], coverageAcknowledged: true, actions: [], actionCount: 0, upcoming: [],
 allowance: { amount: null, shortfall: null, state: 'unavailable', cash: 0, reserves: 0, essentialReserve: 0, formula: 'יתרה פחות התחייבויות', assumptions: [] } };
const wallet = { total: 0, previousTotal: null, delta: null, nextCharge: null, categories: [], transactions: [], financingTotal: 0 };
const detail = { id: 8, fileName: 'cal.xlsx', importMonth: 7, importYear: 2026, status: 'confirmed', totalAmount: 1200, totalTransactions: 12, createdAt: '2026-12-03T09:00:00Z',
 firstBillingDate: '2026-05-02T00:00:00.000Z', lastBillingDate: '2026-08-20T00:00:00.000Z', transactions: [],
 monthlyBreakdown: [{ monthKey: '2026-07', count: 2, total: 300 }, { monthKey: '2026-05', count: 10, total: 900 }] };

async function mock(page: Page) {
 await page.route('**/api/**', async route => {
  const path = new URL(route.request().url()).pathname;let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/journey/home' || path === '/api/journey/status') body = home;
  else if (path === '/api/dashboard/data-months') body = availability;
  else if (path === '/api/dashboard/summary') body = summary;
  else if (path === '/api/dashboard/charts') body = { trend: [], byCategory: [], creditByCategory: [], loanSplit: [] };
  else if (path === '/api/loans') body = { loans: [], summary: { activeCount: 0 }, totals: { totalBalance: 0, unknownBalanceCount: 0 } };
  else if (path === '/api/bank/accounts') body = { accounts: [], totals: { totalBalance: 0, unknownBalanceCount: 0 } };
  else if (path === '/api/savings') body = { goals: [], summary: { savedTotal: 0 } };
  else if (path === '/api/credit/wallet') body = { lastConfirmedImportAt: null, updatedAt: '2026-12-03T00:00:00Z', pendingCount: 0, cards: [], all: wallet, unassigned: wallet };
  else if (path === '/api/credit/imports') body = [detail];
  else if (path === '/api/credit/imports/8') body = detail;
  else if (path.endsWith('/rows')) body = { items: [], total: 12, pageSize: 50, pendingCount: 0, counts: { included: 12, duplicate: 0, pending: 0 }, editedCount: 0 };
  else if (path.includes('/imports/sessions/')) body = { id: SESSION, fileName: 'cal.xlsx', kind: 'credit', status: 'completed', version: 5, answers: { kind: 'credit', cardId: 1 },
   preview: { rows: [], count: 12, total: 1200, questions: [], warnings: [] }, result: { creditImportId: 8 } };
  await route.fulfill({ json: body });
 });
}
const notice = (page: Page, scope: 'combined' | 'credit') => page.getByTestId(`month-data-notice-${scope}`);

test('A month with no imported records says so, keeps the chosen month, and offers the latest month with data', async ({ page }) => {
 await mock(page);
 await page.goto('/?month=2026-12');
 await expect(notice(page, 'combined')).toContainText('לדצמבר 2026 לא יובאו נתונים');
 await expect(notice(page, 'combined')).toContainText('מאי 2026, יולי 2026, אוגוסט 2026');
 await expect(notice(page, 'combined')).toContainText('לא הוכחה שאין חודשים חסרים');
 await page.waitForTimeout(300);
 expect(new URL(page.url()).searchParams.get('month')).toBe('2026-12');
 await notice(page, 'combined').getByRole('button', { name: /מעבר לאוגוסט 2026/ }).click();
 await expect(page).toHaveURL(/month=2026-08/);
 // August holds only card financing in this data: no longer "missing", and said as such.
 await expect(notice(page, 'combined')).toContainText('רק תנועות מימון או הלוואה (3)');
 await expect(notice(page, 'combined')).not.toContainText('לא יובאו נתונים');
});

test('A month whose records net to 0 ₪ shows its figures without a missing-data notice', async ({ page }) => {
 await mock(page);
 await page.goto('/?month=2026-07');
 await expect(page.getByText('הוצאות רשומות')).toBeVisible();
 await expect(notice(page, 'combined')).toHaveCount(0);
});

test('The card screen tells financing-only and unapproved months apart from missing ones', async ({ page }) => {
 await mock(page);
 await page.goto('/accounts?tab=credit&month=2026-08');
 await expect(notice(page, 'credit')).toContainText('רק תנועות מימון או הלוואה (3)');
 await expect(notice(page, 'credit').getByRole('button')).toHaveCount(0);
 await page.goto('/accounts?tab=credit&month=2026-09');
 await expect(notice(page, 'credit')).toContainText('4 עסקאות כרטיס בחודש הזה הן מפירוט שעוד לא אושר');
 await expect(notice(page, 'credit')).toContainText('לספטמבר 2026 לא יובאו נתונים בכרטיסי האשראי');
});

test('A finished card import lists its months from the server, also after a refresh', async ({ page }) => {
 await mock(page);
 await page.goto(`/imports?session=${SESSION}`);
 const months = page.getByRole('region', { name: 'החודשים שבפירוט' });
 await expect(months).toContainText('הפירוט כולל רכישות');
 await expect(months.getByRole('link', { name: 'יולי 2026', exact: true })).toHaveAttribute('href', /importId=8&month=2026-07/);
 await page.reload();
 await expect(months.getByRole('link', { name: /מעבר ליולי 2026/ })).toHaveAttribute('href', /month=2026-07/);
 await expect(months).toContainText('מימון והלוואה מחברת האשראי אינם כלולים');
});

test('After an import changes data, the dashboard reloads its month figures and data availability', async ({ page }) => {
 await mock(page);
 const calls = { months: 0, summary: 0 };
 page.on('request', r => { const p = new URL(r.url()).pathname;if (p === '/api/dashboard/data-months') calls.months++;if (p === '/api/dashboard/summary') calls.summary++; });
 await page.goto('/?month=2026-12');
 await expect(page.getByTestId('month-data-notice-combined')).toBeVisible();
 const before = { ...calls };
 // The API layer dispatches this event after every successful change (an import commit included).
 await page.evaluate(() => window.dispatchEvent(new CustomEvent('money-jungle:changed', { detail: { domain: 'imports' } })));
 await expect.poll(() => calls.months).toBeGreaterThan(before.months);
 await expect.poll(() => calls.summary).toBeGreaterThan(before.summary);
});
