import { test, expect, type Page, type TestInfo } from '@playwright/test';
import type { ImportRow, ImportSession } from '../../src/types/journey.types';

// Synthetic: a card statement that repeats stored, confirmed transactions. Nothing is decided for her — one row from its
// own buttons, or the ticked rows only after the server's preview of exactly those rows is confirmed.
const TOKEN = 'a'.repeat(64);
const existing = (id: number, name: string, amount: number, date: string) => ({ kind: 'credit', id, date, name, amount, installment: null, paymentCount: 1, chargeDate: '2026-10-02',
 card: { name: 'מאסטרקארד', lastFour: '7894' }, importId: 9028, importedAt: '2026-12-03T18:01:33.000Z', importStatus: 'confirmed' });
function fixture() {
 const row = (n: number, name: string, amount: number, date: string, match: 'exact' | 'near' | null, stored?: string): ImportRow => ({
  id: n, rowNumber: n, original: { date, name, amount, card: '7894' }, normalized: { date, name, amount, card: '7894', chargeDate: '2026-10-02' },
  resolution: match ? 'review' : 'include', candidates: match ? [{ kind: 'credit', id: 500 + n, date, name: stored ?? name, amount }] : [], outputRef: null, match,
  existing: match ? existing(500 + n, stored ?? name, amount, date) : null });
 return [row(1, 'שופרסל דיל', 245.9, '2026-09-14', 'exact'), row(2, 'פז אונליין', 200, '2026-09-15', 'exact'), row(3, 'SUPER-PHARM 012', 61.5, '2026-09-16', 'near', 'סופר-פארם'), row(4, 'קפה חדש', 18, '2026-12-05', null)];
}
async function mock(page: Page) {
 let session: ImportSession = { id: '00000000-0000-4000-8000-0000000000d1', fileName: 'card.xlsx', kind: 'credit', status: 'ready_for_review', version: 6, answers: { kind: 'credit' },
  preview: { rows: [], count: 4, total: 525.4, questions: [], warnings: [], cards: [{ lastFour: '7894', label: 'מאסטרקארד 7894', count: 3, total: 507.4, cardId: 1 }, { lastFour: '2349', label: 'ויזה 2349', count: 1, total: 18, cardId: 2 }] }, result: null };
 const rows = fixture();
 const writes: Array<{ path: string; body: Record<string, unknown> }> = [];
 await page.route('**/api/**', async route => {
  const req = route.request(), url = new URL(req.url()), path = url.pathname;
  let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/journey/home' || path === '/api/journey/status') body = { profile: { onboarding: 'completed' }, balances: [], cards: [], sources: [], issues: [], blockers: [], actions: [], actionCount: 0, coverageAcknowledged: false, events: [] };
  else if (path === '/api/loans') body = { loans: [] };
  else if (path.endsWith('/rows')) {
   const filter = url.searchParams.get('filter'), match = url.searchParams.get('match');
   const shown = rows.filter(r => (!filter || r.resolution === filter) && (!match || r.match === match));
   const pending = rows.filter(r => r.resolution === 'review');
   body = { items: shown, total: shown.length, rowNumbers: shown.map(r => r.rowNumber), page: 1, pageSize: 50, pendingCount: pending.length, editedCount: 0,
    counts: { included: rows.filter(r => r.resolution === 'include').length, duplicate: rows.filter(r => r.resolution === 'duplicate').length, pending: pending.length,
     matched: 3, pendingExact: pending.filter(r => r.match === 'exact').length, pendingNear: pending.filter(r => r.match === 'near').length } };
  } else if (/\/rows\/\d+$/.test(path) && req.method() === 'PATCH') {
   const b = req.postDataJSON(); writes.push({ path, body: b });
   rows.find(r => r.rowNumber === Number(path.split('/').at(-1)))!.resolution = b.resolution;
   session = { ...session, version: session.version + 1 }; body = session;
  } else if (path.endsWith('/rows/decisions')) {
   const b = req.postDataJSON() as { version: number; dryRun: boolean; previewToken?: string; decisions: Array<{ rowNumber: number; resolution: string }> };
   writes.push({ path, body: b });
   const picked = rows.filter(r => b.decisions.some(d => d.rowNumber === r.rowNumber));
   const amount = picked.reduce((s, r) => s + r.normalized.amount, 0);
   if (b.dryRun) body = { previewToken: TOKEN, version: session.version, preview: { count: picked.length, amount, byResolution: {}, byCard: [{ card: '7894', label: 'מאסטרקארד 7894', count: picked.length, amount }],
    match: { exact: picked.filter(r => r.match === 'exact').length, near: picked.filter(r => r.match === 'near').length }, unchanged: 0,
    rows: picked.map(r => ({ rowNumber: r.rowNumber, date: r.normalized.date, name: r.normalized.name, amount: r.normalized.amount, resolution: b.decisions[0].resolution, existingId: r.candidates[0]?.id ?? null })) } };
   else { for (const r of picked) r.resolution = b.decisions[0].resolution; session = { ...session, version: session.version + 1 }; body = session; }
  } else if (path.includes('/imports/sessions/')) body = session;
  await route.fulfill({ json: body });
 });
 return { writes };
}
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/${info.project.name}-${name}.png` : info.outputPath(`${name}.png`), fullPage: true });

test('Each row shows the stored transaction beside it, is decided from its own buttons, and can go back to review', async ({ page }, info) => {
 const { writes } = await mock(page);
 // Cold Vite: the lazy import page can take longer than one expect timeout, so wait for its own rows request.
 const loaded = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/rows'), { timeout: 30000 });
 await page.goto('/imports?session=00000000-0000-4000-8000-0000000000d1');
 await loaded;
 await expect(page.getByText('1 תנועות להוספה · 0 כבר קיימות · 3 דורשות החלטה')).toBeVisible();
 await expect(page.getByText('0 מתוך 3 הוחלטו')).toBeVisible();
 await expect(page.getByRole('button', { name: 'התאמה מדויקת (2)' })).toBeVisible();
 await expect(page.getByRole('button', { name: 'התאמה חשודה (1)' })).toBeVisible();
 const near = page.getByRole('row').filter({ hasText: 'SUPER-PHARM 012' });
 await expect(near).toContainText('סופר-פארם');
 await expect(near).toContainText('#503');
 await expect(near).toContainText('מדוח #9028');
 await expect(near).toContainText('התאמה חשודה');
 await expect(near.getByText('(שונה)')).toHaveCount(1); // only the name differs
 expect(writes).toEqual([]); // nothing decided on arrival, exact matches included
 await shot(page, info, 'duplicates-pending');

 await page.getByRole('button', { name: 'שורה 1: כבר קיימת, לא להוסיף' }).click();
 await expect(page.getByText('1 מתוך 3 הוחלטו')).toBeVisible();
 expect(writes.at(-1)).toEqual({ path: '/api/imports/sessions/00000000-0000-4000-8000-0000000000d1/rows/1', body: { version: 6, resolution: 'duplicate', candidateId: 501, candidateKind: 'credit' } });
 await page.getByRole('button', { name: 'שורה 3: לא כפילות, להוסיף' }).click();
 await expect(page.getByText('2 מתוך 3 הוחלטו')).toBeVisible();
 expect(writes.at(-1)?.body).toMatchObject({ version: 7, resolution: 'include' });

 await page.getByRole('button', { name: /^סומנו כקיימות/ }).click();
 await page.getByRole('button', { name: 'שורה 1: החזרה להחלטה' }).click();
 await expect(page.getByText('1 מתוך 3 הוחלטו')).toBeVisible();
 expect(writes.at(-1)?.body).toMatchObject({ version: 8, resolution: 'review' });
 await expect(page.getByRole('button', { name: 'הוספת התנועות', exact: true })).toBeDisabled();
});

test('Ticked rows are decided only after a preview of exactly those rows is confirmed, even on a phone', async ({ page }, info) => {
 const { writes } = await mock(page);
 // Cold Vite: the lazy import page can take longer than one expect timeout, so wait for its own rows request.
 const loaded = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/rows'), { timeout: 30000 });
 await page.goto('/imports?session=00000000-0000-4000-8000-0000000000d1');
 await loaded;
 await page.getByRole('button', { name: 'התאמה מדויקת (2)' }).click();
 await page.getByLabel('בחירת השורות בעמוד (2)').check();
 await expect(page.getByRole('region', { name: 'החלטה על השורות שנבחרו' })).toContainText('2 נבחרו');
 await page.getByRole('button', { name: 'סימון כקיימות…' }).click();
 const dialog = page.getByRole('dialog', { name: 'סימון כתנועות קיימות' });
 await expect(dialog).toContainText('2 שורות');
 await expect(dialog).toContainText('התאמה מדויקת: 2 · התאמה חשודה: 0');
 await expect(dialog).toContainText('קיימת #501');
 // Before confirmation only dry runs of exactly these rows (React's dev StrictMode may send the read twice).
 expect(writes.length).toBeGreaterThan(0);
 for (const w of writes) expect(w).toEqual({ path: '/api/imports/sessions/00000000-0000-4000-8000-0000000000d1/rows/decisions', body: { version: 6, dryRun: true, decisions: [{ rowNumber: 1, resolution: 'duplicate' }, { rowNumber: 2, resolution: 'duplicate' }] } });
 await shot(page, info, 'duplicates-bulk-preview');
 const confirm = dialog.getByRole('button', { name: 'לאשר — 2 שורות לא יתווספו' });
 await confirm.click(); // on a phone this fails if the bottom navigation covers the dialog
 await expect(dialog).toHaveCount(0);
 expect(writes.at(-1)?.body).toEqual({ version: 6, dryRun: false, previewToken: TOKEN, decisions: [{ rowNumber: 1, resolution: 'duplicate' }, { rowNumber: 2, resolution: 'duplicate' }] });
 await expect(page.getByText('2 מתוך 3 הוחלטו')).toBeVisible();
 await expect(page.getByRole('region', { name: 'החלטה על השורות שנבחרו' })).toHaveCount(0); // the selection does not outlive the decision
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 await shot(page, info, 'duplicates-after-bulk');
});
