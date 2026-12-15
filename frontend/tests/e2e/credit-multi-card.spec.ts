import { test, expect } from '@playwright/test';

// A card statement covering two cards: each printed card is assigned to one of hers, nothing is approved by choosing.
const ID = 'cc000000-0000-4000-8000-000000000001';
const status = { picture: { stage: 'reviewed', inventoryKnown: true, hasUsefulData: true, sufficient: true, requiredGaps: [], situation: { bankAccounts: 0, creditCards: 2, loans: 0, cashActivity: false }, next: null, actions: [], sources: [], capabilities: [], areas: [] },
 today: '2026-12-03', end: '2026-12-31', dataVersion: 'a'.repeat(64), profile: { onboarding: 'completed', scope: { accountsListed: true, cardsListed: true, commitmentsListed: true, manualOnly: false }, cashBuffer: '0', essentialReserve: '0', savedReserve: '0' },
 sources: [], balances: [], cards: [{ id: 3992, name: 'Business' }, { id: 4001, name: 'ויזה כאל' }], events: [], issues: [], blockers: [], coverageAcknowledged: true, actions: [], actionCount: 0, upcoming: [],
 allowance: { amount: null, shortfall: null, state: 'unavailable', cash: null, reserves: 0, essentialReserve: 0, formula: '', assumptions: [] } };
const cards = (visa: number | null) => [{ lastFour: '7894', label: 'מאסטרקארד 7894', count: 44, total: 7865.75, cardId: 3992 }, { lastFour: '2349', label: 'ויזה 2349', count: 9, total: 861.51, cardId: visa }];
const session = (version: number, answers: Record<string, unknown>, visa: number | null) => ({ id: ID, fileName: 'פירוט.xlsx', kind: 'credit', status: visa ? 'ready_for_review' : 'needs_input', version, answers,
 preview: { rows: [], count: 53, total: 8727.26, questions: visa ? [] : ['בפירוט יש 2 כרטיסים. יש לשייך כל אחד לכרטיס שלך, או להוסיף אותו: ויזה 2349'], warnings: [], cards: cards(visa) }, result: null });

test('Each card printed in the statement is assigned to one of hers before anything is added', async ({ page }) => {
 const sent: Array<Record<string, unknown>> = [];const calls: string[] = [];let current = session(1, { kind: 'credit' }, null);
 await page.route('**/api/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname;let body: unknown = [];
  calls.push(`${req.method()} ${path}`);
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/journey/status' || path === '/api/journey/home') body = status;
  else if (path === '/api/loans') body = { loans: [], summary: { activeCount: 0 }, totals: { totalBalance: 0, unknownBalanceCount: 0 } };
  else if (path === `/api/imports/sessions/${ID}/answers`) {
   const answers = (req.postDataJSON() as { answers: Record<string, unknown> }).answers;sent.push(answers);
   body = current = session(current.version + 1, answers, (answers.cardMap as Record<string, number> | undefined)?.['2349'] ?? null);
  } else if (path.endsWith('/rows')) body = { items: [], total: 53, pageSize: 50, pendingCount: 0, counts: { included: 53, duplicate: 0, pending: 0 }, editedCount: 0 };
  else if (path === `/api/imports/sessions/${ID}`) body = current;
  await route.fulfill({ json: body });
 });
 await page.goto(`/imports?session=${ID}`);
 await expect(page.getByText('ויזה 2349', { exact: false }).first()).toBeVisible();
 await expect(page.getByLabel('כרטיס אשראי', { exact: true })).toHaveCount(0);
 const master = page.getByLabel('מאסטרקארד 7894 · 44 עסקאות · 7,865.75 ₪');
 await expect(master).toHaveValue('3992'); // matched by its last four, shown, still hers to change
 await page.getByLabel('ויזה 2349 · 9 עסקאות · 861.51 ₪').selectOption('4001');
 await page.getByRole('button', { name: 'המשך לבדיקת התנועות' }).click();
 expect(sent.at(-1)).toEqual({ kind: 'credit', cardMap: { '2349': 4001 } });
 await expect(page.getByText('אישור והוספה')).toBeVisible();
 expect(calls.some(c => /\/(commit|complete)$/.test(c))).toBe(false);
});
