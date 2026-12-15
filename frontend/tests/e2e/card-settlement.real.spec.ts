import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatCurrency, formatDate, formatMonthKey } from '../../src/utils/format';

// C4 — planned test 11: the whole card-settlement workflow in a real browser. Isolated only: two throwaway backends
// on a throwaway database (flag on / flag off), synthetic users created and deleted here. Nothing is mocked.
const isolated = process.env.MJ_C4_ISOLATED === '1' && !!process.env.MJ_C4_BACKEND && !!process.env.MJ_C4_ON_URL && !!process.env.MJ_C4_OFF_URL;
test.skip(!isolated, 'C4: isolated environment only');
const backend = process.env.MJ_C4_BACKEND ?? '';
const onUrl = process.env.MJ_C4_ON_URL ?? '';
const offUrl = process.env.MJ_C4_OFF_URL ?? '';
const shots = process.env.MJ_C4_SHOTS ?? 'test-results/c4-shots';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function db<T>(code: string): T {
  const out = execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', `
    const {prisma}=require('./src/config/database');
    (async()=>{ const result=await (async()=>{${code}})(); process.stdout.write('\\n@@'+JSON.stringify(result)); })()
      .finally(()=>prisma.$disconnect()).catch(e=>{console.error(e);process.exitCode=1});
  `], { cwd: backend, encoding: 'utf8', env: process.env });
  return JSON.parse(out.slice(out.lastIndexOf('@@') + 2)) as T;
}

interface Line { bank: number; expense: number }
interface Seed { a: { userId: number; token: string; exact: Line; explained: Line; nov: Line }; b: { userId: number; token: string; exact: Line } }
const SEED = `
  const crypto=require('node:crypto');const D=(s)=>new Date(s+'T00:00:00.000Z');
  async function household(name,digits,extras){
    const user=await prisma.user.create({data:{name,email:crypto.randomUUID()+'@example.test'}});const userId=user.id;
    const token=crypto.randomBytes(32).toString('hex');
    await prisma.gateSession.create({data:{userId,tokenHash:crypto.createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+3600000)}});
    const lump=(await prisma.category.create({data:{userId,name:'חיוב אשראי ללא פירוט',type:'expense'}})).id;
    const food=(await prisma.category.create({data:{userId,name:'מזון',type:'expense'}})).id;
    const acct=(await prisma.bankAccount.create({data:{userId,bankName:'בנק',accountName:'עו"ש'}})).id;
    const card=await prisma.creditCard.create({data:{userId,name:'ויזה כאל',issuer:'כאל',lastFour:'2349'}});
    const imp=await prisma.creditImport.create({data:{userId,fileName:'c.xlsx',importMonth:10,importYear:2026,totalTransactions:1,totalAmount:1,status:'confirmed',fileHash:crypto.randomUUID().replace(/-/g,'')}});
    const credit=(businessName,amount,charge,billing,more={})=>prisma.creditTransaction.create({data:{creditImportId:imp.id,userId,cardId:card.id,transactionDate:D(billing),billingDate:D(billing),chargeDate:charge?D(charge):null,businessName,amount,paymentCount:1,transactionType:'regular',...more}});
    const line=async(date,amount)=>{const description='כאל חיוב כרטיסי אשראי '+digits;
      const expense=await prisma.expense.create({data:{userId,categoryId:lump,amount,expenseDate:D(date),source:'bank_import',businessName:description}});
      const bank=await prisma.bankTransaction.create({data:{userId,bankAccountId:acct,transactionDate:D(date),description,amount,type:'withdrawal',lineKind:'credit_card_payment',reconcileStatus:'done',resolution:'credit_card_unitemized',linkedExpenseId:expense.id}});
      return {bank:bank.id,expense:expense.id};};
    await credit('סופר',600,'2026-10-15','2026-10-01');await credit('מסעדה',400,'2026-10-15','2026-10-01');
    const out={userId,token,exact:await line('2026-10-16',1000)};
    if(!extras)return out;
    await credit('רהיט — תשלום 2 מתוך 3',320,null,'2026-10-01',{paymentCount:3,installmentNumber:2});
    await credit('ביגוד',800,'2026-10-21','2026-12-01');await credit('ספרים',300,'2026-10-21','2026-12-01');
    await credit('חשמל',1000,'2026-11-15','2026-12-01');
    out.explained=await line('2026-10-20',1420);out.nov=await line('2026-11-16',1000);
    await prisma.expense.create({data:{userId,categoryId:food,amount:200,expenseDate:D('2026-10-20')}});
    await prisma.budget.create({data:{userId,categoryId:food,month:10,year:2026,amount:500}});
    await prisma.creditCard.create({data:{userId,name:'מקס',issuer:'מקס',lastFour:null}});
    await prisma.creditCard.create({data:{userId,name:'כאל עסקי',issuer:'כאל',lastFour:'2349'}});
    await prisma.cardIdentifier.create({data:{userId,cardId:card.id,kind:'physical_last4',value:'2349',source:'file_column'}});
    await prisma.cardIdentifier.create({data:{userId,cardId:card.id,kind:'statement_title',value:'3704',source:'file_title'}});
    return out;
  }
  return {a:await household('__c4_browser','3704',true),b:await household('__c4_other','5050',false)};`;
const STATE = (userId: number) => `const u=${userId};return {
  matches:await prisma.cardSettlementMatch.findMany({where:{userId:u},select:{id:true,status:true,bankTransactionId:true,version:true},orderBy:{id:'asc'}}),
  expenses:(await prisma.expense.findMany({where:{userId:u},orderBy:{id:'asc'}})).map(e=>[e.id,Number(e.amount),e.categoryId,e.settlementMatchId]),
  bank:(await prisma.bankTransaction.findMany({where:{userId:u},orderBy:{id:'asc'}})).map(b=>[b.id,Number(b.amount),b.resolution,b.reconcileStatus,b.reconcileNote,b.linkedExpenseId,b.categoryId]),
  credit:(await prisma.creditTransaction.findMany({where:{userId:u},orderBy:{id:'asc'}})).map(c=>[c.id,Number(c.amount),c.chargeDate,c.cardId,c.categoryId]),
  cards:await prisma.creditCard.findMany({where:{userId:u},select:{id:true,name:true,lastFour:true,lastFourStatus:true},orderBy:{id:'asc'}}),
  identifiers:await prisma.cardIdentifier.findMany({where:{userId:u},select:{id:true,cardId:true,kind:true,value:true,status:true},orderBy:{id:'asc'}}),
  budgets:(await prisma.budget.findMany({where:{userId:u},orderBy:{id:'asc'}})).map(b=>[b.id,Number(b.amount),b.categoryId,b.source,b.planId]),
  categories:(await prisma.category.findMany({where:{userId:u},orderBy:{id:'asc'}})).map(c=>[c.id,c.name]),
};`;
type State = { matches: Array<{ id: number; status: string; bankTransactionId: number; version: number }>; expenses: Array<[number, number, number | null, number | null]>; bank: Array<[number, number, string, string, string | null, number | null, number | null]> } & Record<string, unknown>;

async function session(page: Page, origin: string) {
  const { csrfToken } = await (await page.request.get('/api/gate/session')).json();
  return async (method: string, path: string, data?: unknown) => {
    const r = await page.request.fetch(path, { method, data, headers: { 'X-CSRF-Token': csrfToken, Origin: origin } });
    return { status: r.status(), body: await r.json().catch(() => null) };
  };
}
const axe = async (page: Page, selector: string) =>
  (await new AxeBuilder({ page }).include(selector).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);

test('11: card settlement — side by side, preview without writes, explicit consent, approve/explain/expire/conflict/reject/revoke/stale, totals, isolation, flag off', async ({ browser }) => {
  const seed = db<Seed>(SEED);
  const A = seed.a, B = seed.b;
  const viewport = { width: 1280, height: 900 };
  const ctx = await browser.newContext({ baseURL: onUrl, viewport, locale: 'he-IL' });
  try {
    await ctx.addCookies([{ name: 'mj_session', value: A.token, url: onUrl, httpOnly: true, sameSite: 'Lax' }]);
    const page = await ctx.newPage();
    await page.clock.install();
    const writes: string[] = [];
    page.on('request', (r) => { if (r.method() !== 'GET' && r.url().includes('/api/')) writes.push(`${r.method()} ${new URL(r.url()).pathname}`); });
    const call = await session(page, onUrl);
    expect((await call('PATCH', '/api/settings', { theme: 'dark-luxury' })).status).toBe(200);
    const oct = formatMonthKey('2026-10');
    const octTotal = async () => (await call('GET', '/api/credit/settlements/suggestions')).body.months.find((m: { year: number; month: number }) => m.year === 2026 && m.month === 10).expenseTotal as number;
    const before = await octTotal();
    const s0 = db<State>(STATE(A.userId));

    await page.goto('/accounts?tab=credit');
    const panel = page.locator('.settle-panel');
    await expect(panel.getByRole('heading', { name: 'התאמת חיובי כרטיס בבנק לפירוט הכרטיס' })).toBeVisible();
    const shows = (v: number) => expect(panel.getByLabel(`הוצאות ${oct}: ${formatCurrency(v)}`, { exact: true })).toBeVisible();
    await shows(before);
    const region = (date: string) => panel.getByRole('region', { name: new RegExp(`^חיוב בבנק · ${esc(formatDate(date))}`) });

    // Side by side: the exact cycle, a difference, what the bank line names (shown only), the identity warnings.
    const exactLine = region('2026-10-16');
    await expect(exactLine).toContainText('סכום זהה');
    await expect(exactLine).toContainText('הפרש לא מוסבר');
    await expect(exactLine).toContainText('מוצג בלבד, לא משמש לזיהוי הכרטיס');
    await expect(region('2026-10-20')).toContainText('הפרש לא מוסבר');
    const warnings = panel.getByRole('list', { name: 'אזהרות זיהוי כרטיסים' });
    await expect(warnings).toContainText('הכרטיסים נשארים נפרדים');
    await expect(warnings).toContainText('לא תוקן אוטומטית');
    await expect(warnings).toContainText('לא ימולאו מקובץ בלי אישורך');
    await expect(panel).toContainText('כותרת הקובץ');
    await expect(panel).toContainText('הצעה — לא אומת');
    await expect(panel.getByText('ספרות לא ידועות').first()).toBeVisible();
    expect(await axe(page, '.settle-panel'), 'dark panel').toEqual([]);
    await panel.screenshot({ path: resolve(shots, 'c4-1-overview-dark.png') });

    // Exact pair: the preview writes nothing; approval stays disabled until she consents.
    await exactLine.getByRole('button', { name: new RegExp(`^תצוגה מקדימה: .* מול ויזה כאל ${esc(formatDate('2026-10-15'))}$`) }).click();
    const dialog = page.getByRole('dialog', { name: 'התאמת חיוב בבנק לסבב חיוב' });
    const previewBox = dialog.getByRole('region', { name: 'תצוגה מקדימה' });
    const approve = dialog.getByRole('button', { name: 'אישור ההתאמה' });
    const consent = dialog.getByRole('checkbox', { name: /^אני מאשרת/ });
    await expect(previewBox).toBeVisible();
    await expect(previewBox).toContainText(`הוצאות ${oct} עכשיו`);
    await expect(previewBox).toContainText(formatCurrency(before));
    await expect(previewBox).toContainText(formatCurrency(before - 1000));
    await expect(approve).toBeDisabled();
    await expect(dialog).toContainText('צריך לסמן את האישור המפורש.');
    await consent.check();
    await expect(approve).toBeEnabled();
    expect(db<State>(STATE(A.userId)), 'nothing written before her approval').toEqual(s0);
    expect(writes.filter((w) => /settlements\/(approve|reject|\d+\/revoke)/.test(w))).toEqual([]);
    expect(await axe(page, '[role="dialog"]'), 'dark dialog').toEqual([]);
    await dialog.screenshot({ path: resolve(shots, 'c4-2-preview-consent.png') });
    await approve.click();
    await expect(dialog).toBeHidden();
    await shows(before - 1000);
    expect(await octTotal()).toBe(before - 1000);
    const s1 = db<State>(STATE(A.userId));
    const exactMatch = s1.matches.find((m) => m.bankTransactionId === A.exact.bank)!;
    expect(exactMatch.status).toBe('approved');
    expect(s1.expenses.map((e) => e.slice(0, 3))).toEqual(s0.expenses.map((e) => e.slice(0, 3)));
    expect(s1.expenses.find((e) => e[0] === A.exact.expense)![3]).toBe(exactMatch.id);
    expect(s1.bank.find((b) => b[0] === A.exact.bank)!.slice(2, 4)).toEqual(['credit_card_settled', 'excluded']);
    expect(s1.bank.map((b) => [b[0], b[1], b[5], b[6]])).toEqual(s0.bank.map((b) => [b[0], b[1], b[5], b[6]]));
    for (const k of ['credit', 'cards', 'identifiers', 'budgets', 'categories']) expect(s1[k], k).toEqual(s0[k]);
    await expect(panel.getByRole('table')).toContainText('מאושרת');

    // A difference: nothing preselected, approval disabled until rows she picks explain it to the agora.
    await region('2026-10-20').getByRole('button', { name: new RegExp(`^הסבר ההפרש: .* ${esc(formatDate('2026-10-21'))}$`) }).click();
    const installment = dialog.getByRole('checkbox', { name: /רהיט — תשלום 2 מתוך 3/ });
    await expect(installment).not.toBeChecked();
    await expect(approve).toBeDisabled();
    await expect(dialog).toContainText('ההפרש עדיין לא מוסבר');
    await expect(dialog.getByRole('button', { name: 'תצוגה מקדימה', exact: true })).toBeDisabled();
    await installment.check();
    await expect(dialog).toContainText('ההפרש מוסבר עד האגורה');
    await dialog.getByRole('button', { name: 'תצוגה מקדימה', exact: true }).click();
    await expect(previewBox).toContainText('רהיט — תשלום 2 מתוך 3');
    await dialog.screenshot({ path: resolve(shots, 'c4-3-explained.png') });

    // The preview expires under a controlled clock: approval is disabled; a new preview restores it.
    await page.clock.fastForward('16:00');
    await expect(dialog.getByRole('alert')).toContainText('התצוגה המקדימה פגה');
    await expect(approve).toBeDisabled();
    await expect(consent).toBeDisabled();
    await dialog.getByRole('alert').getByRole('button', { name: 'תצוגה מקדימה חדשה' }).click();
    await expect(previewBox).toContainText('בתוקף עוד');

    // A row changes after the preview: the server answers 409, the screen says so, nothing is written.
    db(`await prisma.bankTransaction.update({where:{id:${A.explained.bank}},data:{reconcileStatus:'needs_review'}});return 0;`);
    await consent.check();
    await approve.click();
    await expect(dialog.getByRole('alert')).toContainText('הנתונים השתנו');
    await expect(previewBox).toHaveCount(0);
    expect(db<State>(STATE(A.userId)).matches.filter((m) => m.status === 'approved').length).toBe(1);
    await dialog.getByRole('alert').getByRole('button', { name: 'תצוגה מקדימה חדשה' }).click();
    await consent.check();
    await approve.click();
    await expect(dialog).toBeHidden();
    await shows(before - 1000 - 1420);

    // Reject: recorded, nothing else changes, and the pairing is no longer offered.
    const s2 = db<State>(STATE(A.userId));
    await region('2026-11-16').getByRole('button', { name: /^תצוגה מקדימה:/ }).click();
    await expect(previewBox).toBeVisible();
    await dialog.getByRole('button', { name: 'זו לא אותה התאמה — דחייה' }).click();
    await expect(dialog).toBeHidden();
    await expect(region('2026-11-16')).toContainText('דחית את ההתאמה הזו');
    const s3 = db<State>(STATE(A.userId));
    expect([s3.expenses, s3.bank]).toEqual([s2.expenses, s2.bank]);
    expect(s3.matches.at(-1)!.status).toBe('rejected');
    await shows(before - 1000 - 1420);
    await panel.screenshot({ path: resolve(shots, 'c4-4-after-decisions.png') });

    // Revoke the exact match: the lump counts again and the bank line regains its earlier meaning.
    await panel.getByRole('button', { name: `ביטול ההתאמה של ${formatCurrency(1000)} מ־${formatDate('2026-10-16')}` }).click();
    await page.getByRole('dialog', { name: 'ביטול התאמה' }).getByRole('button', { name: 'לבטל את ההתאמה' }).click();
    await shows(before - 1420);
    expect(await octTotal()).toBe(before - 1420);
    const s4 = db<State>(STATE(A.userId));
    expect(s4.matches.find((m) => m.id === exactMatch.id)!.status).toBe('revoked');
    expect(s4.expenses.find((e) => e[0] === A.exact.expense)).toEqual(s0.expenses.find((e) => e[0] === A.exact.expense));
    expect(s4.bank.find((b) => b[0] === A.exact.bank)).toEqual(s0.bank.find((b) => b[0] === A.exact.bank));

    // A changed expense makes the other match stale: shown as such, and the total counts the expense again.
    db(`const {expensesService}=require('./src/modules/expenses/expenses.service');await expensesService.update(${A.userId},${A.explained.expense},{amount:1410});return 0;`);
    await page.reload();
    await expect(panel.getByRole('table')).toContainText('לא בתוקף — הנתונים השתנו');
    await expect(panel.getByRole('table')).toContainText('סכום ההוצאה השתנה');
    await shows(before - 10);
    const s5 = db<State>(STATE(A.userId));
    for (const k of ['credit', 'cards', 'identifiers', 'budgets', 'categories']) expect(s5[k], k).toEqual(s0[k]);

    // Light theme and a phone: accessible, no horizontal overflow.
    expect((await call('PATCH', '/api/settings', { theme: 'light' })).status).toBe(200);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await shows(before - 10);
    expect(await axe(page, '.settle-panel'), 'light panel').toEqual([]);
    await panel.screenshot({ path: resolve(shots, 'c4-5-light.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await shows(before - 10);
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await panel.screenshot({ path: resolve(shots, 'c4-6-mobile.png') });
    writeFileSync(resolve(shots, 'c4-writes.json'), JSON.stringify(writes, null, 1));

    // Another owner sees only her own line and cannot touch the first owner's rows or matches.
    const ctxB = await browser.newContext({ baseURL: onUrl, viewport, locale: 'he-IL' });
    await ctxB.addCookies([{ name: 'mj_session', value: B.token, url: onUrl, httpOnly: true, sameSite: 'Lax' }]);
    const pageB = await ctxB.newPage();
    await pageB.goto('/accounts?tab=credit');
    const panelB = pageB.locator('.settle-panel');
    await expect(panelB.getByRole('region', { name: /^חיוב בבנק/ })).toHaveCount(1);
    await expect(panelB).toContainText('5050');
    await expect(panelB).not.toContainText('3704');
    await expect(panelB).toContainText('עוד אין התאמות.');
    const callB = await session(pageB, onUrl);
    const matchA = s5.matches.find((m) => m.status === 'stale')!;
    expect((await callB('POST', `/api/credit/settlements/${matchA.id}/revoke`, { version: matchA.version })).status).toBe(404);
    expect((await callB('POST', '/api/credit/settlements/preview', { bankTransactionId: A.nov.bank, cardId: 1, chargeDate: '2026-11-15', explanationIds: [] })).status).toBe(404);
    expect((await callB('GET', '/api/credit/settlements')).body).toEqual([]);
    await ctxB.close();

    // The same owner against the flag-off server: she can look and preview, never approve or reject.
    const sB = db<State>(STATE(B.userId));
    const ctxOff = await browser.newContext({ baseURL: offUrl, viewport, locale: 'he-IL' });
    await ctxOff.addCookies([{ name: 'mj_session', value: B.token, url: offUrl, httpOnly: true, sameSite: 'Lax' }]);
    const pageOff = await ctxOff.newPage();
    await pageOff.goto('/accounts?tab=credit');
    const panelOff = pageOff.locator('.settle-panel');
    await expect(panelOff.getByRole('status').filter({ hasText: 'ההתאמה כבויה כרגע' })).toBeVisible();
    await panelOff.getByRole('button', { name: /^תצוגה מקדימה:/ }).click();
    const dialogOff = pageOff.getByRole('dialog', { name: 'התאמת חיוב בבנק לסבב חיוב' });
    await expect(dialogOff.getByRole('region', { name: 'תצוגה מקדימה' })).toBeVisible();
    await expect(dialogOff.getByRole('checkbox', { name: /^אני מאשרת/ })).toBeDisabled();
    await expect(dialogOff.getByRole('button', { name: 'אישור ההתאמה' })).toBeDisabled();
    await expect(dialogOff.getByRole('button', { name: 'זו לא אותה התאמה — דחייה' })).toBeDisabled();
    await dialogOff.screenshot({ path: resolve(shots, 'c4-7-flag-off.png') });
    const callOff = await session(pageOff, offUrl);
    const input = { bankTransactionId: B.exact.bank, cardId: (db<{ id: number }>(`return await prisma.creditCard.findFirst({where:{userId:${B.userId}},select:{id:true}});`)).id, chargeDate: '2026-10-15', explanationIds: [] };
    const token = (await callOff('POST', '/api/credit/settlements/preview', input)).body.token as string;
    expect((await callOff('POST', '/api/credit/settlements/approve', { ...input, token, consent: true })).status).toBe(403);
    expect((await callOff('POST', '/api/credit/settlements/reject', { ...input, token })).status).toBe(403);
    expect(db<State>(STATE(B.userId)), 'flag off: nothing written').toEqual(sB);
    await ctxOff.close();
  } finally {
    await ctx.close();
    db(`await prisma.user.deleteMany({where:{id:{in:[${A.userId},${B.userId}]}}});return 0;`);
  }
});
