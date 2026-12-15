import { test, expect, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { writeFileSync } from 'node:fs';

// UX1 + UX1b, synthetic only (every /api request is answered here; nothing reaches a server or a database).
const THEMES = ['light', 'dark-luxury', 'forest', 'neon-purple', 'ocean', 'red-cyan', 'rose-gold', 'sunset'];
const range = { kind: 'month', from: '2026-12-01', to: '2026-12-31' };
const row = (id: number, name: string, amount: number, date: string, source = 'manual', categoryId: number | null = 3) =>
 ({ id, source, businessName: name, description: null, amount, expenseDate: date, isRecurring: false, categoryId, category: categoryId ? { id: categoryId, name: 'דלק', type: 'expense', userId: null } : null, paymentMethodId: null });
const ITEMS = [row(1, 'פז אונליין', 245.9, '2026-12-03'), row(2, 'שופרסל דיל', 1320.4, '2026-12-02', 'credit', null), row(3, 'החזר ביטוח', -180, '2026-12-01', 'bank_import'), row(4, 'קפה חדש', 18, '2026-12-01', 'credit', null)];

async function mock(page: Page, theme = 'light') {
 const ledgerQueries: string[] = [];
 await page.route('**/api/**', async route => {
  const url = new URL(route.request().url()), path = url.pathname;
  let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme, currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/categories') body = [{ id: 3, name: 'דלק', type: 'expense', userId: null }, { id: 9, name: 'בונוסים', type: 'income', userId: 1 }];
  else if (path === '/api/expenses/ledger') {
   ledgerQueries.push(url.search);
   const uncat = url.searchParams.get('uncat') === '1';
   const items = uncat ? ITEMS.filter(r => r.categoryId === null) : ITEMS;
   body = { items, page: 1, pageSize: 50, filteredCount: items.length, filteredTotal: items.reduce((s, r) => s + r.amount, 0), range, monthTotal: 1404.3, monthCount: 4 };
  } else if (path === '/api/categories/assign/preview') {
   const b = route.request().postDataJSON() as { scope: string; categoryId: number | null };
   body = { scope: b.scope, categoryId: b.categoryId, categoryName: b.categoryId ? 'דלק' : 'ללא קטגוריה', fingerprint: `${b.scope}:${b.categoryId}`.padEnd(64, '0'),
    merchants: [{ key: 'שופרסל', name: 'שופרסל דיל' }], selected: { count: 1, amount: 1320.4 }, applies: { count: 1, amount: 1320.4 }, unchanged: 0, ineligible: [],
    historical: { count: 0, amount: 0, bySource: {}, byYear: {} }, manual: { count: 0, amount: 0, included: false, rows: [] }, rules: { create: [], update: [], conflicts: [] }, aliasSuggestions: [] };
  } else if (path === '/api/incomes/ledger') body = { items: [], page: 1, pageSize: 50, filteredCount: 0, filteredTotal: 0, range, monthTotal: 0, monthCount: 0, byType: [], recurringCount: 0 };
  await route.fulfill({ json: body });
 });
 return { ledgerQueries };
}
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/${info.project.name}-${name}.png` : info.outputPath(`${name}.png`), fullPage: true });
async function openLedger(page: Page, query = '') {
 const loaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/expenses/ledger', { timeout: 30000 });
 await page.goto(`/transactions?tab=expenses&month=2026-12${query}`);
 await loaded;
 await expect(page.getByText('שופרסל דיל')).toBeVisible();
}

test('UX1 showcase: the ledger in every theme — screenshots, axe findings recorded, no horizontal scroll', async ({ page }, info) => {
 test.setTimeout(180000);
 const findings: Record<string, Array<{ id: string; impact: string | null; nodes: number }>> = {};
 for (const theme of THEMES) {
  await page.unrouteAll();
  await mock(page, theme);
  await openLedger(page);
  await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
  await page.getByLabel(/^בחירת שופרסל דיל/).check();
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  findings[theme] = audit.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => ({ id: v.id, impact: v.impact ?? null, nodes: v.nodes.length }));
  if (theme === 'light' || theme === 'dark-luxury' || theme === 'neon-purple') await shot(page, info, `ledger-${theme}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 }
 writeFileSync(info.outputPath('axe.json'), JSON.stringify(findings, null, 1));
 if (process.env.SHOT_DIR) writeFileSync(`${process.env.SHOT_DIR}/${info.project.name}-axe.json`, JSON.stringify(findings, null, 1));
 if (process.env.UX1_STRICT === '1') for (const [theme, list] of Object.entries(findings)) expect(list, theme).toEqual([]);
});

