import { test, expect } from '@playwright/test';

// Synthetic: a past-due installment is not shown as paid; the evidenced bank match is applied only after she confirms.
test('Loan installments show scheduled vs actual and are matched only on her confirmation', async ({ page }) => {
 const calls: Array<{ method: string; path: string; body: unknown }> = [];
 const inst = (entryId: number, number: number, date: string, total: number, status: string, proposal: unknown = null) =>
  ({ entryId, number, date, principal: total - 50, interest: 50, total, sourceBalanceAfter: 0, status, matched: null, proposal, ambiguous: 0 });
 await page.route('**/api/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname;
  calls.push({ method: req.method(), path, body: req.method() === 'POST' ? req.postDataJSON() : null });
  let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme: 'light', currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/bank/accounts') body = { accounts: [], totals: { totalBalance: null, unknownBalanceCount: 0 } };
  else if (path === '/api/journey/funding') body = { accounts: [], spendingAccountId: null, savedReserve: 0, savedReserveLocation: null, sources: [] };
  else if (path === '/api/savings') body = { goals: [], summary: { savedTotal: 0 } };
  else if (path === '/api/loans') body = { loans: [], summary: { activeCount: 0 }, totals: { totalBalance: 0, unknownBalanceCount: 0 } };
  else if (path === '/api/loans/reconciliation/match') body = { matched: 501 };
  else if (path === '/api/loans/reconciliation') body = { asOf: '2026-12-03', unmatchedBank: [{ id: 9, date: '2026-11-16', amount: 1226.29, description: 'הלוואה 108', lineKind: 'loan_mixed', resolution: 'loan_repayment_unsplit', loanRef: '108' }], unattributedFees: [], unattributedInterestRefunds: [],
   loans: [{ loanId: 7, name: 'הלוואת בדיקה', loanNumber: '108', trackNumber: null, status: 'active', scheduleSource: 'bank_file', reportedBalance: 32574.51, scheduleOpening: 32574.51, verifiedOutstanding: 32574.51,
    nextScheduled: { entryId: 502, date: '2026-12-15', total: 1229.38, principal: 1179.38, interest: 50 }, counts: { scheduled: 1, paid: 0, partial: 0, overdue: 1 }, evidenceAvailable: true, fees: [], interestRefunds: [],
    installments: [inst(501, 1, '2026-11-15', 1226.29, 'overdue_unverified', { bankTransactionIds: [9], amount: 1226.29, evidence: 'loan_ref_date_amount' }), inst(502, 2, '2026-12-15', 1229.38, 'scheduled')] }] };
  await route.fulfill({ json: body });
 });
 const loaded = page.waitForResponse(r => new URL(r.url()).pathname === '/api/loans/reconciliation', { timeout: 30000 });
 await page.goto('/accounts?tab=loans');
 await loaded;
 const panel = page.getByRole('region', { name: 'התאמת הלוואת בדיקה' });
 await expect(panel).toContainText('התשלום הבא');
 await expect(panel).toContainText(/1,229.38|1229.38/);
 await expect(panel.getByRole('cell', { name: 'מועד עבר — לא אומת' })).toBeVisible(); // past date is not "paid"
 await expect(panel.getByRole('cell', { name: 'שולם — אומת מול הבנק' })).toHaveCount(0);

 await panel.getByRole('button', { name: 'אישור התאמה' }).click();
 expect(calls.filter(c => c.path === '/api/loans/reconciliation/match')).toEqual([]); // asked first, nothing sent
 await page.getByRole('dialog').getByRole('button', { name: 'לשייך' }).click();
 await expect.poll(() => calls.find(c => c.path === '/api/loans/reconciliation/match')?.body).toEqual({ entryId: 501, bankTransactionIds: [9], confirm: true });
});
