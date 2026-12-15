import type { Page } from '@playwright/test';

// UX2–UX4 synthetic world (no real data): resembles her situation — three cards, two of them recorded with the same last
// four (2349) and none verified, no card statements, card bills only estimated from card rows, bank data ending 2026-12-02,
// one loan, one recurring payment, a reminder without an amount, and a recurring salary. Server "today" is 2026-12-12.
// Every /api request is answered here; nothing reaches a server or a database. Old and new contract fields are both present,
// so the same world drives the pre-UX2 code (before) and the isolated build (after).
export const TODAY = '2026-12-12';
const ev = (key: string, date: string, name: string, amount: number | null, kind: string, basis: string, certainty: string, source: string, extra: object = {}) =>
 ({ key, date, name, amount, kind, basis, certainty, source, fingerprint: key.padEnd(16, '0'), decision: null, note: null, decisionOrigin: null,
  to: kind === 'credit' ? '/accounts?tab=credit' : kind === 'loan' ? '/accounts?tab=loans' : '/commitments?tab=calendar', ...extra });
const DEC = [
 ev('credit:3992:2026-12-10', '2026-12-10', 'Business', 9524.55, 'credit', 'schedule', 'estimated', 'card_rows', { cardId: 3992, decision: null }),
 ev('loan:8:2026-12-10', '2026-12-10', 'הלוואה 108', 1226.29, 'loan', 'schedule', 'verified', 'loan_schedule', { decision: 'paid', decisionOrigin: 'auto' }),
 ev('credit:4006:2026-12-15', '2026-12-15', 'ויזה 2349', 3120.4, 'credit', 'schedule', 'estimated', 'card_rows', { cardId: 4006 }),
 ev('credit:4007:2026-12-15', '2026-12-15', 'סני', 2210, 'credit', 'schedule', 'estimated', 'card_rows', { cardId: 4007 }),
 ev('recurring:3:2026-12-18', '2026-12-18', 'שכר דירה', 4200, 'recurring', 'stated', 'user_reported', 'recurring'),
 ev('reminder:5:2026-12-22', '2026-12-22', 'חידוש רישיון', null, 'reminder', 'estimate', 'unknown', 'reminder'),
];
const JAN = [
 ev('loan:8:2027-01-10', '2027-01-10', 'הלוואה 108', 1226.29, 'loan', 'schedule', 'verified', 'loan_schedule'),
 ev('credit:3992:2027-01-10', '2027-01-10', 'Business', null, 'credit', 'schedule', 'unknown', 'card_rows', { cardId: 3992 }),
 ev('recurring:3:2027-01-18', '2027-01-18', 'שכר דירה', 4200, 'recurring', 'stated', 'user_reported', 'recurring'),
];
const known = (list: typeof DEC) => ({ knownTotal: Math.round(list.reduce((s, e) => s + (e.amount ?? 0), 0) * 100) / 100, unknownCount: list.filter(e => e.amount === null).length });
const by = (list: typeof DEC, c: string) => known(list.filter(e => e.certainty === c && e.amount !== null));
function month(m: string) {
 const events = m === '2026-12' ? DEC : m === '2027-01' ? JAN : [];
 return { month: m, events: events.map(e => ({ ...e, date: `${e.date}T00:00:00.000Z` })), total: known(events), heaviestDay: events.length ? { date: `${events[0].date}T00:00:00.000Z`, count: 2, total: known(events.slice(0, 2)) } : null,
  possibleCardOverlap: false, today: TODAY,
  totals: { verified: by(events, 'verified'), estimated: by(events, 'estimated'), userReported: by(events, 'user_reported'), unknownCount: events.filter(e => e.amount === null).length },
  expectedIncome: m === '2026-12' ? [{ key: 'income:salary:2026-12-25', date: '2026-12-25', name: 'משכורת', amount: 14250, certainty: 'estimated', basis: 'last_record', lastDate: '2026-11-25' }] : [] };
}
const tx = (id: number, cardId: number, name: string, amount: number, purchase: string, charge: string, paymentCount = 1) =>
 ({ id, cardId, businessName: name, amount, billingDate: purchase, transactionDate: purchase, chargeDate: charge, categoryName: 'כללי', transactionType: 'normal', paymentCount });
const TX = [tx(1, 4006, 'שופרסל דיל', 412.3, '2026-11-20', '2026-12-15'), tx(2, 4006, 'KSP מחשבים', 1200, '2026-10-02', '2026-12-15', 6), tx(3, 4007, 'פז אונליין', 260, '2026-11-28', '2026-12-15'),
 tx(4, 3992, 'AWS', 980.5, '2026-11-12', '2026-12-10'), tx(5, 3992, 'משרד', 8544.05, '2026-11-30', '2026-12-10')];