test('UX1b: the selection is cleared when the filter changes, and the bulk dialog is a page-level dialog above the navigation', async ({ page }, info) => {
 await mock(page);
 await openLedger(page);
 await page.getByLabel(/^בחירת שופרסל דיל/).check();
 await page.getByLabel(/^בחירת פז אונליין/).check();
 const bar = page.getByRole('region', { name: 'שיוך הנבחרים לקטגוריה' });
 await expect(bar).toContainText('2 נבחרו');
 // A filter change shows other rows: nothing hidden may stay selected.
 await page.getByRole('button', { name: 'לא מסווגות', exact: true }).click();
 await expect(page.getByText('פז אונליין')).toHaveCount(0);
 await expect(page.getByLabel(/^בחירת שופרסל דיל/)).not.toBeChecked();
 await expect(bar.getByText(/נבחרו/)).toHaveCount(0);
 // Back to all rows: the earlier selection does not come back.
 await page.getByRole('button', { name: 'לא מסווגות', exact: true }).click();
 await expect(page.getByText('פז אונליין')).toBeVisible();
 await expect(page.getByLabel(/^בחירת פז אונליין/)).not.toBeChecked();
 // The dialog is not rendered inside the sticky bar, and it is reachable on a phone (not under the bottom navigation).
 await page.getByLabel(/^בחירת שופרסל דיל/).check();
 await bar.getByRole('button', { name: /^שיוך 1 נבחרים לקטגוריה/ }).click();
 const dialog = page.getByRole('dialog');
 await expect(dialog).toBeVisible();
 expect(await dialog.evaluate(d => !!d.closest('.bulk-category-bar'))).toBe(false);
 const covered = await dialog.evaluate(d => {
  const nav = document.querySelector('.bottom-nav'); if (!nav || getComputedStyle(nav).visibility === 'hidden') return false;
  const a = d.getBoundingClientRect(), b = nav.getBoundingClientRect(); return a.bottom > b.top && a.top < b.bottom;
 });
 expect(covered).toBe(false);
 await shot(page, info, 'ux1b-dialog');
 await page.keyboard.press('Escape');
 await expect(dialog).toHaveCount(0);
 await expect(bar.getByRole('button', { name: /^שיוך 1 נבחרים לקטגוריה/ })).toBeFocused();
});

test('Privacy mode hides every ledger amount from the page itself, survives a reload, and turns off again', async ({ page }) => {
 await mock(page);
 await openLedger(page);
 const toggle = page.getByRole('button', { name: 'הסתרת סכומים' });
 const html = () => page.evaluate(() => document.body.innerHTML);
 expect(await html()).toContain('1,320.4');
 await expect(toggle).toHaveAttribute('aria-pressed', 'false');
 await toggle.click();
 await expect(toggle).toHaveAttribute('aria-pressed', 'true');
 await expect(page.getByText('שופרסל דיל')).toBeVisible();
 for (const amount of ['1,320.4', '245.9', '1,404', '180']) expect(await html()).not.toContain(amount); // not blurred: absent
 await page.reload();
 await expect(page.getByText('שופרסל דיל')).toBeVisible();
 await expect(page.getByRole('button', { name: 'הסתרת סכומים' })).toHaveAttribute('aria-pressed', 'true');
 expect(await html()).not.toContain('1,320.4');
 await page.getByRole('button', { name: 'הסתרת סכומים' }).click();
 await expect(page.getByText(/1,320\.4/).first()).toBeVisible();
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 // The header's new toggle must not push a 320px phone into horizontal scroll (QA UX1).
 await page.setViewportSize({ width: 320, height: 700 });
 await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
