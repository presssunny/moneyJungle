import { test, expect } from '@playwright/test';

// Synthetic: every deposit is shown with its bank wording and account; a classification is sent only after she confirms.
const row = (id: number, date: string, amount: number, description: string, bucket: string, suggestion: string) => ({ id, date, amount, description, account: 'בנק בדיקה · עו"ש', accountId: 1, resolution: bucket === 'pending' ? 'income_review' : 'income', bucket,
  suggestion: { classification: suggestion === 'הכנסה' ? 'income' : 'pending', proven: suggestion === 'הכנסה', reason: 'סיבה', label: suggestion }, decision: null, history: 0, incomeId: null, incomeType: null });
const sum = (count: number, amount: number) => ({ count, amount });
const overview = { scope: { month: '2026-11' }, availability: { months: ['2026-10', '2026-11'], years: [2026] },
  totals: { incomeVerified: sum(1, 9000), incomeUnconfirmed: sum(0, 0), pending: sum(1, 5000), financing: sum(0, 0), loan: sum(0, 0), transfer: sum(0, 0), reimbursement: sum(0, 0), excluded: sum(0, 0), other: sum(0, 0), incoming: sum(2, 14000) },
  completeness: { pending: sum(1, 5000), unconfirmed: sum(0, 0), complete: false }, monthly: [],
  rows: [row(11, '2026-11-09', 9000, 'משכורת', 'income_verified', 'הכנסה'), row(12, '2026-11-10', 5000, 'זיכוי', 'pending', 'ממתין לסיווג')] };

test('Incoming bank money is listed with its own wording, and nothing is classified until she confirms', async ({ page }) => {
 const posts: Array<{ path: string; body: unknown }> = [];
 await page.route('**/api/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname;let body: unknown = [];
  if (req.method() === 'POST') posts.push({ path, body: req.postDataJSON() });
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/incomes/ledger') body = { items: [], page: 1, pageSize: 50, filteredCount: 0, filteredTotal: 0, monthTotal: 9000, monthCount: 1, byType: [], recurringCount: 0 };
  else if (path === '/api/bank/incoming') body = overview;
  else if (path === '/api/bank/incoming/classify') body = { classified: 1, changed: 1 };
  await route.fulfill({ json: body });
 });
 await page.goto('/incomes?month=2026-11');
 const panel = page.locator('.card', { hasText: 'כל הכסף שנכנס לבנק' });
 await expect(panel.getByText('זיכוי', { exact: true })).toBeVisible();
 await expect(panel.getByText('בנק בדיקה · עו"ש').first()).toBeVisible();
 await expect(panel.getByRole('status')).toContainText('ממתינים לסיווג');
 await expect(panel.getByRole('navigation', { name: 'חודשים עם תקבולים או הכנסות' }).getByRole('button')).toHaveText(['2026-10', '2026-11']);

 await panel.getByLabel('בחירת זיכוי 2026-11-10').check();
 await panel.getByLabel('לסווג את הנבחרים כ־').selectOption('reimbursement');
 await panel.getByRole('button', { name: /סיווג 1 נבחרים/ }).click();
 expect(posts.filter(p => p.path.startsWith('/api/bank/incoming'))).toEqual([]); // asked first, nothing sent
 await page.getByRole('dialog').getByRole('button', { name: 'לסווג' }).click();
 await expect.poll(() => posts.find(p => p.path === '/api/bank/incoming/classify')?.body).toEqual({ ids: [12], classification: 'reimbursement', confirm: true });
});
