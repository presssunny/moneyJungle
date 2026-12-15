import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// M7.5b real-browser check. Opt in with MONEY_JUNGLE_REAL_E2E=1 and the local API/database running.
// A disposable synthetic user only; no API is mocked — every request goes through Vite's proxy to the real backend.
test.skip(process.env.MONEY_JUNGLE_REAL_E2E !== '1', 'Requires the local API and database');
const backend = resolve(process.cwd(), '../backend');
function fixture(code: string) {
 return execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', `
  const {prisma}=require('./src/config/database');
  (async()=>{${code}})().finally(()=>prisma.$disconnect()).catch(e=>{console.error(e);process.exitCode=1});
 `], { cwd: backend, encoding: 'utf8', env: process.env });
}

test('Real category assignment: row and bulk control, four scopes, preview, manual protection, undo, sticky bar, loan labels', async ({ page, context }) => {
 test.setTimeout(180000);
 const month = new Date().toISOString().slice(0, 7);
 const ids = JSON.parse(fixture(`
  const crypto=require('node:crypto');const token=crypto.randomBytes(32).toString('hex');
  const user=await prisma.user.create({data:{name:'__m75b_browser_test',email:crypto.randomUUID()+'@example.test'}});
  const u=user.id;
  await prisma.gateSession.create({data:{userId:u,tokenHash:crypto.createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+900000)}});
  const cat=async(name)=>(await prisma.category.create({data:{userId:u,name,type:'expense'}})).id;
  const out={userId:u,token,catA:await cat('מאפה בדיקה'),catB:await cat('ידני בדיקה'),catC:await cat('שונות בדיקה')};
  const acct=(await prisma.bankAccount.create({data:{userId:u,bankName:'בנק',accountName:'עו"ש'}})).id;
  const bank=async(key,description,day,amount,categoryId)=>{const e=await prisma.expense.create({data:{userId:u,amount,categoryId,businessName:description,description,expenseDate:new Date(day),source:'bank_import'}});
   await prisma.bankTransaction.create({data:{userId:u,bankAccountId:acct,transactionDate:new Date(day),amount,type:'withdrawal',description,lineKind:'standard',reconcileStatus:'done',resolution:'expense',linkedExpenseId:e.id,categoryId}});out[key]=e.id;};
  await bank('s1','מאפיית הבדיקה 12','${month}-01',40,null);
  await bank('h1','מאפיית הבדיקה 77','2025-05-10',60,null);
  await bank('m1','מאפיית הבדיקה','2026-02-02',33,out.catB);
  await bank('a1','מאפיית הבדיקה בעיר','2026-03-03',22,null);
  await bank('b1','חנות ספרים א','${month}-01',50,null);
  await bank('k1','קיוסק בדיקה','${month}-01',12,null);
  await bank('kh','קיוסק בדיקה','2025-01-01',14,null);
  await bank('f1','דלק בדיקה','${month}-01',200,null);
  await bank('g1','גן בדיקה','${month}-01',300,null);
  await bank('gh','גן בדיקה','2025-02-02',310,null);
  const imp=await prisma.creditImport.create({data:{userId:u,fileName:'e2e.xlsx',importMonth:8,importYear:2024,status:'confirmed'}});
  out.h2=(await prisma.creditTransaction.create({data:{userId:u,creditImportId:imp.id,transactionDate:new Date('2024-08-08'),billingDate:new Date('2024-08-08'),chargeDate:new Date('2024-08-08'),businessName:'מאפיית-הבדיקה',amount:25,transactionType:'regular'}})).id;
  const day=(n)=>new Date(Date.now()-n*864e5);
  const loan=await prisma.loan.create({data:{userId:u,loanName:'הלוואת בדיקה',loanType:'bank',monthlyPayment:1000,startDate:day(120),loanNumber:'7701',scheduleSource:'bank_file',currentBalance:8000}});
  out.loan=loan.id;out.acct=acct;
  out.entry1=(await prisma.loanScheduleEntry.create({data:{loanId:loan.id,paymentNumber:1,paymentDate:day(60),principal:900,interest:100,total:1000,balanceAfter:9100}})).id;
  await prisma.loanScheduleEntry.create({data:{loanId:loan.id,paymentNumber:2,paymentDate:day(30),principal:900,interest:100,total:1000,balanceAfter:8200}});
  console.log(JSON.stringify(out));
 `).trim());
 const state = () => JSON.parse(fixture(`
  const u=${Number(ids.userId)};const e=await prisma.expense.findMany({where:{userId:u},select:{id:true,categoryId:true}});
  const c=await prisma.creditTransaction.findMany({where:{userId:u},select:{id:true,categoryId:true}});
  const rules=await prisma.categoryRule.findMany({where:{userId:u},select:{keyword:true,matchType:true,categoryId:true}});
  const markers=await prisma.commitmentDecision.count({where:{userId:u,eventKey:{startsWith:'category-manual:'}}});
  const {buildRuleCategorizer}=require('./src/modules/categories/categorization.service');const cz=await buildRuleCategorizer(u);
  console.log(JSON.stringify({e:Object.fromEntries(e.map(x=>[x.id,x.categoryId])),c:Object.fromEntries(c.map(x=>[x.id,x.categoryId])),rules,markers,
   future:{bakery:cz('מאפיית הבדיקה 999'),kindergarten:cz('גן בדיקה סניף 2')}}));
 `).trim());
 const ledger = async (p: Page) => { await p.goto(`/transactions?tab=expenses&month=${month}`);await expect(p.getByRole('button', { name: /^שינוי קטגוריה: מאפיית הבדיקה 12/ })).toBeVisible(); };
 const noHorizontalOverflow = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
 try {
  await context.addCookies([{ name: 'mj_session', value: ids.token, url: 'http://127.0.0.1:5174', httpOnly: true, sameSite: 'Lax' }]);

  // 1) Individual control in the row, scope 4 (the default): preview, approved alias, manual row protected, then apply.
  await ledger(page);
  await page.getByRole('button', { name: /^שינוי קטגוריה: מאפיית הבדיקה 12/ }).click();
  const dialog = page.getByRole('dialog', { name: 'שיוך לקטגוריה' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /כל התנועות התואמות — מהעבר ומהעתיד/ })).toBeDisabled(); // no rule without a category
  await dialog.getByLabel('קטגוריה', { exact: true }).selectOption({ label: 'מאפה בדיקה' });
  await expect(dialog.getByRole('radio', { name: /כל התנועות התואמות — מהעבר ומהעתיד/ })).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'לאשר ולשייך 3 תנועות' })).toBeEnabled();
  await expect(dialog).toContainText('בנק: 1');
  await expect(dialog).toContainText('אשראי: 1');
  await expect(dialog).toContainText('הן לא ישתנו');
  await noHorizontalOverflow(page);
  // An approved spelling stays visible and checked after the preview refreshes (M8), once, with its last count;
  // unchecking it shrinks the preview again and re-checking restores it.
  const alias = dialog.getByRole('checkbox', { name: /מאפיית הבדיקה בעיר/ });
  await alias.check();
  await expect(dialog.getByRole('button', { name: 'לאשר ולשייך 4 תנועות' })).toBeEnabled();
  await expect(alias).toBeVisible();
  await expect(alias).toBeChecked();
  await expect(alias).toHaveCount(1);
  await expect(dialog.getByText('מאפיית הבדיקה בעיר (1)')).toBeVisible();
  await alias.uncheck();
  await expect(dialog.getByRole('button', { name: 'לאשר ולשייך 3 תנועות' })).toBeEnabled();
  await expect(alias).not.toBeChecked();
  await alias.check();
  await expect(dialog.getByRole('button', { name: 'לאשר ולשייך 4 תנועות' })).toBeEnabled();
  await expect(alias).toBeChecked();
  await dialog.getByRole('button', { name: 'לאשר ולשייך 4 תנועות' }).click();
  await expect(dialog).toBeHidden();
  let s = await state();
  expect([s.e[ids.s1], s.e[ids.h1], s.e[ids.a1], s.c[ids.h2], s.e[ids.m1]]).toEqual([ids.catA, ids.catA, ids.catA, ids.catA, ids.catB]);
  expect(s.rules.filter((r: { matchType: string; categoryId: number }) => r.matchType === 'exact' && r.categoryId === ids.catA)).toHaveLength(2);
  expect(s.future.bakery).toBe(ids.catA); // the next import of that merchant

  // 2) Undo from the rules page history: everything back, rules gone, the protected manual row untouched.
  await page.goto('/settings?tab=categories');
  const history = page.getByRole('row').filter({ hasText: 'מאפה בדיקה' }).filter({ hasText: 'בתוקף' });
  await history.getByRole('button', { name: 'ביטול' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'לבטל' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'מאפה בדיקה' }).filter({ hasText: 'בוטל' })).toBeVisible();
  s = await state();
  expect([s.e[ids.s1], s.e[ids.h1], s.e[ids.a1], s.c[ids.h2], s.e[ids.m1]]).toEqual([null, null, null, null, ids.catB]);
  expect(s.rules).toHaveLength(0);

  // 3) Bulk: the bar is sticky right below the header, nothing overflows; scope 2 (history, no rule); undo from the bar.
  await ledger(page);
  // The ledger's own checkboxes (dd.mm.yyyy); the bank panel on the same page lists the same bank rows with ISO dates.
  await page.getByRole('checkbox', { name: /^בחירת חנות ספרים א \d{2}\.\d{2}\.\d{4}$/ }).check();
  await page.getByRole('checkbox', { name: /^בחירת קיוסק בדיקה \d{2}\.\d{2}\.\d{4}$/ }).check();
  const bar = page.getByRole('region', { name: 'שיוך הנבחרים לקטגוריה' });
  await expect(bar).toContainText('2 נבחרו');
  const geometry = await page.evaluate(() => {
   const b = document.querySelector('.bulk-category-bar') as HTMLElement, h = document.querySelector('.layout-topbar') as HTMLElement | null;
   return { position: getComputedStyle(b).position, top: parseFloat(b.style.top || '0'), header: h ? Math.round(h.getBoundingClientRect().height) : 0, dir: getComputedStyle(b).direction };
  });
  expect(geometry).toMatchObject({ position: 'sticky', dir: 'rtl' });
  expect(geometry.top).toBe(geometry.header);
  await page.mouse.wheel(0, 600);
  const box = (await bar.boundingBox())!, head = await page.evaluate(() => document.querySelector('.layout-topbar')?.getBoundingClientRect().bottom ?? 0);
  expect(box.y).toBeGreaterThanOrEqual(head - 1); // never under the header
  await expect(bar.getByRole('button', { name: 'שיוך 2 נבחרים לקטגוריה…' })).toBeInViewport();
  await noHorizontalOverflow(page);
  await bar.getByRole('button', { name: 'שיוך 2 נבחרים לקטגוריה…' }).click();
  await dialog.getByLabel('קטגוריה', { exact: true }).selectOption({ label: 'שונות בדיקה' });
  await dialog.getByRole('radio', { name: /כל התנועות התואמות מהעבר/ }).check();
  await dialog.getByRole('button', { name: 'לאשר ולשייך 3 תנועות' }).click();
  await expect(dialog).toBeHidden();
  s = await state();
  expect([s.e[ids.b1], s.e[ids.k1], s.e[ids.kh]]).toEqual([ids.catC, ids.catC, ids.catC]);
  expect(s.rules).toHaveLength(0);
  await bar.getByRole('button', { name: 'ביטול השיוך' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'לבטל' }).click();
  await expect.poll(async () => { const x = await state();return [x.e[ids.b1], x.e[ids.k1], x.e[ids.kh]]; }).toEqual([null, null, null]);

  // 4) Scope 1 (only this row) and scope 3 (this row and future imports, history untouched).
  await ledger(page);
  await page.getByRole('button', { name: /^שינוי קטגוריה: דלק בדיקה/ }).click();
  await dialog.getByLabel('קטגוריה', { exact: true }).selectOption({ label: 'שונות בדיקה' });
  await dialog.getByRole('radio', { name: /רק התנועות שנבחרו/ }).check();
  await dialog.getByRole('button', { name: 'לאשר ולשייך 1 תנועות' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: /^שינוי קטגוריה: גן בדיקה/ }).click();
  await dialog.getByLabel('קטגוריה', { exact: true }).selectOption({ label: 'שונות בדיקה' });
  await dialog.getByRole('radio', { name: /התנועות שנבחרו ותנועות עתידיות/ }).check();
  await expect(dialog).toContainText('כלל לתנועות עתידיות');
  await dialog.getByRole('button', { name: 'לאשר ולשייך 1 תנועות' }).click();
  await expect(dialog).toBeHidden();
  s = await state();
  expect([s.e[ids.f1], s.e[ids.g1], s.e[ids.gh]]).toEqual([ids.catC, ids.catC, null]);
  expect(s.rules).toEqual([{ keyword: 'גן בדיקה', matchType: 'exact', categoryId: ids.catC }]);
  expect(s.future.kindergarten).not.toBe(ids.catC); // an exact merchant rule never reaches another branch name
  expect(s.markers).toBeGreaterThanOrEqual(2); // both rows remembered as her own choice

  // 5) Loan labels: never "verified against the bank"; incomplete verification is said plainly.
  await page.goto('/accounts?tab=loans');
  const loan = page.getByRole('region', { name: /^התאמת הלוואת בדיקה/ });
  await expect(loan).toContainText('יתרה מחושבת מתשלומים שאומתו');
  await expect(loan).not.toContainText('יתרה מאומתת מול הבנק');
  await expect(loan).toContainText('אין עדיין תשלום מאומת מול הבנק');
  fixture(`
   const {loanReconciliation}=require('./src/modules/loans/loanReconciliation.service');
   const entry=await prisma.loanScheduleEntry.findUniqueOrThrow({where:{id:${Number(ids.entry1)}}});
   const b=await prisma.bankTransaction.create({data:{userId:${Number(ids.userId)},bankAccountId:${Number(ids.acct)},transactionDate:entry.paymentDate,amount:1000,type:'withdrawal',description:'הלוואה 7701',lineKind:'loan_mixed',loanRef:'7701',reconcileStatus:'done'}});
   await loanReconciliation.match(${Number(ids.userId)},{entryId:entry.id,bankTransactionIds:[b.id],confirm:true});
  `);
  await page.reload();
  await expect(loan).toContainText('אימות חלקי: 1 מתוך 2');
  await expect(loan).toContainText('לא יתרה שהבנק אישר');
  await expect(loan).not.toContainText('יתרה מאומתת מול הבנק');
 } finally {
  fixture(`await prisma.user.deleteMany({where:{id:${Number(ids.userId)},name:'__m75b_browser_test'}});`);
 }
});
