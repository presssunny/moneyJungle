import { test, expect, type Page } from '@playwright/test';

// A card statement's rows are stored on commit but count only once she approves them on the card
// screen; the server refuses to finish before that (importSession.finish). The screens must say so.
const SESSION = '00000000-0000-4000-8000-0000000000c1';
const IMPORT_URL = `/imports?session=${SESSION}`;
type Options = { confirmed?: boolean; confirmFailures?: number; alreadyConfirmedOnRetry?: boolean; statusFailures?: number; confirmDelayMs?: number };

async function mockCredit(page: Page, options: Options = {}) {
 let confirmed = options.confirmed ?? false;let confirmFailures = options.confirmFailures ?? 0;let statusFailures = options.statusFailures ?? 0;
 let session = { id: SESSION, fileName: 'cal.xlsx', kind: 'credit', status: 'review', version: 3, answers: { kind: 'credit', cardId: 1 },
  preview: { rows: [], count: 3, total: 0, questions: [], warnings: [] }, result: { creditImportId: 8 } };
 const calls = { status: 0, confirm: 0, complete: 0 };
 const detail = () => ({ id: 8, fileName: 'cal.xlsx', importMonth: 7, importYear: 2026, status: confirmed ? 'confirmed' : 'pending', totalAmount: 0, totalTransactions: 3, createdAt: '2026-12-03T09:03:03Z', transactions: [], monthlyBreakdown: [] });
 const summary = { total: 0, previousTotal: null, delta: null, nextCharge: null, categories: [], transactions: [], financingTotal: 0 };
 await page.route('**/api/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname, method = req.method();let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/journey/home' || path === '/api/journey/status') body = { profile: { onboarding: 'completed' }, balances: [], cards: [], sources: [], issues: [], blockers: [], actions: [], actionCount: 0, coverageAcknowledged: false, events: [] };
  else if (path === '/api/loans') body = { loans: [], summary: { activeCount: 0 }, totals: { totalBalance: 0, unknownBalanceCount: 0 } };
  else if (path === '/api/bank/accounts') body = { accounts: [], totals: { totalBalance: 0, unknownBalanceCount: 0 } };
  else if (path === '/api/savings') body = { goals: [], summary: { savedTotal: 0 } };
  else if (path === '/api/dashboard/charts') body = { trend: [], byCategory: [], creditByCategory: [], loanSplit: [] };
  else if (path === '/api/credit/wallet') body = { lastConfirmedImportAt: null, updatedAt: '2026-12-03T00:00:00Z', pendingCount: confirmed ? 0 : 3, cards: [], all: summary, unassigned: summary };
  else if (path === '/api/credit/imports') body = [detail()];
  else if (path === '/api/credit/imports/8/confirm' && method === 'PATCH') {
   calls.confirm++;
   if (options.confirmDelayMs) await new Promise(resolve => setTimeout(resolve, options.confirmDelayMs));
   if (confirmFailures > 0) { confirmFailures--;return route.fulfill({ status: 500, json: { error: { message: 'השרת לא זמין כרגע' } } }); }
   if (confirmed || options.alreadyConfirmedOnRetry) { confirmed = true;return route.fulfill({ status: 400, json: { error: { message: 'הייבוא כבר אושר' } } }); }
   confirmed = true;body = detail();
  } else if (path === '/api/credit/imports/8') {
   calls.status++;
   if (statusFailures > 0) { statusFailures--;return route.fulfill({ status: 500, json: { error: { message: 'השרת לא זמין כרגע' } } }); }
   body = detail();
  } else if (path.endsWith('/complete')) {
   calls.complete++;
   if (!confirmed) return route.fulfill({ status: 409, json: { error: { message: 'יש לאשר את פירוט הכרטיס לפני הסיום' } } });
   session = { ...session, status: 'completed', version: session.version + 1 };body = session;
  } else if (path.endsWith('/rows')) body = { items: [], total: 3, pageSize: 50, pendingCount: 0, counts: { included: 3, duplicate: 0, pending: 0 }, editedCount: 0 };
  else if (path.includes('/imports/sessions/')) body = session;
  await route.fulfill({ json: body });
 });
 return calls;
}

const finish = (page: Page) => page.getByRole('button', { name: 'בדקתי — סיום' });
const approveLink = (page: Page) => page.getByRole('link', { name: 'לאישור פירוט הכרטיס' });
const approveButton = (page: Page) => page.getByRole('button', { name: /אישור הייבוא/ });
// The selected import's own mark, beside where its approval button was; the imports table and the summary card say it too.
const confirmedMark = (page: Page) => page.locator('.row-actions').getByText('מאושר ✓', { exact: true });