const summary = (ids: number[] | null) => { const t = TX.filter(r => !ids || ids.includes(r.cardId)); const total = Math.round(t.reduce((s, r) => s + r.amount, 0) * 100) / 100;
 const next = t.filter(r => r.chargeDate >= TODAY).sort((a, b) => a.chargeDate.localeCompare(b.chargeDate))[0];
 return { total, previousTotal: null, delta: null, nextCharge: next ? { date: next.chargeDate, amount: t.filter(r => r.chargeDate === next.chargeDate).reduce((s, r) => s + r.amount, 0) } : null,
  categories: [{ name: 'כללי', amount: total }], transactions: t, financingTotal: 0 }; };
const card = (id: number, name: string, issuer: string, lastFour: string, shares: number[]) =>
 ({ id, name, issuer, lastFour, billingDay: null, lastFourStatus: 'unverified', sharesLastFourWith: shares, ...summary([id]) });
const wallet = { lastConfirmedImportAt: '2026-12-03T18:01:33Z', updatedAt: `${TODAY}T09:00:00Z`, pendingCount: 1,
 cards: [card(3992, 'Business', 'max', '7894', []), card(4006, 'ויזה 2349', 'cal', '2349', [4007]), card(4007, 'סני', 'cal', '2349', [4006])],
 all: summary(null), unassigned: summary([]),
 nextDebits: [{ cardId: 4006, date: '2026-12-15', amount: 3120.4, certainty: 'estimated', source: 'card_rows' }, { cardId: 4007, date: '2026-12-15', amount: 2210, certainty: 'estimated', source: 'card_rows' },
  { cardId: 3992, date: '2027-01-10', amount: null, certainty: 'unknown', source: 'card_rows' }] };
const cycle = (cardId: number, lastFour: string, chargeDate: string, total: number) => ({ cardId, fileCards: [lastFour], cardLastFour: lastFour, chargeDate, billingFrom: '2026-10-01', billingTo: '2026-10-31', creditTransactionIds: [1], total });
const chargeReport = { rows: [
 { bankTransactionId: 901, date: '2026-11-10', month: '2026-11', amount: 8234.73, bankCard: { lastFour: '7894', issuer: 'max' }, coverage: { covered: true, reason: 'חיוב כרטיס' }, match: 'partial', cycle: cycle(3992, '7894', '2026-11-10', 7254.01), difference: 980.72, alternatives: [], contested: false, nearest: null, cardIdentityDiffers: false },
 { bankTransactionId: 902, date: '2026-11-15', month: '2026-11', amount: 3763.12, bankCard: { lastFour: '3704', issuer: 'cal' }, coverage: { covered: false, reason: 'חיוב כרטיס ללא פירוט' }, match: 'exact', cycle: cycle(4007, '2349', '2026-11-15', 3763.12), difference: 0, alternatives: [], contested: false, nearest: null, cardIdentityDiffers: true },
], totals: { exact: { count: 1, sum: 3763.12 }, partial: { count: 1, sum: 8234.73 }, ambiguous: { count: 0, sum: 0 }, unmatched: { count: 0, sum: 0 } } };
const home = { picture: { stage: 'reviewed', inventoryKnown: true, hasUsefulData: true, sufficient: true, requiredGaps: [], situation: { bankAccounts: 1, creditCards: 3, loans: 1, cashActivity: false }, next: null, actions: [], sources: [], capabilities: [], areas: [] },
 today: TODAY, end: '2026-12-31', dataVersion: 'a'.repeat(64), profile: { onboarding: 'completed', scope: { accountsListed: true, cardsListed: true, commitmentsListed: true, manualOnly: false }, cashBuffer: '0', essentialReserve: '0', savedReserve: '0' },
 sources: [{ key: 'bank:20273', name: 'עו״ש', kind: 'bank', asOf: '2026-12-02', observedFrom: '2025-12-01', observedTo: '2026-12-02', limitation: '' }, { key: 'credit:3992', name: 'Business', kind: 'credit', asOf: null, observedFrom: '2026-05-01', observedTo: '2026-12-03', limitation: '' }],
 balances: [{ id: 20273, name: 'עו״ש', balance: 18452.17, explanation: '', anchor: { coverageTo: '2026-12-02', fileName: 'bank-dec.xlsx' } }, { id: 20267, name: 'חשבון שני', balance: null, explanation: 'אין דוח עם יתרה', anchor: null }],
 cards: [{ id: 3992, name: 'Business' }, { id: 4006, name: 'ויזה 2349' }, { id: 4007, name: 'סני' }], events: [], issues: [], blockers: [], coverageAcknowledged: true,
 actions: [{ key: 'review-bank', title: '50 שורות בנק ממתינות לסיווג', to: '/review', kind: 'review', count: 50 }], actionCount: 1,
 upcoming: [...DEC, ...JAN].filter(e => e.date >= TODAY).map(e => ({ ...e })),
 allowance: { amount: null, shortfall: null, state: 'unavailable', cash: 18452.17, reserves: 0, essentialReserve: 0, formula: 'יתרה פחות התחייבויות', assumptions: [] } };
