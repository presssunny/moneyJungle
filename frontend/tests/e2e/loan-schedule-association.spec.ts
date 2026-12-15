import { test, expect } from '@playwright/test';

// A loan schedule that names no loan: she picks an existing loan or "new loan". Pointing it at a loan that already has
// a schedule replaces nothing until she ticks the replacement, and nothing is committed by choosing. API mocked.
const ID = '5c2f0000-0000-4000-8000-000000000001';
const home = { picture: { stage: 'reviewed', inventoryKnown: true, hasUsefulData: true, sufficient: true, requiredGaps: [], situation: { bankAccounts: 0, creditCards: 0, loans: 1, cashActivity: false }, next: null, actions: [], sources: [], capabilities: [], areas: [] },
 today: '2026-12-03', end: '2026-12-31', dataVersion: 'a'.repeat(64), profile: { onboarding: 'completed', scope: { accountsListed: true, cardsListed: true, commitmentsListed: true, manualOnly: false }, cashBuffer: '0', essentialReserve: '0', savedReserve: '0' },
 sources: [], balances: [], cards: [], events: [], issues: [], blockers: [], coverageAcknowledged: true, actions: [], actionCount: 0, upcoming: [],
 allowance: { amount: null, shortfall: null, state: 'unavailable', cash: null, reserves: 0, essentialReserve: 0, formula: '', assumptions: [] } };
const rows = [{ date: '2026-11-20', name: 'תשלום 1', amount: 842.21, sourceRow: 6 }, { date: '2026-12-20', name: 'תשלום 2', amount: 832.61, sourceRow: 7 }];
const NO_LOAN = 'בלוח לא מופיע מספר הלוואה — יש לבחור הלוואה קיימת, או "הלוואה חדשה" כדי ליצור אותה מהלוח';
const REPLACE = 'להלוואה "הריבית עלינו" כבר יש לוח תשלומים. כדי להחליף אותו בלוח הזה יש לאשר את ההחלפה.';
const session = (version: number, answers: Record<string, unknown>, questions: string[]) => ({ id: ID, fileName: 'הלוואה רכב.xlsx', kind: 'loan_schedule', status: questions.length ? 'needs_input' : 'ready_for_review',
 version, answers, preview: { rows, count: 55, total: 46581.01, questions, warnings: [] }, result: null });

test('A schedule without a loan number is tied to a loan only by her choice, and an existing schedule is never replaced unasked', async ({ page }) => {
 const sent: Array<Record<string, unknown>> = [];const calls: string[] = [];let current = session(6, { kind: 'loan_schedule' }, [NO_LOAN]);
 await page.route('**/api/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname;let body: unknown = [];
  calls.push(`${req.method()} ${path}`);
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/journey/status' || path === '/api/journey/home') body = home;
  else if (path === '/api/loans') body = { loans: [{ id: 8279, loanName: 'הריבית עלינו' }], summary: { activeCount: 1 }, totals: { totalBalance: 0, unknownBalanceCount: 0 } };
  else if (path === `/api/imports/sessions/${ID}/answers`) {
   const answers = (req.postDataJSON() as { answers: Record<string, unknown> }).answers;sent.push(answers);
   const questions = answers.newLoan ? [] : answers.loanId ? (answers.replaceSchedule ? [] : [REPLACE]) : [NO_LOAN];
   body = current = session(current.version + 1, answers, questions);
  } else if (path.endsWith('/rows')) body = { items: [], total: 55, pageSize: 50, pendingCount: 0, counts: { included: 55, duplicate: 0, pending: 0 }, editedCount: 0 };
  else if (path === `/api/imports/sessions/${ID}`) body = current;
  await route.fulfill({ json: body });
 });
 await page.goto(`/imports?session=${ID}`);
 const loan = page.getByLabel('לאיזו הלוואה שייך הלוח?');
 await expect(page.getByText(NO_LOAN)).toBeVisible();
 await expect(loan.locator('option', { hasText: 'הלוואה חדשה — תיווצר מהלוח רק אחרי האישור' })).toHaveCount(1);
 const submit = page.getByRole('button', { name: 'המשך לבדיקת התנועות' });

 // An existing loan with a schedule: without the tick the server is asked nothing about replacing, and it asks back.
 await loan.selectOption('8279');
 const replace = page.getByLabel('להחליף את לוח התשלומים הקיים של ההלוואה שנבחרה בלוח הזה');
 await expect(replace).not.toBeChecked();
 await submit.click();
 await expect(page.getByText(REPLACE)).toBeVisible();
 expect(sent.at(-1)).toEqual({ kind: 'loan_schedule', loanId: 8279 });

 // "New loan" replaces the choice of loan: no loan id, no replacement, and the import waits for her approval.
 await loan.selectOption('new');
 await expect(replace).toHaveCount(0);
 await submit.click();
 expect(sent.at(-1)).toEqual({ kind: 'loan_schedule', newLoan: true });
 await expect(page.getByText('אישור והוספה')).toBeVisible();
 expect(calls.some(c => /\/(commit|complete)$/.test(c))).toBe(false);
});