test('A pending card statement names its approval as the next step and cannot be finished', async ({ page }) => {
 const calls = await mockCredit(page);
 await page.goto(IMPORT_URL);
 await expect(page.getByRole('status').filter({ hasText: 'הצעד הבא: לאשר את פירוט הכרטיס' })).toBeVisible();
 await expect(approveLink(page)).toHaveAttribute('href', /tab=credit&importId=8/);
 await expect(finish(page)).toBeDisabled();
 // Coming back to the tab fires focus and visibilitychange together: one status read, not two.
 await page.waitForTimeout(1100); // past the gap that keeps a return from repeating the first read
 const before = calls.status;
 await page.evaluate(() => { window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange')); });
 await expect.poll(() => calls.status).toBe(before + 1);
 await page.waitForTimeout(300);expect(calls.status).toBe(before + 1);
 expect(calls.complete).toBe(0);
});

test('The approval link opens the card screen with its approval button in view and focused', async ({ page }) => {
 await mockCredit(page);
 await page.goto(IMPORT_URL);
 await approveLink(page).click();
 await expect(page).toHaveURL(/tab=credit&importId=8/);
 await expect(approveButton(page)).toBeVisible();
 await expect(approveButton(page)).toBeFocused();
});

test('Approving shows progress, sends one request however often it is clicked, then shows the confirmed state', async ({ page }) => {
 const calls = await mockCredit(page, { confirmDelayMs: 600 });
 await page.goto(`/accounts?tab=credit&importId=8&returnTo=${encodeURIComponent(IMPORT_URL)}`);
 await approveButton(page).click();
 await expect(page.getByRole('button', { name: 'מאשרים…' })).toBeDisabled();
 await page.getByRole('button', { name: 'מאשרים…' }).click({ force: true });
 await expect(confirmedMark(page)).toBeVisible();
 await expect(approveButton(page)).toHaveCount(0);
 await expect(page.getByRole('status').filter({ hasText: 'הפירוט אושר' })).toBeVisible();
 await expect(page.getByRole('link', { name: 'חזרה לסיום הייבוא' })).toHaveAttribute('href', IMPORT_URL);
 expect(calls.confirm).toBe(1);
});

test('A failed approval is shown and can be retried; an approval the server already holds reads as confirmed', async ({ page }) => {
 const calls = await mockCredit(page, { confirmFailures: 1, alreadyConfirmedOnRetry: true });
 await page.goto('/accounts?tab=credit&importId=8');
 await approveButton(page).click();
 await expect(page.getByRole('alert').filter({ hasText: 'השרת לא זמין כרגע' })).toBeVisible();
 await expect(approveButton(page)).toBeEnabled();
 await approveButton(page).click();
 await expect(confirmedMark(page)).toBeVisible();
 await expect(page.getByRole('status').filter({ hasText: 'הפירוט כבר אושר' })).toBeVisible();
 await expect(page.getByRole('alert').filter({ hasText: 'השרת לא זמין כרגע' })).toHaveCount(0);
 expect(calls.confirm).toBe(2);
});

test('Back on the import screen, the approved statement finishes without another upload', async ({ page }) => {
 const calls = await mockCredit(page);
 await page.goto(IMPORT_URL);
 await expect(finish(page)).toBeDisabled();
 await approveLink(page).click();
 await approveButton(page).click();
 await page.getByRole('link', { name: 'חזרה לסיום הייבוא' }).click();
 await expect(page.getByRole('status').filter({ hasText: 'פירוט הכרטיס אושר' })).toBeVisible();
 await expect(page.getByRole('link', { name: 'צפייה בעסקאות שנוספו' })).toBeVisible();
 await finish(page).click();
 await expect(page.getByText('הייבוא הושלם.')).toBeVisible();
 expect(calls.complete).toBe(1);
});

test('When the approval status cannot be read, finishing stays blocked until a retry reads it', async ({ page }) => {
 const calls = await mockCredit(page, { confirmed: true, statusFailures: 1 });
 await page.goto(IMPORT_URL);
 await expect(page.getByRole('alert').filter({ hasText: 'השרת לא זמין כרגע' })).toBeVisible();
 await expect(finish(page)).toBeDisabled();
 await page.getByRole('button', { name: 'בדיקה חוזרת' }).click();
 await expect(page.getByRole('status').filter({ hasText: 'פירוט הכרטיס אושר' })).toBeVisible();
 await expect(finish(page)).toBeEnabled();
 expect(calls.complete).toBe(0);
});