const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
const dash = {
 summary: { incomeTotal: 14250, expenseTotal: 11840.2, balance: 2409.8, creditTotal: 6372.7, savingsMonthly: 0, dataVersion: 'v1', coverage: { state: 'partial', from: '2026-12-01', to: '2026-12-02' },
  bankReview: { pendingCount: 31, pendingPrincipal: 0, unresolvedCount: 19, needsAttention: 0 },
  bankMonth: { income: 0, spend: 1226.29, financingCharged: 0, financingCredited: 0, financingNet: 0, debtReduction: 1226.29, principal: 0, loanUnsplit: 0, loanDrawdown: 0, cardSettled: 0, unitemizedCard: 0, internalTransfer: 0, manualExcluded: 0, unresolvedTotal: 0, unresolvedCount: 0 },
  budget: { total: 0, used: 0, usedPercent: 0, overrunCount: 0 },
  loans: { monthlyPayment: 1226.29, monthlyInterest: null, annualInterest: null, totalBalance: null, count: 2, unknownBalanceCount: 1, unknownInterestCount: 2 } },
 months: { months: months.map(m => ({ monthKey: m, incomeCount: 2, expenseCount: 30, bankCount: 25, credit: { spendingCount: 40, spendingTotal: 6000, financingCount: 0, pendingCount: m === '2026-12' ? 1 : 0 } })),
  combined: { firstDate: '2025-12-01', lastDate: '2026-12-03', latestMonth: '2026-12', monthCount: 13 }, credit: { firstDate: '2026-05-01', lastDate: '2026-12-03', latestMonth: '2026-12', monthCount: 8, latestPendingMonth: '2026-12' } },
 charts: { trend: months.map((m, i) => ({ monthKey: m, income: 14250, expense: 10200 + i * 420 })), byCategory: [{ name: 'מזון', total: 2400 }, { name: 'רכב', total: 1300 }], creditByCategory: [], loanSplit: [] },
};

/** Answers every /api call; returns the list of requests so a test can assert what was asked. */
export async function mockWorld(page: Page, theme = 'light') {
 const asked: string[] = [];
 await page.route('**/api/**', async route => {
  const req = route.request(), url = new URL(req.url()), path = url.pathname;
  asked.push(`${req.method()} ${path}${url.search}`);
  if (req.method() !== 'GET' && path !== '/api/gate/session') return route.fulfill({ status: 405, json: { error: { message: 'synthetic world is read-only' } } });
  let body: unknown = [];
  if (path === '/api/gate/session') body = { user: { id: 1, email: 'test@example.test', displayName: 'Test', role: 'USER' }, csrfToken: 'x' };
  else if (path === '/api/settings') body = { theme, currency: 'ILS', notificationsJson: {} };
  else if (path === '/api/journey/profile') body = { onboarding: 'completed' };
  else if (path === '/api/journey/home' || path === '/api/journey/status') body = home;
  else if (path === '/api/journey/commitments/month') body = month(url.searchParams.get('month') ?? '2026-12');
  else if (path === '/api/journey/commitments') body = [...DEC, ...JAN];
  else if (path === '/api/dashboard/summary') body = dash.summary;
  else if (path === '/api/dashboard/data-months') body = dash.months;
  else if (path === '/api/dashboard/charts') body = dash.charts;
  else if (path === '/api/credit/wallet') body = wallet;
  else if (path === '/api/credit/billing') body = { asOf: TODAY, cards: [], unmatchedRepayments: [] };
  else if (path === '/api/bank/card-charge-report') body = chargeReport;
  else if (path === '/api/loans') body = { loans: [], summary: { activeCount: 0, closedCount: 0, totalBalance: 0, monthlyPayment: 0, monthlyInterest: 0, annualInterest: 0, freedMonthlyPayment: 0, closureCosts: 0, endingSoonCount: 0, hasScenarioProgress: false, unknownBalanceCount: 0, unknownInterestCount: 0 }, groups: [], events: [], fromStatement: null, totals: { totalBalance: 0, monthlyPayment: 0, monthlyInterest: 0, annualInterest: 0, activeCount: 0, unknownBalanceCount: 0, unknownInterestCount: 0 } };
  else if (path === '/api/bank/accounts') body = { accounts: [{ id: 20273, bankName: 'פועלים', accountName: 'עו״ש', currentBalance: '18452.17' }], totals: { totalBalance: 18452.17, unknownBalanceCount: 0 } };
  else if (path === '/api/savings') body = { goals: [], summary: { savedTotal: 0 } };
  else if (path === '/api/imports/sessions') body = [{ id: 'p1', fileName: 'visa-dec.xlsx', kind: 'credit', status: 'review', updatedAt: '2026-12-12T10:53:59Z', failureReason: null }];
  await route.fulfill({ json: body });
 });
 return asked;
}
