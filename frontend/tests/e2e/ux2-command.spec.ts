import { test, expect, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { writeFileSync } from 'node:fs';
import { mockWorld } from './fixtures/ux2World';

// UX2–UX4 against the synthetic world only (every /api call answered in the browser; non-GET refused).
const THEMES = ['light', 'dark-luxury', 'forest', 'neon-purple', 'ocean', 'red-cyan', 'rose-gold', 'sunset'];
const ZERO_AMOUNT = /(?<![\d,.])0[\s ‏‎]*₪|₪[\s ‏‎]*0(?![\d,.])/;
const SCREENS = [['dashboard', '/'], ['calendar', '/commitments?tab=calendar'], ['wallet', '/accounts?tab=credit']] as const;
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/${info.project.name}-${name}.png` : info.outputPath(`${name}.png`), fullPage: true });
const noWrites = (asked: string[]) => expect(asked.filter(a => !a.startsWith('GET ')).filter(a => !a.includes('/gate/session'))).toEqual([]);

test('UX2 calendar: server today, 7/14/30-day horizon across months, estimates named, unknown never zero, income apart', async ({ page }) => {
 const asked = await mockWorld(page);
 await page.goto('/commitments?tab=calendar');
 const horizon = page.getByRole('region', { name: 'הקרוב' });
 await expect(horizon).toContainText('ויזה 2349', { timeout: 30000 });
 await page.getByRole('radiogroup', { name: 'טווח הימים הקרובים' }).getByRole('radio', { name: '7 ימים' }).click();
 await expect(horizon).toContainText('שכר דירה'); // 18/12 is within 7 days of the server's 12/12
 await expect(horizon).not.toContainText('חידוש רישיון'); // 22/12 is not
 await page.getByRole('radiogroup', { name: 'טווח הימים הקרובים' }).getByRole('radio', { name: /30/ }).click();
 await expect(horizon).toContainText('חידוש רישיון');
 await expect(horizon.getByText('הלוואה 108').first()).toBeVisible(); // 10/01/2027: the 30-day view crosses into next month
 const card = page.locator('.calendar-event').filter({ hasText: 'ויזה 2349' });
 await expect(card).toContainText('הערכה לפי חיובי הכרטיס');
 await expect(card).not.toContainText('מאומת');
 await expect(page.locator('.calendar-event').filter({ hasText: 'חידוש רישיון' })).toContainText('לא ידוע');
 await expect(page.getByRole('list', { name: 'הכנסה צפויה' }).first()).toContainText('משכורת');
 expect(await page.locator('.calendar-event').allInnerTexts()).not.toContainEqual(expect.stringMatching(ZERO_AMOUNT));
 if (await page.locator('[aria-current="date"]').count()) await expect(page.locator('[aria-current="date"]').first()).toContainText('12');
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 noWrites(asked);
});

test('UX3 wallet: identity warnings without inference, next debit is an estimate or unknown, never "paid"', async ({ page }) => {
 const asked = await mockWorld(page);
 await page.goto('/accounts?tab=credit');
 await expect(page.getByText(/אותן 4 ספרות כמו כרטיס/).first()).toBeVisible({ timeout: 30000 });
 await expect(page.getByText('ספרות לא אומתו').first()).toBeVisible();
 await expect(page.getByText('הערכה לפי חיובי הכרטיס').first()).toBeVisible();
 await expect(page.getByText('לא ידוע').first()).toBeVisible(); // Business: next debit amount unknown
 const wallet = page.locator('.wallet-page'); // the explanatory text of the billing panel below may say "פירוט מאומת"
 await expect(wallet).toBeVisible();
 await expect(wallet).not.toContainText('שולם');
 await expect(wallet).not.toContainText('מאומת');
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 noWrites(asked);
});

test('UX4 command center: accounting, bank flow and future stay apart; unknown balance and loans are never ₪0', async ({ page }) => {
 const asked = await mockWorld(page);
 await page.goto('/');
 for (const title of ['חשבונאי החודש', 'תזרים בבנק', 'עתידי — 30 הימים הקרובים', 'החיוב הקרוב בכרטיסים', 'יתרות בחשבונות'])
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 30000 });
 const future = page.locator('article, section').filter({ has: page.getByText('עתידי — 30 הימים הקרובים', { exact: true }) }).last();
 await expect(future).toContainText('ויזה 2349');
 await expect(future).toContainText('הערכה');
 const balances = page.locator('article, section').filter({ has: page.getByText('יתרות בחשבונות', { exact: true }) }).last();
 await expect(balances).toContainText('לא ידוע');
 await expect(page.getByText('הוצאות רשומות').first()).toBeVisible(); // preserved for the existing journey
 expect(await page.locator('main').innerText()).not.toMatch(/₪\s?0(?![\d,.])\s*(יתרה|ריבית)/);
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 noWrites(asked);
});

test('UX2–UX4 before/after, axe in all 8 themes, privacy on the new screens', async ({ page }, info) => {
 test.setTimeout(420000);
 const findings: Record<string, Array<{ id: string; impact: string | null; nodes: number }>> = {};
 for (const [name, path] of SCREENS) {
  // before = the live Vite (repo code without UX2–UX4), same synthetic world, read-only; after = this isolated build.
  for (const [label, base] of [['before', 'http://127.0.0.1:5173'], ['after', '']] as const) {
   for (const theme of ['light', 'dark-luxury']) {
    await page.unrouteAll(); await mockWorld(page, theme);
    await page.goto(`${base}${path}`); await page.waitForLoadState('networkidle');
    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
    await page.waitForTimeout(400);
    await shot(page, info, `${label}-${name}-${theme}`);
   }
  }
  for (const theme of THEMES) {
   await page.unrouteAll(); await mockWorld(page, theme);
   await page.goto(path); await page.waitForLoadState('networkidle');
   await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
   const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
   findings[`${name}-${theme}`] = audit.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => ({ id: v.id, impact: v.impact ?? null, nodes: v.nodes.length }));
  }
 }
 if (process.env.SHOT_DIR) writeFileSync(`${process.env.SHOT_DIR}/${info.project.name}-axe.json`, JSON.stringify(findings, null, 1));
 // Privacy: the new screens must not keep an amount in the page.
 await page.unrouteAll(); await mockWorld(page);
 await page.goto('/'); await page.waitForLoadState('networkidle');
 await page.getByRole('button', { name: 'הסתרת סכומים' }).click();
 for (const [, path] of SCREENS) {
  await page.goto(path); await page.waitForLoadState('networkidle');
  const html = await page.evaluate(() => document.body.innerHTML);
  for (const amount of ['18,452', '3,120', '9,524', '14,250']) expect(html, path).not.toContain(amount);
 }
 for (const [k, list] of Object.entries(findings)) expect(list, k).toEqual([]);
});
