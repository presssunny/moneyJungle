import { test, expect } from '@playwright/test';

// Synthetic: an income category is created in place, filters a whole date range, and is assigned only after she confirms.
test('Income categories are created inline, filter the chosen range, and are assigned only on her confirmation', async ({ page }) => {
 const calls: Array<{ method: string; path: string; query: string; body: unknown }> = [];
 let categories = [{ id: 9, name: 'בונוסים', type: 'income', userId: 1 }, { id: 3, name: 'דלק', type: 'expense', userId: null }];
 const sum = { count: 0, amount: 0 };
 await page.route('**/api/**', async route => {
  const req = route.request(), url = new URL(req.url()), path = url.pathname;
  calls.push({ method: req.method(), path, query: url.search, body: req.method() === 'POST' ? req.postDataJSON() : null });
  let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/categories' && req.method() === 'GET') body = categories;
  else if (path === '/api/categories' && req.method() === 'POST') { const created = { id: 78, name: 'עבודה צדדית', type: 'income', userId: 1 };categories = [...categories, created];body = created; }
  else if (path === '/api/categories/assign') body = { assigned: 1, rule: null };
  else if (path === '/api/bank/incoming') body = { scope: {}, availability: { months: [], years: [] }, totals: Object.fromEntries(['incomeVerified', 'incomeUnconfirmed', 'pending', 'financing', 'loan', 'transfer', 'reimbursement', 'excluded', 'other', 'incoming'].map(k => [k, sum])), completeness: { pending: sum, unconfirmed: sum, complete: true }, monthly: [], rows: [] };
  else if (path === '/api/incomes/ledger') body = { items: [{ id: 5, type: 'business', amount: 1200, description: 'לקוח', incomeDate: '2026-04-20', isRecurring: false, source: 'manual', categoryId: null, category: null }],
   page: 1, pageSize: 50, filteredCount: 1, filteredTotal: 1200, range: { kind: 'range', from: '2026-04-01', to: '2026-12-03' }, byType: [], monthTotal: 0, monthCount: 0, recurringCount: 0 };
  await route.fulfill({ json: body });
 });
 // Wait for the ledger's own request: on a cold Vite server the lazy page's modules can take longer than one expect timeout.
 const ledgerLoaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/incomes/ledger', { timeout: 30000 });
 await page.goto('/incomes?month=2026-12&from=2026-04-01&to=2026-12-03');
 await ledgerLoaded;
 const filter = page.getByLabel('סינון לפי קטגוריית הכנסה');
 await expect(filter.locator('option')).toHaveText(['כל הקטגוריות', 'ללא קטגוריה', 'בונוסים']); // income categories only
 await filter.selectOption('9');
 await expect.poll(() => calls.filter(c => c.path === '/api/incomes/ledger').at(-1)?.query ?? '').toMatch(/category=9.*from=2026-04-01|from=2026-04-01.*category=9/);

 await page.getByLabel(/בחירת לקוח/).check();
 const bar = page.getByRole('region', { name: 'שיוך הנבחרים לקטגוריה' });
 await bar.getByLabel('שיוך לקטגוריה').selectOption('__new');
 await bar.getByLabel('שם הקטגוריה החדשה').fill('עבודה צדדית');
 await bar.getByRole('button', { name: 'יצירה' }).click();
 await expect.poll(() => calls.find(c => c.path === '/api/categories' && c.method === 'POST')?.body).toEqual({ name: 'עבודה צדדית', type: 'income' });
 await expect(bar.getByLabel('שיוך לקטגוריה')).toHaveValue('78');
 await bar.getByRole('button', { name: /שיוך 1 נבחרים/ }).click();
 expect(calls.filter(c => c.path === '/api/categories/assign')).toEqual([]); // asked first, nothing sent
 await page.getByRole('dialog').getByRole('button', { name: 'לשייך' }).click();
 await expect.poll(() => calls.find(c => c.path === '/api/categories/assign')?.body).toEqual({ items: [{ source: 'income', id: 5 }], categoryId: 78, confirm: true });
});
