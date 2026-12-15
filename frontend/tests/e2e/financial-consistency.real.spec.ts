import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// M7.5 real-browser check. Opt in with MONEY_JUNGLE_REAL_E2E=1 and the local API/database running.
// A disposable synthetic user only; no API is mocked — every request goes through Vite's proxy to the real backend.
test.skip(process.env.MONEY_JUNGLE_REAL_E2E !== '1', 'Requires the local API and database');
const backend = resolve(process.cwd(), '../backend');
function fixture(code: string) {
 return execFileSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', `
  const {prisma}=require('./src/config/database');
  (async()=>{${code}})().finally(()=>prisma.$disconnect()).catch(e=>{console.error(e);process.exitCode=1});
 `], { cwd: backend, encoding: 'utf8', env: process.env });
}

test('Real financial consistency: alerts centre, card billing dialog and dashboard summary', async ({ page, context }, testInfo) => {
 test.setTimeout(90000);
 const identity = JSON.parse(fixture(`
  const crypto=require('node:crypto');const token=crypto.randomBytes(32).toString('hex');
  const user=await prisma.user.create({data:{name:'__m75_browser_test',email:crypto.randomUUID()+'@example.test'}});
  await prisma.gateSession.create({data:{userId:user.id,tokenHash:crypto.createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+600000)}});
  const day=(n)=>new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),new Date().getUTCDate()+n));
  const card=await prisma.creditCard.create({data:{userId:user.id,name:'כרטיס בדיקה',issuer:'ויזה',lastFour:'7777'}});
  const imp=await prisma.creditImport.create({data:{userId:user.id,fileName:'e2e.xlsx',importMonth:1,importYear:2027,status:'confirmed'}});
  await prisma.creditTransaction.create({data:{userId:user.id,cardId:card.id,creditImportId:imp.id,transactionDate:day(-20),billingDate:day(10),chargeDate:day(10),businessName:'חנות',amount:320,transactionType:'regular'}});
  await prisma.reminder.create({data:{userId:user.id,title:'ביטוח בדיקה',eventDate:day(3),type:'expected_expense'}});
  console.log(JSON.stringify({userId:user.id,token,cardId:card.id}));
 `).trim());
 try {
  await context.addCookies([{ name: 'mj_session', value: identity.token, url: 'http://127.0.0.1:5174', httpOnly: true, sameSite: 'Lax' }]);
  const { csrfToken } = await (await page.request.get('/api/gate/session')).json();
  const headers = { 'X-CSRF-Token': csrfToken };

  // Alerts centre: an unknown amount reads as unknown, with its certainty; hiding asks first and is kept, not deleted.
  await page.goto('/alerts');
  const reminder = page.locator('.alert-card').filter({ hasText: 'תזכורת: ביטוח בדיקה' });
  await expect(reminder).toBeVisible();
  await expect(reminder).toContainText('סכום לא ידוע');
  await expect(reminder.locator('.uncert-badge-unknown')).toBeVisible();
  await expect(page.locator('.alert-card').filter({ hasText: 'מודל החיוב לא ידוע' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('m75-alerts.png'), fullPage: true });
  await reminder.getByRole('button', { name: 'הסתרה' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'להסתיר' }).click();
  await expect(reminder).toHaveCount(0);
  const hidden = (await (await page.request.get('/api/alerts?includeHidden=1', { headers })).json()).alerts.find((a: { title: string }) => a.title === 'תזכורת: ביטוח בדיקה');
  expect(hidden.state).toBe('dismissed');

  // Card billing: terms saved through the real form; ending them uses the accessible dialog, not window.prompt.
  let nativeDialog = false;
  page.on('dialog', (d) => { nativeDialog = true; void d.dismiss(); });
  await page.goto('/accounts?tab=credit');
  const section = page.getByRole('region', { name: 'חיוב כרטיס 7777' });
  await section.getByText('תנאי חיוב לפי תאריך').click();
  await section.getByLabel('מתאריך').fill('2026-01-01');
  await section.getByRole('button', { name: 'שמירת תנאים' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'לאשר' }).click();
  await expect(section.getByRole('button', { name: 'סיום תקופה' })).toBeVisible();
  await section.getByRole('button', { name: 'סיום תקופה' }).click();
  const modal = page.getByRole('dialog', { name: 'סיום תקופת תנאים' });
  await expect(modal).toBeVisible();
  await modal.getByLabel('תאריך סיום').fill('2026-06-30');
  await modal.getByRole('button', { name: 'המשך' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'לאשר' }).click();
  await expect.poll(async () => (await (await page.request.get('/api/credit/billing', { headers })).json()).cards[0].termsHistory[0]?.effectiveTo).toBe('2026-06-30');
  expect(nativeDialog).toBe(false);
  await page.screenshot({ path: testInfo.outputPath('m75-credit.png'), fullPage: true });

  // Dashboard: the notification summary and the card notice render from the same live data.
  await page.goto('/');
  await expect(page.getByText(/^התראות — \d+ פעילות/)).toBeVisible();
  await expect(page.getByText('כרטיסי אשראי — חוב וחיוב הבא')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('m75-dashboard.png'), fullPage: true });

  // The forecast window carries the card bill as an estimate, from the same projection.
  const upcoming = (await (await page.request.get('/api/credit/billing', { headers })).json()).cards[0].futureCharges;
  expect(upcoming).toMatchObject({ count: 1, amount: 320 });
 } finally {
  fixture(`await prisma.user.deleteMany({where:{id:${Number(identity.userId)},name:'__m75_browser_test'}});`);
 }
});
