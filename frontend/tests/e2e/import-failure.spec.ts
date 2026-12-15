import { test, expect } from '@playwright/test';

// A bank file that was read but stopped by the balance check must say so — not "we could not read the file".
const SESSION = '00000000-0000-4000-8000-0000000000f1';
const REASON = 'בדיקת היתרות מצאה 1 אי־התאמות בדוח: היתרה שהבנק הדפיס לא מתאימה לתנועות שלפניה. לא נוסף דבר. כדאי לבדוק שזה הייצוא המלא מהבנק, בלי סינון, מיון או עריכה.';
const status = { picture: { stage: 'reviewed', inventoryKnown: true, hasUsefulData: true, sufficient: true, requiredGaps: [], situation: { bankAccounts: 1, creditCards: 0, loans: 0, cashActivity: false }, next: null, actions: [], sources: [], capabilities: [], areas: [] },
 today: '2026-12-03', end: '2026-12-31', dataVersion: 'a'.repeat(64), profile: { onboarding: 'completed', scope: { accountsListed: true, cardsListed: true, commitmentsListed: true, manualOnly: false }, cashBuffer: '0', essentialReserve: '0', savedReserve: '0' },
 sources: [], balances: [], cards: [], events: [], issues: [], blockers: [], coverageAcknowledged: true, actions: [], actionCount: 0, upcoming: [],
 allowance: { amount: null, shortfall: null, state: 'unavailable', cash: 0, reserves: 0, essentialReserve: 0, formula: 'יתרה פחות התחייבויות', assumptions: [] } };

test('A bank file stopped by the balance check shows the real reason on the import and data screens', async ({ page }) => {
 await page.route('**/api/**', async route => {
  const path = new URL(route.request().url()).pathname;let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/journey/status' || path === '/api/journey/home') body = status;
  else if (path === '/api/bank/accounts') body = { accounts: [{ id: 20, name: 'עו״ש' }], totals: { totalBalance: 0, unknownBalanceCount: 0 } };
  else if (path === '/api/imports/sessions') body = [{ id: SESSION, fileName: 'statement.xlsx', kind: 'bank', status: 'failed', updatedAt: '2026-12-03T10:00:00Z', failureReason: REASON }];
  else if (path.endsWith('/rows')) body = { items: [], total: 0, pageSize: 50, pendingCount: 0, counts: { included: 0, duplicate: 0, pending: 0 }, editedCount: 0 };
  else if (path.includes('/imports/sessions/')) body = { id: SESSION, fileName: 'statement.xlsx', kind: 'bank', status: 'failed', version: 8, error: null, answers: { kind: 'bank', accountId: 20 },
   preview: { rows: [], count: 2, total: 0, questions: [], warnings: [], blockingIssues: [REASON], details: ['אי-התאמת יתרה בשורה 2'] }, result: null };
  await route.fulfill({ json: body });
 });
 await page.goto(`/imports?session=${SESSION}`);
 await expect(page.getByRole('status').filter({ hasText: 'הקובץ נקרא, אבל הייבוא נעצר בבדיקה ולא נוסף דבר' })).toBeVisible();
 await expect(page.getByRole('alert').filter({ hasText: 'בדיקת היתרות מצאה 1 אי־התאמות' })).toBeVisible();
 await expect(page.getByText('לא הצלחנו לקרוא את הקובץ')).toHaveCount(0);
 await page.goto('/data');
 await expect(page.getByText(`הייבוא נעצר ולא נוסף דבר: ${REASON}`)).toBeVisible();
 await expect(page.getByText('לא הצלחנו לקרוא את הקובץ — אפשר לנסות שוב')).toHaveCount(0);
});
