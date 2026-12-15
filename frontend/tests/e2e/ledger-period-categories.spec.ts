import { test, expect } from '@playwright/test';

// Synthetic: a date range is the period she sees, a category is created in place, and rows move only after she confirms.
test('A date range replaces the month, and a new category is created and assigned only on her confirmation', async ({ page }) => {
 const calls: Array<{ method: string; path: string; query: string; body: unknown }> = [];
 let categories = [{ id: 3, name: 'דלק', type: 'expense', userId: null }];
 await page.route('**/api/**', async route => {
  const req = route.request(), url = new URL(req.url()), path = url.pathname;
  calls.push({ method: req.method(), path, query: url.search, body: req.method() === 'POST' ? req.postDataJSON() : null });
  let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/categories' && req.method() === 'GET') body = categories;
  else if (path === '/api/categories' && req.method() === 'POST') { const created = { id: 77, name: 'רכב', type: 'expense', userId: 1 };categories = [...categories, created];body = created; }
  else if (path === '/api/categories/assign/preview') {
   // The preview answers the request it was given; its fingerprint names that request, so the apply must carry this one.
   const b = req.postDataJSON() as { scope: string; categoryId: number | null };
   const rules = (b.scope === 'future' || b.scope === 'all') && b.categoryId ? [{ keyword: 'פז' }] : [];
   body = { scope: b.scope, categoryId: b.categoryId, categoryName: b.categoryId ? 'רכב' : 'ללא קטגוריה', fingerprint: `${b.scope}:${b.categoryId}`.padEnd(64, '0'),
    merchants: [{ key: 'פז', name: 'פז' }], selected: { count: 1, amount: 200 }, applies: { count: 1, amount: 200 }, unchanged: 0, ineligible: [],
    historical: { count: 0, amount: 0, bySource: {}, byYear: {} }, manual: { count: 0, amount: 0, included: false, rows: [] },
    rules: { create: rules, update: [], conflicts: [] }, aliasSuggestions: [] };
  }
  else if (path === '/api/categories/assign') body = { batchId: '00000000-0000-4000-8000-000000000001', assigned: 1, skipped: 0, rules: { created: 0, updated: 0 }, rule: null };
  else if (path === '/api/expenses/ledger') {
   const range = url.searchParams.get('from') ? { kind: 'range', from: url.searchParams.get('from'), to: url.searchParams.get('to') } : { kind: 'month', from: '2026-12-01', to: '2026-12-31' };
   body = { items: [{ id: 41, source: 'credit', businessName: 'פז', amount: 200, expenseDate: '2026-04-10', categoryId: null, category: null }], page: 1, pageSize: 50, filteredCount: 1, filteredTotal: 200, range, monthTotal: 0, monthCount: 0 };
  }
  await route.fulfill({ json: body });
 });
 // Wait for the ledger's own request: on a cold Vite server the lazy page's modules can take longer than one expect timeout.
 const ledgerLoaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/expenses/ledger', { timeout: 30000 });
 await page.goto('/transactions?month=2026-12&from=2026-04-01&to=2026-12-03');
 await ledgerLoaded;
 await expect(page.getByRole('status').filter({ hasText: 'תקופה:' })).toContainText('1 תנועות');
 await expect(page.getByRole('status').filter({ hasText: 'תקופה:' })).toContainText(/01.04.2026/);
 expect(calls.find(c => c.path === '/api/expenses/ledger')?.query).toContain('from=2026-04-01');
 await expect(page.getByLabel('תקופה')).toHaveValue('range');

 await page.getByLabel(/בחירת פז/).check();
 const bar = page.getByRole('region', { name: 'שיוך הנבחרים לקטגוריה' });
 await bar.getByRole('button', { name: 'שיוך 1 נבחרים לקטגוריה…' }).click();
 const dialog = page.getByRole('dialog', { name: 'שיוך לקטגוריה' });
 await dialog.getByLabel('קטגוריה', { exact: true }).selectOption('__new');
 await dialog.getByLabel('שם הקטגוריה החדשה').fill('רכב');
 await dialog.getByRole('button', { name: 'יצירה' }).click();
 await expect(dialog.getByLabel('קטגוריה', { exact: true })).toHaveValue('77');
 await dialog.getByRole('radio', { name: /רק התנועות שנבחרו/ }).check();
 await expect(dialog.getByRole('button', { name: 'לאשר ולשייך 1 תנועות' })).toBeEnabled();
 await expect.poll(() => calls.filter(c => c.path === '/api/categories/assign/preview').at(-1)?.body).toEqual({ items: [{ source: 'credit', id: 41 }], categoryId: 77, scope: 'selected', aliases: [], overrideManual: false });
 expect(calls.filter(c => c.path === '/api/categories/assign')).toEqual([]); // previewed first, nothing applied
 await dialog.getByRole('button', { name: 'לאשר ולשייך 1 תנועות' }).click();
 await expect.poll(() => calls.find(c => c.path === '/api/categories/assign')?.body).toEqual({ items: [{ source: 'credit', id: 41 }], categoryId: 77, scope: 'selected', aliases: [], overrideManual: false, confirm: true, fingerprint: 'selected:77'.padEnd(64, '0') });
 await expect(bar).toContainText('שויכו 1 תנועות');
 await expect.poll(() => calls.filter(c => c.path === '/api/categories' && c.method === 'GET').length).toBeGreaterThan(1); // lookups refreshed
});
