import { test, expect } from '@playwright/test';

// Synthetic: money out whose purpose is unproven shows as pending, with its own bank wording and date, and is classified only after she confirms.
test('Pending outgoing rows are shown with their bank description and classified only on her confirmation', async ({ page }) => {
 const calls: Array<{ method: string; path: string; query: string; body: unknown }> = [];
 const sum = (count: number, amount: number) => ({ count, amount });
 const zero = sum(0, 0);
 await page.route('**/api/**', async route => {
  const req = route.request(), url = new URL(req.url()), path = url.pathname;
  calls.push({ method: req.method(), path, query: url.search, body: req.method() === 'POST' ? req.postDataJSON() : null });
  let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/expenses/ledger') body = { items: [], page: 1, pageSize: 50, filteredCount: 0, filteredTotal: 0, range: { kind: 'month', from: '2026-11-01', to: '2026-11-30' }, monthTotal: 0, monthCount: 0 };
  else if (path === '/api/bank/outgoing/classify') body = { classified: 1, changed: 1 };
  else if (path === '/api/bank/outgoing') body = {
   scope: { month: '2026-11' }, availability: { months: ['2026-11'], years: [2026], accounts: [{ id: 4, name: 'בנק בדיקה · עו"ש' }] },
   totals: { spending: sum(1, 200), cash: zero, transfer: zero, pending: sum(1, 1000), savings: zero, loan: zero, financing: zero, card: sum(1, 900), internal: zero, excluded: zero, outgoing: sum(3, 2100) },
   rows: [
    { id: 11, date: '2026-11-03', amount: 1000, description: 'העברה לדני', account: 'בנק בדיקה · עו"ש', accountId: 4, lineKind: 'standard', resolution: 'outgoing_review', bucket: 'pending', classifiable: true,
     suggestion: { classification: 'transfer_out', proven: false, reason: 'העברה — לא ידוע למי ולמה', label: 'העברה לאחרים' }, decision: null, history: 0, expenseId: null, categoryId: null, cash: null },
    { id: 12, date: '2026-11-10', amount: 900, description: 'כרטיסי אשראי לי', account: 'בנק בדיקה · עו"ש', accountId: 4, lineKind: 'credit_card_payment', resolution: 'credit_card_unitemized', bucket: 'card', classifiable: false,
     suggestion: { classification: 'expense', proven: true, reason: '', label: 'הוצאה' }, decision: null, history: 0, expenseId: 70, categoryId: null, cash: null },
   ], manualExpenses: [] };
  await route.fulfill({ json: body });
 });
 const loaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/bank/outgoing', { timeout: 30000 });
 await page.goto('/transactions?month=2026-11');
 await loaded;
 const panel = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'כל הכסף שיצא מהבנק' }) });
 await expect(panel.getByRole('status').filter({ hasText: 'ממתינים לסיווג' })).toContainText('1 תשלומים');
 await expect(panel.getByText('העברה לדני')).toBeVisible();
 await expect(panel.getByRole('cell', { name: /03.11.2026/ })).toBeVisible(); // the bank's own date
 await expect(panel.getByLabel(/בחירת כרטיסי אשראי לי/)).toHaveCount(0); // card bills are reconciled elsewhere

 await panel.getByLabel(/בחירת העברה לדני/).check();
 await panel.getByLabel('לסווג את הנבחרים כ־').selectOption('gift');
 await panel.getByRole('button', { name: /סיווג 1 נבחרים/ }).click();
 expect(calls.filter(c => c.path === '/api/bank/outgoing/classify')).toEqual([]); // asked first, nothing sent
 await page.getByRole('dialog').getByRole('button', { name: 'לסווג' }).click();
 await expect.poll(() => calls.find(c => c.path === '/api/bank/outgoing/classify')?.body).toEqual({ ids: [11], classification: 'gift', confirm: true });
});
