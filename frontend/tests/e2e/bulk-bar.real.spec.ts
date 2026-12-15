import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// Category selection bars against the real API with a disposable synthetic user — run on the mobile and desktop projects.
// M8 measured two defects (the ledger and bank bars overlapping; the incomes bar scrolling away); M9.1 asserts them:
// every bar stays sticky below the header, in the viewport, without horizontal overflow; two bars stack without
// overlapping; the bank bar works on its own; the incomes bar stays visible.
test.skip(process.env.MONEY_JUNGLE_REAL_E2E !== '1', 'Requires the local API and database');
const backend = resolve(process.cwd(), '../backend');
function fixture(code: string) {
 return execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', `
  const {prisma}=require('./src/config/database');
  (async()=>{${code}})().finally(()=>prisma.$disconnect()).catch(e=>{console.error(e);process.exitCode=1});
 `], { cwd: backend, encoding: 'utf8', env: process.env });
}
const bars = (p: Page) => p.evaluate(() => {
 const head = document.querySelector('.layout-topbar')?.getBoundingClientRect().bottom ?? 0;
 return { head, vw: document.documentElement.clientWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  rects: [...document.querySelectorAll('.bulk-category-bar')].map((b) => { const r = b.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }) };
});

test('Category bars stay below the header, stack without overlapping, and stay in view without horizontal overflow', async ({ page, context }) => {
 test.setTimeout(120000);
 const month = new Date().toISOString().slice(0, 7);
 const ids = JSON.parse(fixture(`
  const crypto=require('node:crypto');const token=crypto.randomBytes(32).toString('hex');
  const user=await prisma.user.create({data:{name:'__m8_mobile_test',email:crypto.randomUUID()+'@example.test'}});
  const u=user.id;
  await prisma.gateSession.create({data:{userId:u,tokenHash:crypto.createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+900000)}});
  const acct=(await prisma.bankAccount.create({data:{userId:u,bankName:'בנק',accountName:'עו"ש'}})).id;
  for(let i=1;i<=8;i++){const description='קיוסק נייד '+i;const day=new Date('${month}-01');
   const e=await prisma.expense.create({data:{userId:u,amount:10+i,businessName:description,description,expenseDate:day,source:'bank_import'}});
   await prisma.bankTransaction.create({data:{userId:u,bankAccountId:acct,transactionDate:day,amount:10+i,type:'withdrawal',description,lineKind:'standard',reconcileStatus:'done',resolution:'expense',linkedExpenseId:e.id}});}
  await prisma.income.create({data:{userId:u,amount:500,type:'extra',description:'הכנסת בדיקה',incomeDate:new Date('${month}-01')}});
  console.log(JSON.stringify({userId:u,token}));
 `).trim());
 try {
  await context.addCookies([{ name: 'mj_session', value: ids.token, url: 'http://127.0.0.1:5174', httpOnly: true, sameSite: 'Lax' }]);
  await page.goto(`/transactions?tab=expenses&month=${month}`);
  await page.getByRole('checkbox', { name: /^בחירת קיוסק נייד 1 \d{2}\.\d{2}\.\d{4}$/ }).check();
  const bar = page.getByRole('region', { name: 'שיוך הנבחרים לקטגוריה' });
  await expect(bar).toContainText('1 נבחרו');
  const g = await page.evaluate(() => {
   const b = document.querySelector('.bulk-category-bar') as HTMLElement, h = document.querySelector('.layout-topbar') as HTMLElement | null;
   return { position: getComputedStyle(b).position, top: parseFloat(b.style.top || '0'), header: h ? Math.round(h.getBoundingClientRect().height) : 0, dir: getComputedStyle(b).direction };
  });
  expect(g).toMatchObject({ position: 'sticky', dir: 'rtl' });
  expect(g.top).toBe(g.header);
  await page.evaluate(() => window.scrollBy(0, 600));
  const m = await bars(page);
  expect(m.overflow).toBeLessThanOrEqual(1);
  expect(m.rects).toHaveLength(1);
  expect(m.rects[0]!.top).toBeGreaterThanOrEqual(m.head - 1);
  expect(m.rects[0]!.left).toBeGreaterThanOrEqual(-1);
  expect(m.rects[0]!.right).toBeLessThanOrEqual(m.vw + 1);
  await expect(bar.getByRole('button', { name: 'שיוך 1 נבחרים לקטגוריה…' })).toBeInViewport();

  // A second selection in the bank panel shows its own bar; the two stack below the header and never overlap.
  const panelBox = page.getByRole('checkbox', { name: /^בחירת קיוסק נייד 2 \d{4}-\d{2}-\d{2}/ });
  await panelBox.scrollIntoViewIfNeeded();
  await panelBox.check();
  await expect(page.locator('.bulk-category-bar')).toHaveCount(2);
  await page.evaluate(() => window.scrollBy(0, 200));
  const both = await bars(page);
  expect(both.rects).toHaveLength(2);
  const [a, b] = [...both.rects].sort((x, y) => x.top - y.top);
  expect(both.overflow).toBeLessThanOrEqual(1);
  expect(a!.top).toBeGreaterThanOrEqual(both.head - 1); // never under the header
  expect(b!.top).toBeGreaterThanOrEqual(a!.bottom - 1); // never over the other bar
  for (const r of both.rects) { expect(r.left).toBeGreaterThanOrEqual(-1); expect(r.right).toBeLessThanOrEqual(both.vw + 1); }
  await expect(bar.getByRole('button', { name: 'שיוך 1 נבחרים לקטגוריה…' })).toBeInViewport();
  const bankBar = page.getByRole('region', { name: 'שיוך הנבחרים מהבנק לקטגוריה' });
  await expect(bankBar.getByRole('button', { name: 'שיוך 1 נבחרים לקטגוריה…' })).toBeInViewport();

  // The bank bar on its own: with the ledger selection cleared it moves up to the header and stays in view while scrolling.
  const ledgerBox = page.getByRole('checkbox', { name: /^בחירת קיוסק נייד 1 \d{2}\.\d{2}\.\d{4}$/ });
  await ledgerBox.scrollIntoViewIfNeeded();
  await ledgerBox.uncheck();
  await expect(page.locator('.bulk-category-bar')).toHaveCount(1);
  await panelBox.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 300));
  const alone = await bars(page);
  expect(alone.rects).toHaveLength(1);
  expect(Math.abs(alone.rects[0]!.top - alone.head)).toBeLessThanOrEqual(1);
  expect(alone.overflow).toBeLessThanOrEqual(1);
  await expect(bankBar.getByRole('button', { name: 'שיוך 1 נבחרים לקטגוריה…' })).toBeInViewport();
  await expect(panelBox).toBeChecked(); // its own selection, untouched by the ledger's

  // The incomes bar stays below the header and in view while scrolling.
  await page.goto(`/transactions?tab=incomes&month=${month}`);
  await page.getByRole('checkbox', { name: /^בחירת הכנסת בדיקה \d{2}\.\d{2}\.\d{4}$/ }).check();
  await expect(page.getByRole('region', { name: 'שיוך הנבחרים לקטגוריה' })).toContainText('1 נבחרו');
  await page.evaluate(() => window.scrollBy(0, 600));
  const inc = await bars(page);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0); // the page did scroll
  expect(inc.rects).toHaveLength(1);
  expect(inc.rects[0]!.top).toBeGreaterThanOrEqual(inc.head - 1);
  expect(inc.overflow).toBeLessThanOrEqual(1);
  await expect(page.getByRole('region', { name: 'שיוך הנבחרים לקטגוריה' }).getByRole('button', { name: 'שיוך 1 נבחרים' })).toBeInViewport();
 } finally {
  fixture(`await prisma.user.deleteMany({where:{id:${Number(ids.userId)},name:'__m8_mobile_test'}});`);
 }
});
