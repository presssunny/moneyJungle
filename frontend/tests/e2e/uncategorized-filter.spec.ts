import { test, expect, type Page } from '@playwright/test';

// Synthetic: the uncategorized filter is one click away on both ledgers and never sent together with a category.
// The URL is checked for every switch: sharedGet answers a repeated query from its cache, so not every switch reaches the network.
const search = (page: Page) => new URL(page.url()).searchParams;
async function mockApi(page: Page) {
 const queries: Record<string, string[]> = { '/api/expenses/ledger': [], '/api/incomes/ledger': [] };
 const categories = [{ id: 3, name: 'דלק', type: 'expense', userId: null }, { id: 9, name: 'בונוסים', type: 'income', userId: 1 }];
 const ledger = { page: 1, pageSize: 50, filteredCount: 0, filteredTotal: 0, range: { kind: 'month', from: '2026-12-01', to: '2026-12-31' }, monthTotal: 0, monthCount: 1 };
 await page.route('**/api/**', async route => {
  const url = new URL(route.request().url()), path = url.pathname;
  queries[path]?.push(url.search);
  let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/categories') body = categories;
  else if (path === '/api/expenses/ledger') body = { ...ledger, items: [] };
  else if (path === '/api/incomes/ledger') body = { ...ledger, items: [], byType: [], recurringCount: 0 };
  await route.fulfill({ json: body });
 });
 const last = (path: string) => queries[path].at(-1) ?? '';
 return { last };
}

test('Expenses: the uncategorized filter is visible, and it and a category replace each other', async ({ page }) => {
 const api = await mockApi(page);
 const loaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/expenses/ledger', { timeout: 30000 });
 await page.goto('/transactions?tab=expenses&month=2026-12&category=3');
 await loaded;
 const toggle = page.getByRole('button', { name: 'לא מסווגות', exact: true });
 const category = page.getByLabel('סינון לפי קטגוריה');
 await expect(toggle).toBeVisible(); // no "עוד מסננים" needed
 await expect(toggle).toHaveAttribute('aria-pressed', 'false');
 await expect(category.locator('option')).toHaveText(['כל הקטגוריות', 'ללא קטגוריה', 'דלק']);

 await toggle.click();
 await expect(toggle).toHaveAttribute('aria-pressed', 'true');
 await expect(category).toHaveValue('none');
 await expect.poll(() => api.last('/api/expenses/ledger')).toContain('uncat=1');
 expect(api.last('/api/expenses/ledger')).not.toContain('category=');
 await expect(page.getByRole('button', { name: 'הסרת מסנן לא מסווגות' })).toBeVisible();

 await category.selectOption('3');
 await expect(toggle).toHaveAttribute('aria-pressed', 'false');
 await expect.poll(() => search(page).get('category')).toBe('3');
 expect(search(page).has('uncat')).toBe(false);

 await category.selectOption('none');
 await expect(toggle).toHaveAttribute('aria-pressed', 'true');
 await expect.poll(() => search(page).get('uncat')).toBe('1');
 expect(search(page).has('category')).toBe(false);
});

test('Incomes: the uncategorized filter reaches the server through the existing uncat parameter', async ({ page }) => {
 const api = await mockApi(page);
 const loaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/incomes/ledger', { timeout: 30000 });
 await page.goto('/transactions?tab=incomes&month=2026-12');
 await loaded;
 const category = page.getByLabel('סינון לפי קטגוריית הכנסה');
 await expect(category.locator('option')).toHaveText(['כל הקטגוריות', 'ללא קטגוריה', 'בונוסים']);
 await page.getByRole('button', { name: 'לא מסווגות', exact: true }).click();
 await expect(category).toHaveValue('none');
 await expect.poll(() => api.last('/api/incomes/ledger')).toContain('uncat=1');
 await category.selectOption('');
 await expect.poll(() => search(page).has('uncat')).toBe(false);
 await expect(page.getByRole('button', { name: 'לא מסווגות', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('An old link with both filters shows only what the server applies, and a period choice clears the date range', async ({ page }) => {
 const api = await mockApi(page);
 const loaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/expenses/ledger', { timeout: 30000 });
 await page.goto('/transactions?tab=expenses&month=2026-12&category=3&uncat=1&from=2026-04-01&to=2026-12-03');
 await loaded;
 await expect(page.getByLabel('סינון לפי קטגוריה')).toHaveValue('none');
 const chips = page.getByLabel('מסננים פעילים');
 await expect(chips.getByRole('button', { name: 'הסרת מסנן לא מסווגות' })).toBeVisible();
 await expect(chips.getByRole('button', { name: 'הסרת מסנן דלק' })).toHaveCount(0);
 await page.getByLabel('תקופה').selectOption('month');
 await expect(page.getByLabel('תקופה')).toHaveValue('month');
 await expect.poll(() => api.last('/api/expenses/ledger')).not.toContain('from=');
 expect(search(page).has('from') || search(page).has('to')).toBe(false);
});
