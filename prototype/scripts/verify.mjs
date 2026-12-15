// Run while `npx vite` is serving http://127.0.0.1:5180. Not run by the author of the prototype.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "http://127.0.0.1:5180";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "screenshots");
mkdirSync(OUT, { recursive: true });

// Mirrors src/app/registry.ts ALL_ROUTES (App.tsx 1:1, incl. legacy redirects and the unknown route).
const ROUTES = [
  "/", "/login", "/gate", "/onboarding",
  "/transactions?tab=expenses", "/transactions?tab=incomes",
  "/budgets?tab=month", "/budgets?tab=plan", "/budgets?tab=history",
  "/accounts?tab=credit", "/accounts?tab=bank", "/accounts?tab=reconcile", "/accounts?tab=connections", "/accounts?tab=loans",
  "/accounts?tab=savings", "/accounts?tab=assets",
  "/reports?tab=monthly", "/reports?tab=comparison", "/reports?tab=forecast",
  "/commitments?tab=agenda", "/commitments?tab=calendar", "/commitments?tab=recurring", "/commitments?tab=subscriptions",
  "/settings?tab=preferences", "/settings?tab=categories", "/settings?tab=payment-methods", "/settings?tab=family",
  "/imports", "/data", "/documents", "/review", "/check-in", "/assistant", "/alerts", "/activity", "/manage",
  "/incomes", "/expenses", "/credit", "/bank", "/recurring", "/subscriptions", "/loans", "/savings", "/calendar", "/comparison", "/categories", "/payment-methods", "/family",
  "/crm", "/crm/customers", "/crm/customers/1", "/no-such-route",
];
const ERROR_TEXT = "אירעה שגיאה בלתי צפויה";
const failures = [];
let checks = 0;
const check = (ok, label) => { checks += 1; if (!ok) failures.push(label); console.log(`${ok ? "PASS" : "FAIL"}  ${label}`); };

async function open(browser, { width, height, theme = "neon-purple", scenario = "complete" }) {
  const context = await browser.newContext({ viewport: { width, height }, locale: "he-IL" });
  await context.addInitScript(({ theme: t, scenario: s }) => {
    try {
      localStorage.setItem("pj_theme", t);
      localStorage.setItem("pj_scenario", s);
      localStorage.setItem("pj_month", "2026-12");
      localStorage.setItem("pj_login", "1");
      localStorage.removeItem("mj_privacy_hidden");
    } catch { /* storage blocked */ }
  }, { theme, scenario });
  const page = await context.newPage();
  const log = { api: [], errors: [] };
  page.on("request", (req) => { try { if (new URL(req.url()).pathname.startsWith("/api")) log.api.push(req.url()); } catch { /* ignore */ } });
  page.on("console", (m) => { if (m.type() === "error") log.errors.push(m.text()); });
  page.on("pageerror", (e) => log.errors.push(`pageerror: ${e.message}`));
  return { context, page, log };
}

async function go(page, path) {
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#root > *", { timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 10000 });
  await page.waitForTimeout(150);
}

async function shot(page, name, path, prep) {
  try {
    await go(page, path);
    if (prep) await prep(page);
    await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
    console.log(`shot  ${name}`);
  } catch (e) {
    failures.push(`screenshot ${name}: ${e.message}`);
    console.log(`FAIL  screenshot ${name}: ${e.message}`);
  }
}


// ---- M3 helpers ----
const settle = async (page) => {
  await page.waitForTimeout(90);
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 10000 });
  await page.waitForTimeout(150);
};
// Client-side navigation: a full page load would reseed the in-memory store.
async function nav(page, path) {
  await page.evaluate((p) => { window.history.pushState({}, "", p); window.dispatchEvent(new PopStateEvent("popstate", { state: {} })); }, path);
  await settle(page);
}
const money = (text) => {
  const digits = text.replace(/[^\d.]/g, "");
  if (!digits) return Number.NaN;
  const n = Number(digits);
  return /[\u2212-]/.test(text) ? -n : n;
};
const readMoney = async (page, testId) => money(await page.locator(`[data-testid="${testId}"]`).first().innerText());
const dialogOf = (page) => page.getByRole("dialog").last();
const toastOf = (page, text) => page.locator(".pj-toast", { hasText: text });
const ONLY = new Set((process.env.ONLY_CASES || "").split(",").filter(Boolean));
const want = (n) => ONLY.size === 0 || ONLY.has(String(n));
const caseRun = async (name, fn) => {
  if (!want(name.replace("case ", ""))) return;
  try { await fn(); } catch (e) { check(false, `${name}: exception ${String(e.message).split("\n")[0].slice(0, 160)}`); }
};
const overlap = (a, b) => !!a && !!b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const browser = await chromium.launch({ headless: true });

// Case 1: every registered route renders without the error boundary, without /api requests and without console errors.
if (want(1)) {
  const { context, page, log } = await open(browser, { width: 1280, height: 800 });
  for (const route of ROUTES) {
    log.api.length = 0;
    log.errors.length = 0;
    let boundary = false;
    try {
      await go(page, route);
      boundary = (await page.locator("body").innerText()).includes(ERROR_TEXT);
    } catch (e) {
      log.errors.push(`navigation: ${e.message}`);
    }
    check(!boundary && log.api.length === 0 && log.errors.length === 0, `route ${route}${boundary ? " [error boundary]" : ""}${log.api.length ? ` [api: ${log.api[0]}]` : ""}${log.errors.length ? ` [console: ${log.errors[0].slice(0, 120)}]` : ""}`);
  }
  await context.close();
}

// Case 2: phone contract and the "unknown is never zero" rule.
if (want(2)) {
  const { context, page } = await open(browser, { width: 390, height: 844 });
  await go(page, "/");
  check((await page.locator("nav.pj-bottom-nav > *").count()) === 5, "phone: bottom bar has exactly 5 items");
  const box = await page.locator(".pj-balance").boundingBox();
  check(!!box && box.y >= 0 && box.y + box.height <= 844, "phone: balance strip is inside the first viewport");
  check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), "phone: home has no horizontal scroll");
  await context.close();
}
if (want(2)) {
  const { context, page } = await open(browser, { width: 390, height: 844, scenario: "unknown" });
  for (const route of ["/", "/budgets?tab=month"]) {
    await go(page, route);
    const text = await page.locator("body").innerText();
    check(!/₪0(?![\d.,])/.test(text), `unknown scenario ${route}: no "₪0" rendered`);
    check(text.includes("לא ידוע"), `unknown scenario ${route}: shows "לא ידוע"`);
  }
  await context.close();
}


// Case 3: budget plan. Required categories in three groups, editing a target then approving updates the month tab and home, exclusions are explained.
await caseRun("case 3", async () => {
  const { context, page } = await open(browser, { width: 1280, height: 800 });
  await go(page, "/budgets?tab=month");
  const t0 = await readMoney(page, "budget-total-target");
  const r0 = await readMoney(page, "budget-remaining");
  await nav(page, "/");
  const h0 = await readMoney(page, "home-budget-remaining");
  check(h0 === r0, `case 3: home budget remaining equals the month tab before editing (${h0} / ${r0})`);
  await nav(page, "/budgets?tab=plan");
  const body = await page.locator("main").innerText();
  const names = ["שכר דירה", "חשמל", "מים", "ארנונה", "ביטוחים", "תקשורת", "מכולת", "דלק ותחבורה", "בריאות", "חינוך", "מנויים", "ריבית הלוואות"];
  const missing = names.filter((n) => !body.includes(n));
  check(missing.length === 0, `case 3: all required category names are present${missing.length ? ` [missing: ${missing.join(", ")}]` : ""}`);
  for (const [group, id] of [["קבועות", "rent"], ["משתנות", "groceries"], ["תקופתיות", "p_vehicle"]]) {
    check((await page.locator(`ul[aria-label="${group}"] [data-testid="plan-row-${id}"]`).count()) === 1, `case 3: "${id}" sits in the "${group}" group`);
  }
  check((await page.locator('[data-testid="plan-row-p_vehicle"]').innerText()).includes("בכל מועד"), "case 3: a periodic row shows its per-occurrence amount");
  await page.fill('[data-testid="plan-input-home"]', "0");
  check((await page.locator("#pe-home").innerText()).includes("לא יוצג אחוז"), "case 3: a zero target is allowed and says no percentage is shown");
  await page.fill('[data-testid="plan-input-home"]', "");
  await page.fill('[data-testid="plan-input-groceries"]', "3500");
  await page.locator('[data-testid="plan-preview-btn"]').click();
  const dlg = dialogOf(page);
  await dlg.waitFor();
  const preview = await dlg.innerText();
  check(preview.includes("מכולת וסופר") && preview.includes("לפני") && preview.includes("אחרי"), "case 3: the preview lists the changed row with before and after");
  await dlg.getByRole("button", { name: "אישור והחלה" }).click();
  await toastOf(page, "הוחלה").waitFor({ timeout: 5000 });
  await nav(page, "/budgets?tab=month");
  const t1 = await readMoney(page, "budget-total-target");
  const r1 = await readMoney(page, "budget-remaining");
  check(t1 - t0 === 300, `case 3: month tab target total moved by exactly +300 (${t0} -> ${t1})`);
  check(r1 - r0 === 300, `case 3: month tab remaining moved by exactly +300 (${r0} -> ${r1})`);
  await nav(page, "/");
  check((await readMoney(page, "home-budget-remaining")) === r1, "case 3: home budget remaining matches the month tab after approval");
  await nav(page, "/budgets?tab=plan");
  await page.locator('[data-testid="plan-not-counted"] summary').click();
  const disclosure = await page.locator('[data-testid="plan-not-counted"]').innerText();
  check(disclosure.includes("החזר קרן"), "case 3: the not-counted list names loan principal");
  check(disclosure.includes("התחייבות עתידית"), "case 3: the not-counted list names forecasts and commitments");
  check(disclosure.includes("פירוט הכרטיס") && disclosure.includes("כבר נספר בקטגוריה"), "case 3: the not-counted list names card-covered and already-counted rows");
  await page.screenshot({ path: join(OUT, "m3-budget-plan.png"), fullPage: true });
  await context.close();
});

// Case 4: mutation integrity (create, delete, cancel, undo) across the ledger, home and category totals.
await caseRun("case 4", async () => {
  const { context, page } = await open(browser, { width: 1280, height: 800 });
  await go(page, "/");
  const spent = async () => { await nav(page, "/"); return readMoney(page, "home-spent"); };
  const groceries = async () => { await nav(page, "/budgets?tab=month"); return money((await page.locator(".pj-catcard", { hasText: "מכולת וסופר" }).first().innerText()).match(/₪[\d,]+/)?.[0] ?? ""); };
  const s0 = await spent();
  const c0 = await groceries();
  await nav(page, "/transactions?tab=expenses");
  // cancel changes nothing
  await page.getByRole("button", { name: "הוספת הוצאה" }).click();
  let dlg = dialogOf(page);
  await dlg.getByLabel("תיאור").fill("בדיקת ביטול");
  await dlg.getByLabel("סכום").fill("999");
  await dlg.getByRole("button", { name: "ביטול" }).first().click();
  check((await page.locator("tr", { hasText: "בדיקת ביטול" }).count()) === 0 && (await spent()) === s0, "case 4: cancel changes nothing (ledger and home יצא)");
  // browser back closes the topmost overlay without leaving the page
  await nav(page, "/transactions?tab=expenses");
  await page.getByRole("button", { name: "הוספת הוצאה" }).click();
  await dialogOf(page).waitFor();
  await page.goBack();
  await page.waitForTimeout(250);
  check((await page.getByRole("dialog").count()) === 0 && new URL(page.url()).pathname === "/transactions", "case 4: browser back closes the dialog and keeps the route");
  // invalid form: no save, no success toast
  await page.getByRole("button", { name: "הוספת הוצאה" }).click();
  dlg = dialogOf(page);
  await dlg.getByLabel("תיאור").fill("בדיקה לא תקינה");
  await dlg.getByLabel("סכום").fill("abc");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  check((await page.getByRole("dialog").count()) === 1 && (await toastOf(page, "נוספה").count()) === 0 && (await dlg.innerText()).includes("סכום לא תקין"), "case 4: an invalid amount blocks saving with a message and no success toast");
  await dlg.getByLabel("סכום").fill("123.45");
  await dlg.getByLabel("קטגוריה").selectOption("groceries");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  await toastOf(page, "נוספה").waitFor({ timeout: 5000 });
  check((await page.locator("tr", { hasText: "בדיקה לא תקינה" }).count()) === 1, "case 4: the created expense appears in the ledger");
  const s1 = await spent();
  const c1 = await groceries();
  check(Math.abs(s1 - s0 + 123.45) < 1, `case 4: home יצא (spending shown negative) moved by -123.45 (${s0} -> ${s1})`);
  check(Math.abs(c1 - c0 - 123.45) < 1, `case 4: the category total moved by the amount (${c0} -> ${c1})`);
  await nav(page, "/transactions?tab=expenses");
  await page.locator("tr", { hasText: "בדיקה לא תקינה" }).getByRole("button", { name: "מחיקה" }).click();
  await dialogOf(page).getByRole("button", { name: "מחיקה" }).click();
  await toastOf(page, "נמחקה").waitFor({ timeout: 5000 });
  check((await page.locator("tr", { hasText: "בדיקה לא תקינה" }).count()) === 0, "case 4: the deleted expense leaves the ledger");
  check((await spent()) === s0 && (await groceries()) === c0, "case 4: delete reverts home יצא and the category total");
  // undo from the toast really reverts
  await page.waitForFunction(() => document.querySelectorAll(".pj-toast").length === 0, null, { timeout: 20000 });
  await nav(page, "/transactions?tab=expenses");
  await page.getByRole("button", { name: "הוספת הוצאה" }).click();
  dlg = dialogOf(page);
  await dlg.getByLabel("תיאור").fill("בדיקת ביטול פעולה");
  await dlg.getByLabel("סכום").fill("50");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  const undoToast = toastOf(page, "נוספה");
  check((await undoToast.count()) === 1, "case 4: exactly one creation toast belongs to this action");
  await undoToast.getByRole("button", { name: "ביטול הפעולה" }).click();
  check((await page.locator("tr", { hasText: "בדיקת ביטול פעולה" }).count()) === 0 && (await spent()) === s0, "case 4: undo from the toast reverts the creation");
  await context.close();
});

// Case 5: savings goals recompute from the store; invalid forms never claim success.
await caseRun("case 5", async () => {
  const { context, page } = await open(browser, { width: 1280, height: 800 });
  await go(page, "/accounts?tab=savings");
  const g0 = await readMoney(page, "goals-saved");
  await page.getByRole("button", { name: "יעד חדש" }).first().click();
  let dlg = dialogOf(page);
  await dlg.getByRole("button", { name: "שמירה" }).click();
  check((await page.getByRole("dialog").count()) === 1 && (await page.locator(".pj-toast").count()) === 0, "case 5: an empty goal form is blocked and shows no toast");
  await dlg.getByLabel("שם היעד").fill("יעד אימות");
  await dlg.getByLabel("סכום יעד").fill("1000");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  await toastOf(page, "היעד נוסף").waitFor({ timeout: 5000 });
  const card = page.locator(".pj-card", { hasText: "יעד אימות" }).first();
  await card.getByRole("button", { name: "הפקדה" }).click();
  dlg = dialogOf(page);
  await dlg.getByLabel("סכום").fill("abc");
  await dlg.getByRole("button", { name: "הפקדה" }).click();
  check((await page.getByRole("dialog").count()) === 1 && (await toastOf(page, "נרשמה").count()) === 0, "case 5: an invalid deposit is blocked without a success toast");
  await dlg.getByLabel("סכום").fill("250");
  await dlg.getByRole("button", { name: "הפקדה" }).click();
  await toastOf(page, "נרשמה").waitFor({ timeout: 5000 });
  const cardText = await card.innerText();
  check(cardText.includes("₪250") && cardText.includes("25%"), "case 5: the goal card shows the deposit and 25% progress");
  const g1 = await readMoney(page, "goals-saved");
  check(g1 - g0 === 250, `case 5: the savings summary moved by exactly the deposit (${g0} -> ${g1})`);
  await page.screenshot({ path: join(OUT, "m3-savings-after-deposit.png"), fullPage: true });
  await context.close();
});

// Case 6: category rules.
await caseRun("case 6", async () => {
  const { context, page } = await open(browser, { width: 1280, height: 800 });
  await go(page, "/settings?tab=categories");
  const row = page.locator("tr", { hasText: "סופר" }).first();
  const rowText = await row.innerText();
  check(rowText.includes("מכיל") && rowText.includes("סופר הפינה") && rowText.includes("מכולת וסופר") && rowText.includes("שלי"), "case 6: a rule shows pattern, match type, merchants, destination and source");
  await row.getByRole("button", { name: "תנועות תואמות" }).click();
  const drawer = dialogOf(page);
  await drawer.waitFor();
  const matched = await drawer.innerText();
  check(matched.includes("סופר הפינה") && /חוק|ייבוא|ידני/.test(matched), "case 6: the matched-transactions drawer lists transactions with their assignment source");
  await page.screenshot({ path: join(OUT, "m3-rules-matched-drawer.png") });
  await page.keyboard.press("Escape");
  // a manual assignment, then a new rule that would move the same merchant everywhere
  await nav(page, "/transactions?tab=expenses");
  await page.locator("tr", { hasText: "מסעדת הים" }).first().getByRole("button", { name: "שיוך קטגוריה" }).click();
  await dialogOf(page).getByRole("radio", { name: /מכולת וסופר/ }).click();
  await dialogOf(page).getByRole("button", { name: "בחירה" }).click();
  await toastOf(page, "הקטגוריה עודכנה").waitFor({ timeout: 5000 });
  await nav(page, "/settings?tab=categories");
  await page.getByRole("button", { name: "חוק חדש" }).click();
  let dlg = dialogOf(page);
  await dlg.getByLabel("סוג התאמה").selectOption("exact");
  await dlg.getByLabel("מילת מפתח").fill("מסעדת הים");
  await dlg.getByLabel("שייך לקטגוריה").selectOption("fun");
  const previewText = await dlg.locator('[data-testid="rule-preview"]').innerText();
  check(/\d+\s*תנועות קיימות תואמות/.test(previewText), "case 6: adding a rule shows a preview count of matching transactions");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  await toastOf(page, "החוק נוסף").waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "החלה מחדש" }).click();
  dlg = dialogOf(page);
  const confirmText = await dlg.innerText();
  check(/\d+ תנועות/.test(confirmText) && confirmText.includes("ידני"), "case 6: reapply asks for confirmation stating the count and that manual assignments stay");
  await dlg.getByRole("button", { name: /^החלה על/ }).click();
  const reapplied = toastOf(page, "החוקים הוחלו");
  await reapplied.waitFor({ timeout: 5000 });
  await page.locator('select[aria-label="חודש"]').selectOption("2026-11");
  await nav(page, "/transactions?tab=expenses");
  const novRow = await page.locator("tr", { hasText: "מסעדת הים" }).first().innerText();
  check(novRow.includes("בילויים ופנאי"), "case 6: reapply moved an unassigned-by-hand transaction in another month");
  await toastOf(page, "החוקים הוחלו").getByRole("button", { name: "ביטול הפעולה" }).click().catch(() => undefined);
  await page.waitForTimeout(200);
  const undone = await page.locator("tr", { hasText: "מסעדת הים" }).first().innerText();
  check(undone.includes("מסעדות וקפה"), "case 6: undo from the toast reverts the reapply");
  await page.locator('select[aria-label="חודש"]').selectOption("2026-12");
  await settle(page);
  const decRow = await page.locator("tr", { hasText: "מסעדת הים" }).first().innerText();
  check(decRow.includes("מכולת וסופר") && decRow.includes("ידני"), "case 6: the manual assignment was never overwritten");
  await context.close();
});

// Case 7: the add button never overlaps the rail, bottom bar, balance strip or content; no horizontal scroll on the phone.
await caseRun("case 7", async () => {
  for (const [w, h] of [[1280, 800], [820, 1100], [390, 844]]) {
    const { context, page } = await open(browser, { width: w, height: h });
    await go(page, "/");
    const fab = await page.locator(".pj-fab").boundingBox();
    check(!!fab, `case 7 @${w}: the add button is rendered`);
    const items = await page.locator(".pj-navitem").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }).filter((r) => r.width > 0));
    check(!items.some((r) => overlap(fab, r)), `case 7 @${w}: no overlap with sidebar or rail items`);
    check(!overlap(fab, await page.locator(".pj-bottom-nav").boundingBox()), `case 7 @${w}: no overlap with the bottom bar`);
    check(!overlap(fab, await page.locator(".pj-balance").boundingBox()), `case 7 @${w}: no overlap with the balance strip`);
    if (w >= 768) check(!overlap(fab, await page.locator(".pj-page").boundingBox()), `case 7 @${w}: no overlap with the page content`);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(150);
    const fab2 = await page.locator(".pj-fab").boundingBox();
    const pageBox = await page.locator(".pj-page").boundingBox();
    check(!!fab2 && !!pageBox && pageBox.y + pageBox.height <= fab2.y + 1, `case 7 @${w}: scrolled to the end, the last content ends above the add button`);
    if (w === 390) check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), "case 7 @390: no horizontal scroll");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(OUT, `m3-fab-${w}-home.png`) });
    await context.close();
  }
});

// Case 8: contrast and focus rings.
const LUMA = `
  const paint = (str, seed) => { const c = document.createElement("canvas"); c.width = c.height = 1; const x = c.getContext("2d", { willReadFrequently: true }); x.fillStyle = seed; x.fillStyle = str; x.fillRect(0, 0, 1, 1); return Array.from(x.getImageData(0, 0, 1, 1).data); };
  const toRgba = (str) => { const a = paint(str, "#000000"), b = paint(str, "#ffffff"); if (a.some((v, i) => v !== b[i])) throw new Error("unparsable colour: " + str); return [a[0], a[1], a[2], a[3] / 255]; };
  const opacityOf = (el) => { let o = 1; for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  const over = (top, under) => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1]; };
  const effectiveBg = (el) => { const chain = []; for (let n = el; n; n = n.parentElement) chain.push(getComputedStyle(n).backgroundColor); let acc = [255, 255, 255, 1]; for (const c of chain.reverse()) acc = over(toRgba(c), acc); return acc; };
  const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
`;
const contrastOf = (page, selector, kind) => page.evaluate(([sel, k, lib]) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const fn = new Function(lib + "; return { toRgba, over, effectiveBg, ratio, opacityOf };")();
  const cs = getComputedStyle(el);
  const bg = fn.effectiveBg(k === "border" ? el.parentElement : el);
  const raw = fn.toRgba(k === "border" ? cs.borderTopColor : cs.color);
  raw[3] *= fn.opacityOf(el);
  const fg = fn.over(raw, bg);
  return Math.round(fn.ratio(fg, bg) * 100) / 100;
}, [selector, kind, LUMA]);
await caseRun("case 8", async () => {
  const samples = [
    ["/budgets?tab=month", ".pj-catcard strong", "body text", 4.5, "text"],
    ["/budgets?tab=month", ".pj-catcard .pj-sub", "muted text", 4.5, "text"],
    ["/budgets?tab=month", ".pj-chip-verified", "chip: within budget", 4.5, "text"],
    ["/budgets?tab=month", ".pj-chip-alert", "chip: overrun", 4.5, "text"],
    ["/budgets?tab=month", ".pj-chip-missing", "chip: no budget", 4.5, "text"],
    ["/accounts?tab=credit&card=mc7305", ".pj-chip-partial", "chip: pending approval", 4.5, "text"],
    ["/accounts?tab=credit", ".pj-chip-verified", "chip: approved", 4.5, "text"],
    ["/accounts?tab=credit", ".pj-chip-missing", "chip: unknown", 4.5, "text"],
    ["/", ".pj-upload", "primary button label", 4.5, "text"],
    ["/budgets?tab=month", ".pj-h1", "large heading", 3, "text"],
    ["/budgets?tab=plan", '[data-testid="plan-input-rent"]', "input border", 3, "border"],
  ];
  for (const theme of ["light", "red-cyan"]) {
    const { context, page } = await open(browser, { width: 1280, height: 800, theme });
    for (const [path, sel, label, min, kind] of samples) {
      await go(page, path);
      const ratio = await contrastOf(page, sel, kind);
      check(ratio !== null && ratio >= min, `case 8 [${theme}] ${label}: contrast ${ratio} >= ${min}`);
    }
    await go(page, "/budgets?tab=month");
    check((await page.locator(".pj-chip-alert svg, .pj-chip-alert .ui-icon").count()) > 0 && (await page.locator(".pj-chip-alert").first().innerText()).trim().length > 0, `case 8 [${theme}]: status chips carry an icon and a text label`);
    await page.screenshot({ path: join(OUT, `m3-budget-month-${theme}.png`), fullPage: true });
    await context.close();
  }
  for (const theme of ["neon-purple", "light"]) {
    const { context, page } = await open(browser, { width: 1280, height: 800, theme });
    await go(page, "/budgets?tab=month");
    await page.locator(".pj-month button").first().focus();
    let bad = [];
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => { const el = document.activeElement; const cs = el ? getComputedStyle(el) : null; return el && cs ? { tag: el.tagName + (el.getAttribute("aria-label") ? `[${el.getAttribute("aria-label")}]` : ""), w: parseFloat(cs.outlineWidth), style: cs.outlineStyle } : null; });
      if (!info || !(info.w > 0) || info.style === "none") bad.push(`#${i + 1} ${info ? info.tag : "none"}`);
    }
    check(bad.length === 0, `case 8 [${theme}]: a visible focus ring on 12 Tab stops${bad.length ? ` [${bad.join(", ")}]` : ""}`);
    await context.close();
  }
});

// ---- M3.1 helpers ----
const norm = (s) => String(s).replace(/\s+/g, " ").trim();
const parseCents = (text) => {
  const m = /([-−])?\s*₪\s*([\d,]+)(?:\.(\d{2}))?/.exec(text);
  if (!m) return null;
  const v = Number(m[2].replace(/,/g, "")) * 100 + (m[3] ? Number(m[3]) : 0);
  return m[1] ? -v : v;
};
const centsOf = async (page, testId) => {
  const raw = await page.locator(`[data-testid="${testId}"]`).first().getAttribute("data-cents");
  return raw === null ? null : Number(raw);
};
const rectOf = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }, sel);
const rectsOf = (page, sel) => page.evaluate((s) => Array.from(document.querySelectorAll(s)).map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }).filter((r) => r.width > 0 && r.height > 0), sel);
const closeTop = async (page) => {
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"]').length === 0, null, { timeout: 5000 });
  await page.waitForTimeout(150);
};
const BUDGET_FIGURES = [["recorded", "סך הוצאות רשומות"], ["budgeted", "הוצאות עם יעד"], ["unbudgeted", "הוצאות ללא יעד"], ["uncategorized", "הוצאות ללא קטגוריה"], ["remaining", "נותר בתקציב"], ["overrun", "חריגה מצטברת"]];

// Case 9: the budget month reconciles to the cent, groups carry evidence, principal is never counted.
await caseRun("case 9", async () => {
  const { context, page } = await open(browser, { width: 1280, height: 900 });
  await go(page, "/budgets?tab=month");
  const c = {};
  for (const [key] of BUDGET_FIGURES) c[key] = await centsOf(page, `budget-${key}`);
  check(Object.values(c).every((v) => Number.isInteger(v)), `case 9: all six figures expose exact cents (${JSON.stringify(c)})`);
  check(c.recorded === c.budgeted + c.unbudgeted + c.uncategorized, `case 9: recorded ${c.recorded} = budgeted ${c.budgeted} + unbudgeted ${c.unbudgeted} + uncategorized ${c.uncategorized}`);
  check(c.overrun > 0 && c.remaining >= 0, "case 9: remaining and overrun both exist, with overrun not netted into remaining");
  const separate = await page.evaluate(() => { const a = document.querySelector('[data-testid="budget-remaining"]'); const b = document.querySelector('[data-testid="budget-overrun"]'); return !!a && !!b && a !== b && !a.contains(b) && !b.contains(a); });
  check(separate, "case 9: remaining and overrun are separate elements");
  check(norm(await page.locator('[data-testid="budget-equation"]').innerText()).includes("סך הוצאות רשומות = הוצאות עם יעד + הוצאות ללא יעד + הוצאות ללא קטגוריה"), "case 9: the equation is shown once as plain text");
  let groupSum = 0;
  for (const g of ["fixed", "variable", "periodic", "unclassified"]) {
    const sec = page.locator(`[data-testid="budget-group-${g}"]`);
    const n = await sec.locator('[data-testid^="cat-card-"]').count();
    const declared = Number(await sec.getAttribute("data-count"));
    const shownCount = Number(norm(await page.locator(`[data-testid="budget-group-count-${g}"]`).innerText()));
    check(n > 0 && n === declared && n === shownCount, `case 9: group ${g} is present with a matching count (${n}/${declared}/${shownCount})`);
    groupSum += Number(await page.locator(`[data-testid="budget-group-spent-${g}"]`).getAttribute("data-cents"));
    if (g !== "unclassified") {
      const verified = await sec.locator('[data-testid^="evidence-"][data-verified="true"]').count();
      check(verified === n, `case 9: every card in ${g} carries verified evidence (${verified}/${n})`);
    } else {
      const verified = await sec.locator('[data-testid^="evidence-"][data-verified="true"]').count();
      const unverified = await sec.locator('[data-testid^="evidence-"][data-verified="false"]').count();
      check(verified === 0 && unverified === n, `case 9: unclassified cards have no verified evidence (${verified} verified, ${unverified}/${n} tagged)`);
    }
  }
  check(groupSum === c.recorded - c.uncategorized, `case 9: group subtotals ${groupSum} = recorded - uncategorized ${c.recorded - c.uncategorized}`);
  check((await page.locator('[data-testid^="cat-card-"]', { hasText: "החזר קרן" }).count()) === 0, "case 9: no category card carries loan principal");
  await page.locator('[data-testid="budget-not-counted"] summary').click();
  const notCounted = norm(await page.locator('[data-testid="budget-not-counted"]').innerText());
  check(notCounted.includes("החזר קרן"), "case 9: loan principal is listed under what is not counted, with its reason");
  for (const [key, label] of BUDGET_FIGURES) {
    await page.getByRole("button", { name: `מה בתוך הסכום: ${label}`, exact: true }).click();
    const dlg = dialogOf(page);
    await dlg.waitFor();
    const amounts = await dlg.locator('[data-testid="inside-accounting"] li .pj-inside-amt').allInnerTexts();
    const total = amounts.reduce((s, t) => s + (parseCents(norm(t)) ?? 0), 0);
    check(total === c[key], `case 9: the "${label}" drawer lines sum to ${c[key]} cents (got ${total})`);
    if (key === "recorded") {
      const accounting = norm(await dlg.locator('[data-testid="inside-accounting"]').innerText());
      const excluded = norm(await dlg.locator('[data-testid="inside-excluded"]').innerText());
      check(!accounting.includes("החזר קרן"), "case 9: principal is not among the counted recorded lines");
      check(excluded.includes("החזר קרן") && excluded.includes("כבר נספר") && excluded.includes("פירוט הכרטיס"), "case 9: excluded lines name principal, already-counted and card-covered rows with reasons");
      check(norm(await dlg.locator('[data-testid="inside-commitments"]').innerText()).includes("לא נספרת"), "case 9: forecasts and commitments are listed but not added");
      await page.screenshot({ path: join(OUT, "m31-inside-recorded.png") });
    }
    await closeTop(page);
  }
  await page.screenshot({ path: join(OUT, "m31-budget-month-1280.png"), fullPage: true });
  await context.close();
});

// Case 10: category cards, exact-cent status thresholds, viewer permissions and the partial scenario.
await caseRun("case 10", async () => {
  {
    const { context, page } = await open(browser, { width: 1280, height: 900 });
    await go(page, "/budgets?tab=month");
    const cards = page.locator('[data-testid^="cat-card-"]');
    const n = await cards.count();
    check(n > 0, `case 10: category cards are rendered (${n})`);
    check((await page.locator('[data-testid^="cat-card-"] .pj-cat-icon').count()) === n, "case 10: every card has a category icon");
    check((await page.locator('[data-testid^="cat-card-"] button[aria-label^="עריכת יעד"]').count()) === n, "case 10: every card has an edit button");
    check((await page.locator('[data-testid^="cat-card-"] button[aria-label^="מחיקת יעד"]').count()) === n, "case 10: every card has a delete button");
    check((await page.locator('[data-testid="cat-card-rent"] .pj-cat-icon').innerText()).trim() === "🏠", "case 10: the icon is the user's emoji");
    const editBox = await page.locator('[data-testid="cat-card-rent"] button[aria-label="עריכת יעד שכר דירה"]').boundingBox();
    check(!!editBox && editBox.width >= 44 && editBox.height >= 44, "case 10: the edit button is at least 44px");
    check((await page.locator('[data-testid="cat-card-p_renewal"] button[aria-label^="מחיקת יעד"]').getAttribute("aria-disabled")) === "true", "case 10: delete is disabled when the category has no target");
    const pairs = await cards.evaluateAll((els) => els.map((e) => [e.getAttribute("data-testid").replace("cat-card-", ""), e.getAttribute("data-status")]));
    const by = Object.fromEntries(pairs);
    for (const s of ["within", "near", "full", "overrun", "no_budget", "zero"]) check(Object.values(by).includes(s), `case 10: a card with status ${s} exists`);
    check(by.carextra === "near", `case 10: 1,999 of 2,000 (99.95%) is near, not full (got ${by.carextra})`);
    check(by.therapy === "full", `case 10: 400 of 400 is full (got ${by.therapy})`);
    check(by.repairs === "overrun", `case 10: 1,000.01 of 1,000 is an overrun (got ${by.repairs})`);
    check(by.fines === "zero" && by.gifts === "zero", "case 10: zero targets carry the zero status");
    check(by.charity === "within", `case 10: actual zero spending against a real target is within (got ${by.charity})`);
    const text = async (id) => norm(await page.locator(`[data-testid="cat-card-${id}"]`).innerText());
    const near = await text("carextra");
    check(near.includes("קרוב למגבלה") && near.includes("99.9%") && !near.includes("100%"), "case 10: the near card says so and never rounds up to 100%");
    check((await text("therapy")).includes("מנוצל במלואו"), "case 10: the full card says fully used");
    const over = await text("repairs");
    check(over.includes("חריגה") && over.includes("₪0.01") && over.includes("100%"), "case 10: the one-agora overrun is an overrun even though the percent reads 100%");
    check((await text("charity")).includes("הוצאה בפועל ₪0"), "case 10: actual zero spending is labelled");
    check((await text("fines")).includes("תקציב אפס, אין הוצאה") && !(await text("fines")).includes("%"), "case 10: zero target without spending says so and shows no percentage");
    const gifts = await text("gifts");
    check(gifts.includes("תקציב אפס: חריגה") && !gifts.includes("%"), "case 10: spending against a zero target is an overrun with no percentage");
    check((await text("p_renewal")).includes("אין תקציב"), "case 10: a missing budget is labelled, not shown as zero");
    await page.locator('[data-testid="cat-card-rent"] .pj-catcard-name').click();
    const drawer = dialogOf(page);
    await drawer.waitFor();
    const ev = norm(await drawer.locator('[data-testid="drawer-evidence"]').innerText());
    check(ev.includes("הוראת קבע") && ev.includes("מקור הראיה"), "case 10: the category drawer shows the evidence and its source");
    await page.screenshot({ path: join(OUT, "m31-category-drawer-evidence.png") });
    await closeTop(page);
    await page.locator('[data-testid="cat-card-electricity"] .pj-catcard-name').click();
    await dialogOf(page).waitFor();
    check(norm(await dialogOf(page).locator('[data-testid="drawer-evidence"]').innerText()).includes("לא מאומת"), "case 10: unverified evidence is shown as unverified in the drawer");
    await closeTop(page);
    await context.close();
  }
  {
    const { context, page } = await open(browser, { width: 1280, height: 900, scenario: "viewer" });
    await go(page, "/budgets?tab=month");
    check((await page.locator('[data-testid^="cat-card-"]').count()) > 0, "case 10 [viewer]: cards are still readable");
    check((await page.locator('[data-testid^="cat-card-"] button[aria-label^="עריכת יעד"], [data-testid^="cat-card-"] button[aria-label^="מחיקת יעד"]').count()) === 0, "case 10 [viewer]: edit and delete are hidden");
    check((await page.getByRole("button", { name: "הוספת יעד" }).count()) === 0, "case 10 [viewer]: adding a target is hidden");
    await context.close();
  }
  {
    const { context, page } = await open(browser, { width: 1280, height: 900, scenario: "partial" });
    await go(page, "/budgets?tab=month");
    const cards = page.locator('[data-testid^="cat-card-"]');
    const pairs = await cards.evaluateAll((els) => els.map((e) => [e.getAttribute("data-testid").replace("cat-card-", ""), e.getAttribute("data-status")]));
    const statuses = pairs.map(([, s]) => s);
    check(statuses.includes("unknown") && statuses.includes("partial") && statuses.includes("overrun"), `case 10 [partial]: unknown, partial and overrun statuses exist (${[...new Set(statuses)].join(",")})`);
    check(!statuses.some((s) => s === "within" || s === "near" || s === "full"), "case 10 [partial]: no card claims within, near or full");
    check((await page.locator('[data-testid^="cat-card-"] .pj-chip-verified').count()) === 0, "case 10 [partial]: no card shows a verified chip");
    const all = norm((await cards.allInnerTexts()).join(" "));
    check(!all.includes("בתוך התקציב"), "case 10 [partial]: no card says within budget");
    const fuel = page.locator('[data-testid="cat-card-fuel"]');
    check((await fuel.locator(".pj-chip-alert").count()) > 0 && norm(await fuel.innerText()).includes("חריגה לפי מה שנרשם"), "case 10 [partial]: a recorded overrun keeps its alert chip and says it is by what was recorded");
    check((await page.locator('[data-testid^="cat-card-"] .pj-chip-partial').count()) > 0, "case 10 [partial]: the yellow partial chip is shown");
    await page.screenshot({ path: join(OUT, "m31-budget-partial.png"), fullPage: true });
    await context.close();
  }
});

// Case 11: the comparison panel only claims what both months can support.
await caseRun("case 11", async () => {
  {
    const { context, page } = await open(browser, { width: 1280, height: 900 });
    await go(page, "/budgets?tab=month");
    const t = async (id) => norm(await page.locator(`[data-testid="${id}"]`).innerText());
    check((await page.locator('tr[data-testid^="cmp-"]').count()) > 5, "case 11: comparison rows are rendered");
    for (const part of ["prev", "curr", "delta", "pct"]) check((await page.locator(`[data-testid="cmp-${part}-groceries"]`).count()) === 1, `case 11: a comparable row has ${part}`);
    check((await t("cmp-prev-groceries")).includes("₪") && (await t("cmp-curr-groceries")).includes("₪") && (await t("cmp-delta-groceries")).includes("₪") && /%/.test(await t("cmp-pct-groceries")), "case 11: a comparable row shows previous, current, delta and percent");
    check((await t("cmp-prev-p_renewal")).includes("₪0 בפועל") && (await t("cmp-pct-p_renewal")) === "—" && (await t("cmp-reason-p_renewal")).includes("חודש קודם ₪0: אין אחוז"), "case 11: a zero previous month shows no percent and says why");
    check((await t("cmp-delta-p_renewal")).includes("₪"), "case 11: the shekel change is still shown when the previous month is a known zero");
    check((await t("cmp-prev-repairs")) === "אין נתון" && (await t("cmp-pct-repairs")) === "—" && (await t("cmp-reason-repairs")).includes("חודש קודם לא ידוע") && (await t("cmp-delta-repairs")) === "—", "case 11: an unknown previous month shows no delta, no percent and says why");
    check((await t("cmp-curr-charity")).includes("₪0 בפועל"), "case 11: actual zero renders as ₪0 בפועל");
    check(!(await t("cmp-prev-repairs")).includes("₪0"), "case 11: a missing amount is never rendered as zero");
    check((await t("cmp-note")).includes("אינן יעדי תקציב"), "case 11: the note says previous expenses are not budget targets");
    await page.locator("#budget-compare-card").screenshot({ path: join(OUT, "m31-comparison-panel.png") });
    await context.close();
  }
  {
    const { context, page } = await open(browser, { width: 1280, height: 900, scenario: "partial" });
    await go(page, "/budgets?tab=month");
    const pcts = await page.locator('[data-testid^="cmp-pct-"]').allInnerTexts();
    check(pcts.length > 5 && pcts.every((x) => norm(x) === "—"), `case 11 [partial]: no percent anywhere (${pcts.length} cells)`);
    const reasons = await page.locator('[data-testid^="cmp-reason-"]').allInnerTexts();
    check(reasons.length === pcts.length && reasons.every((x) => norm(x).includes("כיסוי חלקי")), "case 11 [partial]: every row says the coverage is partial");
    check(norm(await page.locator('[data-testid="cmp-curr-dining"]').innerText()) === "אין נתון", "case 11 [partial]: a missing current amount says אין נתון");
    check(norm(await page.locator('[data-testid="cmp-note"]').innerText()).includes("אינן יעדי תקציב"), "case 11 [partial]: the not-targets note is still present");
    await context.close();
  }
});

// Case 12: savings goals, strict amount parsing, soft warnings and undo.
await caseRun("case 12", async () => {
  const { context, page } = await open(browser, { width: 1280, height: 900 });
  await go(page, "/");
  const income0 = await readMoney(page, "home-income");
  const spent0 = await readMoney(page, "home-spent");
  await nav(page, "/accounts?tab=savings");
  const target0 = await readMoney(page, "goals-target");
  const saved0 = await readMoney(page, "goals-saved");
  const vacation = page.locator(".pj-card", { hasText: "חופשה משפחתית" }).first();
  await vacation.getByRole("button", { name: "עריכה" }).click();
  let dlg = dialogOf(page);
  await dlg.waitFor();
  const targetField = dlg.getByLabel("סכום יעד");
  check((await targetField.inputValue()) === "12,000", "case 12: the edit form shows the current target grouped");
  await targetField.fill("12,000");
  check(norm(await dlg.locator('[data-testid="preview-t"]').innerText()).includes("נקלט: ₪12,000") && (await dlg.locator('[data-testid="preview-warn-t"]').count()) === 0, "case 12: 12,000 previews ₪12,000 with no warning");
  await targetField.fill("12,000,000");
  check(norm(await dlg.locator('[data-testid="preview-t"]').innerText()).includes("נקלט: ₪12,000,000"), "case 12: 12,000,000 previews ₪12,000,000");
  const warn = norm(await dlg.locator('[data-testid="preview-warn-t"]').innerText());
  check(warn.includes("הסכום גדול פי") && warn.includes("לוודא"), "case 12: a value 10x or more shows the soft warning");
  check((await page.locator(".pj-toast").count()) === 0 && norm(await vacation.innerText()).includes("12,000") && !norm(await vacation.innerText()).includes("12,000,000"), "case 12: nothing is saved while typing");
  await targetField.fill("12,00");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  check((await page.getByRole("dialog").count()) === 1 && (await page.locator(".pj-toast").count()) === 0 && norm(await dlg.innerText()).includes("שלוש ספרות"), "case 12: 12,00 is rejected with a message and no toast");
  await targetField.fill("12,000,000");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  await toastOf(page, "היעד עודכן").waitFor({ timeout: 5000 });
  check((await readMoney(page, "goals-target")) === target0 - 12000 + 12000000, "case 12: the summary target follows the explicit save");
  await toastOf(page, "היעד עודכן").getByRole("button", { name: "ביטול הפעולה" }).click();
  await page.waitForTimeout(250);
  check((await readMoney(page, "goals-target")) === target0, "case 12: undo from the toast restores the target and the summary");
  await page.waitForFunction(() => document.querySelectorAll(".pj-toast").length === 0, null, { timeout: 20000 });
  await page.getByRole("button", { name: "יעד חדש" }).first().click();
  dlg = dialogOf(page);
  await dlg.getByLabel("שם היעד").fill("חיסכון בדיקה");
  await dlg.getByLabel("סכום יעד").fill("10,000");
  check(norm(await dlg.locator('[data-testid="preview-t"]').innerText()).includes("נקלט: ₪10,000"), "case 12: the new goal form previews the target");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  await toastOf(page, "היעד נוסף").waitFor({ timeout: 5000 });
  const mine = page.locator(".pj-card", { hasText: "חיסכון בדיקה" }).first();
  await mine.getByRole("button", { name: "הפקדה" }).click();
  dlg = dialogOf(page);
  await dlg.getByLabel("סכום").fill("40");
  await dlg.getByRole("button", { name: "הפקדה" }).click();
  await toastOf(page, "נרשמה").waitFor({ timeout: 5000 });
  check(norm(await mine.locator('[data-testid^="goal-pct-"]').innerText()) === "0.4%", "case 12: 40 of 10,000 shows 0.4%, never 0%");
  const saved1 = await readMoney(page, "goals-saved");
  check(saved1 - saved0 === 40, `case 12: the summary saved total moved by exactly 40 (${saved0} -> ${saved1})`);
  const target1 = await readMoney(page, "goals-target");
  check(norm(await page.locator('[data-testid="goals-pct"]').innerText()) === `${Math.round((saved1 * 100) / target1)}%`, "case 12: the summary percent matches the summary totals");
  await page.screenshot({ path: join(OUT, "m31-goals-after-deposit-1280.png"), fullPage: true });
  await mine.getByRole("button", { name: "הפקדה" }).click();
  dlg = dialogOf(page);
  await dlg.getByLabel("סכום").fill("-10");
  await dlg.getByRole("button", { name: "הפקדה" }).click();
  await page.waitForTimeout(500);
  check((await readMoney(page, "goals-saved")) - saved0 === 30 && norm(await mine.locator('[data-testid^="goal-pct-"]').innerText()) === "0.3%", "case 12: a withdrawal lowers the saved total and the percent");
  await mine.getByRole("button", { name: "עריכה" }).click();
  dlg = dialogOf(page);
  await dlg.getByLabel("סכום יעד").fill("6,000");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  await toastOf(page, "היעד עודכן").waitFor({ timeout: 5000 });
  check(norm(await mine.locator('[data-testid^="goal-pct-"]').innerText()) === "0.5%" && (await readMoney(page, "goals-target")) === target0 + 6000, "case 12: editing the target recomputes the card and the summary");
  await page.waitForFunction(() => document.querySelectorAll(".pj-toast").length === 0, null, { timeout: 20000 });
  await mine.getByRole("button", { name: "מחיקה" }).click();
  await dialogOf(page).getByRole("button", { name: "מחיקה" }).click();
  await toastOf(page, "היעד נמחק").waitFor({ timeout: 5000 });
  check((await page.locator(".pj-card", { hasText: "חיסכון בדיקה" }).count()) === 0 && (await readMoney(page, "goals-saved")) === saved0 && (await readMoney(page, "goals-target")) === target0, "case 12: deleting the goal updates the cards and the summary");
  await toastOf(page, "היעד נמחק").getByRole("button", { name: "ביטול הפעולה" }).click();
  await page.waitForTimeout(250);
  check((await page.locator(".pj-card", { hasText: "חיסכון בדיקה" }).count()) === 1 && (await readMoney(page, "goals-saved")) === saved0 + 30 && (await readMoney(page, "goals-target")) === target0 + 6000, "case 12: undo from the delete toast restores the goal and the summary");
  await nav(page, "/");
  check((await readMoney(page, "home-income")) === income0 && (await readMoney(page, "home-spent")) === spent0, "case 12: deposits, withdrawals and goal edits never change home נכנס or יצא");
  await nav(page, "/transactions?tab=expenses");
  await page.getByRole("button", { name: "הוספת הוצאה" }).click();
  dlg = dialogOf(page);
  await dlg.getByLabel("תיאור").fill("בדיקת תאימות סכום");
  await dlg.getByLabel("סכום").fill("1,234.50");
  await dlg.getByRole("button", { name: "שמירה" }).click();
  await toastOf(page, "נוספה").waitFor({ timeout: 5000 });
  check((await page.locator("tr", { hasText: "בדיקת תאימות סכום" }).count()) >= 1, "case 12: the old expense form still accepts 1,234.50");
  await context.close();
  {
    const phone = await open(browser, { width: 390, height: 844 });
    await go(phone.page, "/accounts?tab=savings");
    await phone.page.locator(".pj-card", { hasText: "חופשה משפחתית" }).first().getByRole("button", { name: "הפקדה" }).click();
    const pd = dialogOf(phone.page);
    await pd.getByLabel("סכום").fill("40");
    await pd.getByRole("button", { name: "הפקדה" }).click();
    await toastOf(phone.page, "נרשמה").waitFor({ timeout: 5000 });
    await phone.page.screenshot({ path: join(OUT, "m31-goals-after-deposit-390.png"), fullPage: true });
    await phone.context.close();
  }
});

// Case 13: the add button is whole, uncovered and out of the way at three widths; then every theme.
await caseRun("case 13", async () => {
  for (const [w, h] of [[1280, 800], [820, 1100], [390, 844]]) {
    const { context, page } = await open(browser, { width: w, height: h });
    for (const path of ["/budgets?tab=month", "/accounts?tab=savings", "/"]) {
      await go(page, path);
      const label = `case 13 @${w} ${path}`;
      const fab = await rectOf(page, ".pj-fab");
      check(!!fab && fab.x >= 0 && fab.y >= 0 && fab.x + fab.width <= w && fab.y + fab.height <= h, `${label}: the add button is fully inside the viewport`);
      const covered = await page.evaluate(() => { const el = document.querySelector(".pj-fab"); if (!el) return true; const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !hit || !hit.closest(".pj-fab"); });
      check(!covered, `${label}: nothing covers the add button`);
      const rail = await rectsOf(page, ".pj-navitem");
      check(!rail.some((r) => overlap(fab, r)), `${label}: no overlap with the sidebar or rail`);
      check(!overlap(fab, await rectOf(page, ".pj-bottom-nav")), `${label}: no overlap with the bottom bar`);
      if (w >= 768) check(!overlap(fab, await rectOf(page, ".pj-page")), `${label}: no overlap with the page content`);
      check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `${label}: no horizontal scroll`);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(150);
      const fab2 = await rectOf(page, ".pj-fab");
      const pageBox = await rectOf(page, ".pj-page");
      check(!!fab2 && !!pageBox && pageBox.y + pageBox.height <= fab2.y + 1, `${label}: scrolled to the end, the last content ends above the add button`);
      if (path.startsWith("/budgets")) {
        await page.screenshot({ path: join(OUT, `m31-fab-${w}.png`) });
        if (w === 390) { await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: join(OUT, "m31-budget-month-390.png"), fullPage: true }); }
      }
    }
    await context.close();
  }
  for (const theme of ["dark-luxury", "forest", "light", "neon-purple", "ocean", "red-cyan", "rose-gold", "sunset"]) {
    const { context, page } = await open(browser, { width: 1280, height: 800, theme });
    await go(page, "/budgets?tab=month");
    await page.screenshot({ path: join(OUT, `m31-budget-month-theme-${theme}.png`), fullPage: true });
    await context.close();
  }
});

// ---- M3.2 helpers ----
const ALL_THEMES = ["dark-luxury", "forest", "light", "neon-purple", "ocean", "red-cyan", "rose-gold", "sunset"];
const contrastAll = (page, selector) => page.evaluate(([sel, lib]) => {
  const fn = new Function(lib + "; return { toRgba, over, effectiveBg, ratio, opacityOf };")();
  return Array.from(document.querySelectorAll(sel)).map((el) => {
    const bg = fn.effectiveBg(el);
    const raw = fn.toRgba(getComputedStyle(el).color);
    raw[3] *= fn.opacityOf(el);
    return { text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 28), ratio: Math.round(fn.ratio(fn.over(raw, bg), bg) * 100) / 100 };
  });
}, [selector, LUMA]);

// One probe element per tone gives the expected colours; every surface must resolve to exactly those.
const collectTones = (page) => page.evaluate(() => {
  const tones = ["ok", "near", "full", "over", "zero_budget", "no_budget", "unknown", "actual_zero", "partial"];
  const probes = {};
  for (const t of tones) {
    const p = document.createElement("div");
    p.setAttribute("data-tone", t);
    p.style.color = "var(--tone-ink)";
    p.style.backgroundColor = "var(--tone-bg)";
    document.body.appendChild(p);
    const cs = getComputedStyle(p);
    probes[t] = { raw: cs.getPropertyValue("--tone-ink").trim(), ink: cs.color, bg: cs.backgroundColor };
    p.remove();
  }
  const rows = [];
  const bad = [];
  const add = (surface, tone, got, want) => { rows.push({ surface, tone }); if (!probes[tone] || got === "" || got !== want(probes[tone])) bad.push(`${surface}/${tone}: ${got}`); };
  document.querySelectorAll(".pj-catcard[data-tone]").forEach((el) => add("card", el.getAttribute("data-tone"), getComputedStyle(el).getPropertyValue("--tone-ink").trim(), (p) => p.raw));
  document.querySelectorAll('[data-testid^="kpi-budget-use-"][data-tone]').forEach((el) => add("kpi", el.getAttribute("data-tone"), getComputedStyle(el).getPropertyValue("--tone-ink").trim(), (p) => p.raw));
  document.querySelectorAll(".pj-ring[data-tone]").forEach((ring) => { const f = ring.querySelector(".pj-ring-fill"); add("ring", ring.getAttribute("data-tone"), f ? getComputedStyle(f).stroke : "", (p) => p.ink); });
  document.querySelectorAll(".pj-progress[data-tone]").forEach((bar) => { const f = bar.querySelector(".pj-progress-fill"); add("progress", bar.getAttribute("data-tone"), f ? getComputedStyle(f).backgroundColor : "", (p) => p.ink); });
  document.querySelectorAll(".pj-chip[data-tone]").forEach((el) => {
    const surface = el.closest("table") ? "table" : el.closest(".pj-catcard") ? "chip" : "kpichip";
    add(surface, el.getAttribute("data-tone"), getComputedStyle(el).color, (p) => p.ink);
    add(`${surface}-bg`, el.getAttribute("data-tone"), getComputedStyle(el).backgroundColor, (p) => p.bg);
  });
  return { rows, bad };
});

// Case 14: six separate concepts, net = gross - overspend to the cent, one tone function on every surface.
await caseRun("case 14", async () => {
  {
    const { context, page } = await open(browser, { width: 1280, height: 900 });
    await go(page, "/budgets?tab=month");
    await page.locator('[data-testid="concepts-strip"] > summary').click();
    const ids = ["income_minus_expense", "cash_flow", "bank_balance", "gross_unused", "overspend", "net_remaining"];
    const names = [];
    for (const id of ids) {
      const li = page.locator(`[data-testid="concept-${id}"]`);
      check((await li.count()) === 1, `case 14: concept ${id} is defined once in the strip`);
      names.push(norm(await li.locator("strong").innerText()));
    }
    check(new Set(names).size === 6, `case 14: six distinct concept names (${names.join(" | ")})`);
    check(norm(await page.locator('[data-testid="concept-net_remaining"]').innerText()).includes("נותר בתקציב פחות חריגה מצטברת"), "case 14: the net concept is explained as gross unused minus overspending");
    for (const [i, id] of [[0, "income_minus_expense"], [1, "cash_flow"], [2, "bank_balance"]]) {
      check(norm(await page.locator(`[data-testid="budgets-mp-${id}"]`).innerText()).includes(names[i]), `case 14: the budgets money picture uses the shared name "${names[i]}"`);
    }
    for (const [i, tid] of [[3, "budget-remaining"], [4, "budget-overrun"], [5, "budget-net"]]) {
      check(norm(await page.locator(".pj-fig", { has: page.locator(`[data-testid="${tid}"]`) }).first().innerText()).includes(names[i]), `case 14: ${tid} uses the shared name "${names[i]}"`);
    }
    const sep = await page.evaluate(() => { const els = ["income_minus_expense", "cash_flow", "bank_balance"].map((k) => document.querySelector(`[data-testid="budgets-mp-${k}"]`)); return els.every((e) => !!e) && els.every((a, i) => els.every((b, j) => i === j || (!a.contains(b) && !b.contains(a)))); });
    check(sep, "case 14: income minus expense, cash flow and bank balance are three separate elements");
    const rem = await centsOf(page, "budget-remaining");
    const over = await centsOf(page, "budget-overrun");
    const net = await centsOf(page, "budget-net");
    check(Number.isInteger(rem) && Number.isInteger(over) && Number.isInteger(net), `case 14: gross, overspend and net expose cents (${rem}/${over}/${net})`);
    check(net === rem - over, `case 14: net ${net} = gross unused ${rem} - overspend ${over} to the cent`);
    check(over > 0 && rem >= 0, "case 14: overspend and gross unused both exist and are not netted into each other");
    const a = await centsOf(page, "budgets-mp-income_minus_expense-value");
    const b = await centsOf(page, "budgets-mp-cash_flow-value");
    const bank = await centsOf(page, "budgets-mp-bank_balance-value");
    const principal = await centsOf(page, "budgets-mp-recon-principal");
    check([a, b, bank, principal].every((v) => Number.isInteger(v)), `case 14: the money picture exposes cents (${a}/${b}/${bank}/${principal})`);
    check(a - principal === b && principal > 0, `case 14: income minus expense ${a} - principal ${principal} = cash flow ${b}`);
    check(new Set([a, b, bank]).size === 3, "case 14: the three money numbers are different numbers");
    check((await page.locator('[data-testid="budgets-mp-recon-unsplit"]').count()) === 0, "case 14: no unsplit payment line in the default data");
    const reconText = norm(await page.locator('[data-testid="budgets-mp-reconcile"]').innerText());
    check(reconText.includes("החזר קרן") && reconText.includes("="), "case 14: the reconciling line names the principal and ends in the cash flow");
    await page.screenshot({ path: join(OUT, "m32-concepts-budget.png"), fullPage: true });

    const t1 = await collectTones(page);
    for (const s of ["card", "kpi", "ring", "progress", "chip", "kpichip"]) check(t1.rows.some((r) => r.surface === s), `case 14: surface "${s}" carries a tone`);
    check(t1.bad.length === 0, `case 14: cards, KPI, ring, progress and chips resolve to the tone colours${t1.bad.length ? ` [${t1.bad.slice(0, 3).join("; ")}]` : ""}`);
    const MAP = { within: ["ok", "actual_zero"], near: ["near"], full: ["full"], overrun: ["over"], zero: ["over", "zero_budget"], no_budget: ["no_budget"], unknown: ["unknown"], partial: ["partial"] };
    const pairs = await page.locator('[data-testid^="cat-card-"]').evaluateAll((els) => els.map((e) => [e.getAttribute("data-status"), e.getAttribute("data-tone"), e.querySelector(".pj-chip")?.getAttribute("data-tone") ?? null]));
    check(pairs.every(([s, t, c]) => MAP[s] && MAP[s].includes(t) && c === t), "case 14: every card's status maps to one tone, and its chip carries the same tone");
    const present = new Set(pairs.map((p) => p[1]));
    for (const t of ["ok", "near", "full", "over", "zero_budget", "no_budget", "actual_zero"]) check(present.has(t), `case 14: a card with tone ${t} exists`);
    check((await page.locator('[data-testid="kpi-budget-use-budgets"]').getAttribute("data-tone")) === (await page.locator('[data-testid="ring-budget-use-budgets"]').getAttribute("data-tone")), "case 14: the KPI and the ring read the same tone");
    await page.getByRole("radio", { name: "טבלה" }).click();
    await page.waitForTimeout(250);
    const t2 = await collectTones(page);
    check(t2.rows.some((r) => r.surface === "table") && t2.bad.length === 0, `case 14: table chips resolve to the same tone colours${t2.bad.length ? ` [${t2.bad.slice(0, 3).join("; ")}]` : ""}`);
    await context.close();
  }
  {
    const { context, page } = await open(browser, { width: 1280, height: 900, scenario: "partial" });
    await go(page, "/budgets?tab=month");
    check((await page.locator('[data-tone="ok"], [data-tone="actual_zero"]').count()) === 0, "case 14 [partial]: no success tone anywhere under partial coverage");
    check((await page.locator('[data-tone="partial"]').count()) > 0 && (await page.locator('[data-tone="unknown"]').count()) > 0, "case 14 [partial]: partial and unknown tones are shown");
    const netFig = norm(await page.locator(".pj-fig", { has: page.locator('[data-testid="budget-net"]') }).first().innerText());
    check(netFig.includes("לא ידוע") && !/₪0(?![\d.,])/.test(netFig), "case 14 [partial]: an unknown net is shown as unknown, never ₪0");
    await nav(page, "/");
    check((await page.locator('[data-tone="ok"], [data-tone="actual_zero"]').count()) === 0, "case 14 [partial]: home shows no success tone either");
    await context.close();
  }
});

// Case 15: month and plan share one grouping; the three coverage states are independent and read the same everywhere.
await caseRun("case 15", async () => {
  const { context, page } = await open(browser, { width: 1280, height: 900 });
  await go(page, "/budgets?tab=month");
  const monthGroups = await page.locator('[data-testid^="cat-card-"]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute("data-testid").replace("cat-card-", ""), e.getAttribute("data-group")])));
  await nav(page, "/budgets?tab=plan");
  const planGroups = await page.locator('[data-testid^="plan-row-"]').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.getAttribute("data-testid").replace("plan-row-", ""), e.getAttribute("data-group")])));
  const common = Object.keys(monthGroups).filter((id) => id in planGroups);
  check(common.length === Object.keys(monthGroups).length && common.length > 15, `case 15: every month category exists in the plan (${common.length}/${Object.keys(monthGroups).length})`);
  const diff = common.filter((id) => monthGroups[id] !== planGroups[id]);
  check(diff.length === 0, `case 15: month and plan put every category in the same group${diff.length ? ` [${diff.join(", ")}]` : ""}`);
  check(planGroups.rent === "fixed" && planGroups.groceries === "variable" && planGroups.p_vehicle === "periodic", "case 15: verified categories keep fixed / variable / periodic in the plan");
  check(planGroups.electricity === "unclassified" && planGroups.health === "unclassified" && planGroups.dining === "unclassified", "case 15: unverified evidence puts a category under unclassified in the plan");
  check((await page.locator('ul[aria-label="לא מסווגות"] [data-testid="plan-row-electricity"]').count()) === 1, "case 15: the plan renders an unclassified group that holds electricity");
  check((await page.locator('[data-testid="plan-input-electricity"]').count()) === 1, "case 15: unclassified plan rows stay editable");

  const read = (scope) => page.evaluate((sc) => ["approval", "pending", "calendar"].map((ax) => { const el = document.querySelector(`[data-testid="cov-${sc}-${ax}"]`); return el ? { state: el.getAttribute("data-state"), text: (el.textContent || "").replace(/\s+/g, " ").trim(), icon: el.querySelectorAll("svg").length } : null; }), scope);
  const seen = {};
  for (const [path, scope] of [["/", "home"], ["/budgets?tab=month", "budgets"], ["/accounts?tab=credit", "accounts"], ["/reports?tab=monthly", "reports"]]) {
    await nav(page, path);
    const chips = await read(scope);
    check(chips.every((c) => c !== null), `case 15: ${scope} shows all three coverage chips`);
    if (!chips.every((c) => c !== null)) continue;
    check(chips.map((c) => c.state).join() === "approved,has,to_date", `case 15: ${scope} shows approved + pending imports + month not closed together (${chips.map((c) => c.state).join()})`);
    check(chips.every((c) => c.icon > 0 && c.text.length > 0), `case 15: ${scope} chips carry an icon and a text`);
    chips.forEach((c, i) => { (seen[i] ??= new Set()).add(c.text); });
  }
  check(Object.values(seen).length === 3 && Object.values(seen).every((s) => s.size === 1), "case 15: the four screens use identical coverage wording");
  await nav(page, "/accounts?tab=credit");
  const mc = (await read("acct-mc7305")).map((c) => c && c.state).join();
  check(mc === "approved,has,partial", `case 15: an account can be approved, have a pending import and a partial calendar at once (${mc})`);
  check((await read("acct-ax1196")).map((c) => c && c.state).join() === "approved,none,unknown", "case 15: another account shows approved, no pending import and an unknown calendar");
  check((await read("acct-b1")).map((c) => c && c.state).join() === "approved,none,to_date", "case 15: the main account shows approved, no pending import and an unclosed month");
  await page.screenshot({ path: join(OUT, "m32-coverage-accounts.png"), fullPage: true });

  await page.locator('select[aria-label="חודש"]').selectOption("2026-10");
  await settle(page);
  await nav(page, "/");
  const oct = await read("home");
  check(oct.every((c) => c !== null) && oct.map((c) => c.state).join() === "unapproved,has,partial" && oct[1].text.includes("2"), `case 15: the synthetic month 2026-10 shows unapproved + 2 pending + partial (${oct.map((c) => c && c.state).join()})`);
  await nav(page, "/budgets?tab=month");
  const reasons = await page.locator('[data-testid^="cmp-reason-"]').allInnerTexts();
  check(reasons.length > 5 && reasons.every((x) => norm(x).includes("כיסוי חלקי")), `case 15: a partially covered month shows no comparison and says why (${reasons.length} rows)`);
  await context.close();
  for (const [scenario, want] of [["partial", "unapproved,has,partial"], ["unknown", "unapproved,has,unknown"]]) {
    const ctx = await open(browser, { width: 1280, height: 900, scenario });
    await go(ctx.page, "/");
    const states = await ctx.page.evaluate(() => ["approval", "pending", "calendar"].map((ax) => document.querySelector(`[data-testid="cov-home-${ax}"]`)?.getAttribute("data-state") ?? null).join());
    check(states === want, `case 15 [${scenario}]: home coverage chips read ${want} (got ${states})`);
    await ctx.context.close();
  }
});

// Case 16: loan repayment splits to the cent and stays out of expenses; net worth labels follow the three-part rule.
await caseRun("case 16", async () => {
  const { context, page } = await open(browser, { width: 1280, height: 900 });
  await go(page, "/accounts?tab=loans");
  const pay = await centsOf(page, "loans-lp-payment-l1");
  const prin = await centsOf(page, "loans-lp-principal-l1");
  const int = await centsOf(page, "loans-lp-interest-l1");
  check([pay, prin, int].every((v) => Number.isInteger(v)), `case 16: the loan row exposes payment, principal and interest in cents (${pay}/${prin}/${int})`);
  check(prin + int === pay, `case 16: principal ${prin} + interest ${int} = payment ${pay} to the cent`);
  check((await page.locator('[data-testid="loans-lp-l1"]').getAttribute("data-split")) === "known", "case 16: the default loan payment has a known split");
  await nav(page, "/budgets?tab=month");
  const intCard = parseCents(norm(await page.locator('[data-testid="cat-card-interest"] .pj-catcard-amounts').innerText()));
  check(intCard === int, `case 16: interest ${int} appears once, as the financing expense (${intCard})`);
  check((await page.locator('[data-testid^="cat-card-"]', { hasText: "החזר קרן" }).count()) === 0, "case 16: principal is not an expense category");
  await page.locator('[data-testid="budget-not-counted"] summary').click();
  check(norm(await page.locator('[data-testid="budget-not-counted"]').innerText()).includes("החזר קרן"), "case 16: principal is listed under what is not counted");
  await nav(page, "/");
  const a = await centsOf(page, "home-mp-income_minus_expense-value");
  const b = await centsOf(page, "home-mp-cash_flow-value");
  const principal = await centsOf(page, "home-mp-recon-principal");
  check(principal === prin, `case 16: the cash-flow reconciliation uses the same principal as the loan row (${principal}/${prin})`);
  check(a - principal === b && b < a, `case 16: cash flow ${b} = income minus expense ${a} - principal ${principal}, so principal reduces cash flow only`);
  await page.locator('[data-testid="home-mp-loans"] summary').click();
  check((await centsOf(page, "home-mp-lp-payment-l1")) === pay, "case 16: the full repayment is shown in the cash-flow block");
  const home = await readMoney(page, "home-left");
  check(Math.abs(home - a / 100) < 1, `case 16: the home hero equals income minus expense (${home} / ${a / 100})`);
  await nav(page, "/commitments?tab=agenda");
  const sched = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid^="commit-loan-pay-"]')).map((el) => { const k = el.getAttribute("data-testid").replace("commit-loan-pay-", ""); const g = (p) => Number(document.querySelector(`[data-testid="commit-loan-${p}-${k}"]`)?.getAttribute("data-cents")); return [k, Number(el.getAttribute("data-cents")), g("principal"), g("interest")]; }));
  check(sched.length >= 3 && sched.every(([, p, pr, i]) => pr + i === p), `case 16: every scheduled repayment splits to principal + interest (${sched.length} rows)`);
  await page.screenshot({ path: join(OUT, "m32-commitments-loans.png"), fullPage: true });

  await nav(page, "/accounts?tab=loans");
  await page.locator('[data-testid="fixture-loansplit"]').click();
  await page.waitForTimeout(250);
  const row = page.locator('[data-testid="loans-lp-unsplit"]');
  check((await row.count()) === 1 && (await row.getAttribute("data-split")) === "unknown", "case 16: a payment without a split is shown as unknown-split");
  const rowText = norm(await row.innerText());
  check(rowText.includes("פיצול לא ידוע") && !/₪0(?![\d.,])/.test(rowText), "case 16: the missing split reads פיצול לא ידוע, never ₪0");
  check((await page.locator('[data-testid="loans-lp-principal-unsplit"]').count()) === 0 && (await centsOf(page, "loans-lp-payment-unsplit")) === 60000, "case 16: no invented split, and the full payment is still shown");
  await page.screenshot({ path: join(OUT, "m32-loans-unsplit.png"), fullPage: true });
  await nav(page, "/");
  const a2 = await centsOf(page, "home-mp-income_minus_expense-value");
  const b2 = await centsOf(page, "home-mp-cash_flow-value");
  const p2 = await centsOf(page, "home-mp-recon-principal");
  const u2 = await centsOf(page, "home-mp-recon-unsplit");
  check(u2 === 60000 && a2 - p2 - u2 === b2, `case 16: the unsplit payment is in cash flow: ${a2} - ${p2} - ${u2} = ${b2}`);
  check(a2 === a, "case 16: the unsplit payment does not change income minus expense");

  await nav(page, "/accounts?tab=assets");
  const label = async () => norm(await page.locator('[data-testid="networth-label"]').innerText());
  const reason = async () => ((await page.locator('[data-testid="networth-reason"]').count()) === 0 ? "" : norm(await page.locator('[data-testid="networth-reason"]').innerText()));
  const sumOk = async () => {
    const comps = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="networth-components"] > li')).map((li) => ({ kind: li.getAttribute("data-kind"), cents: li.querySelector("[data-cents]")?.getAttribute("data-cents") ?? null })));
    const total = comps.reduce((s, c) => (c.cents === null ? s : s + (c.kind === "liability" ? -1 : 1) * Number(c.cents)), 0);
    return comps.length > 0 && total === (await centsOf(page, "networth"));
  };
  check((await label()) === "חסם תחתון" && (await reason()).includes("קרן פנסיה"), `case 16: realistic data (a non-negative asset without value) is a lower bound (${await label()})`);
  check(await sumOk(), "case 16: the component list adds up to the displayed net worth to the cent");
  await page.screenshot({ path: join(OUT, "m32-networth-lower-bound.png"), fullPage: true });
  const pick = async (v) => { await page.locator('[data-testid="fixture-networth"]').selectOption(v); await page.waitForTimeout(250); };
  await pick("all_known");
  check((await label()) === "שווי נקי" && (await reason()) === "" && (await sumOk()), "case 16: everything known is plain net worth, with no reason");
  await pick("missing_liability");
  check((await label()) === "שווי נקי חלקי" && (await reason()).includes("יתרת חוב לא ידועה"), `case 16: an unknown liability is partial, never a lower bound (${await label()})`);
  await pick("unknown_sign");
  check((await label()) === "שווי נקי חלקי" && (await reason()).includes("בלי סימן ידוע"), `case 16: a component of unknown sign is partial (${await label()})`);
  await pick("overlap");
  check((await label()) === "שווי נקי חלקי" && (await reason()).includes("ספירה כפולה"), `case 16: possible double counting is partial (${await label()})`);
  await page.screenshot({ path: join(OUT, "m32-networth-partial.png"), fullPage: true });
  await pick("realistic");
  check((await label()) === "חסם תחתון", "case 16: switching back restores the lower bound");
  await context.close();
});

// Case 17: add button, LTR numbers, tooltips and contrast of the new chips.
await caseRun("case 17", async () => {
  for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 800], [820, 1100], [390, 844]]) {
    const { context, page } = await open(browser, { width: w, height: h });
    for (const path of ["/", "/budgets?tab=month", "/reports?tab=monthly"]) {
      await go(page, path);
      const label = `case 17 @${w} ${path}`;
      const fab = await rectOf(page, ".pj-fab");
      check(!!fab && fab.x >= 0 && fab.y >= 0 && fab.x + fab.width <= w && fab.y + fab.height <= h, `${label}: the add button is fully inside the viewport`);
      const free = await page.evaluate(() => { const el = document.querySelector(".pj-fab"); if (!el) return false; const r = el.getBoundingClientRect(); return [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]].every(([fx, fy]) => { const hit = document.elementFromPoint(r.x + r.width * fx, r.y + r.height * fy); return !!hit && !!hit.closest(".pj-fab"); }); });
      check(free, `${label}: nothing sits on top of the add button`);
      if (w >= 768) check(!overlap(fab, await rectOf(page, ".pj-page")), `${label}: no overlap with the page content`);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(150);
      const fab2 = await rectOf(page, ".pj-fab");
      check(!!fab2 && fab2.x >= 0 && fab2.y >= 0 && fab2.x + fab2.width <= w && fab2.y + fab2.height <= h, `${label}: scrolled to the end, the add button is still whole`);
      check(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `${label}: no horizontal scroll`);
    }
    await context.close();
  }
  {
    const { context, page } = await open(browser, { width: 1280, height: 900 });
    for (const path of ["/", "/budgets?tab=month", "/accounts?tab=loans", "/accounts?tab=assets"]) {
      await go(page, path);
      const bad = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll(".pj-num, td.pj-numcol, th.pj-numcol")) {
          const cs = getComputedStyle(el);
          if (cs.direction !== "ltr" || !/isolate/.test(cs.unicodeBidi)) out.push(`${el.className}: ${(el.textContent || "").slice(0, 16)}`);
        }
        for (const el of document.querySelectorAll("[data-cents]")) {
          const text = el.textContent || "";
          if (/\d/.test(text) && !el.querySelector(".pj-num") && !el.classList.contains("pj-num")) out.push(`unisolated ${text.slice(0, 16)}`);
        }
        return out;
      });
      check(bad.length === 0, `case 17 ${path}: every numeric cell is an LTR isolate${bad.length ? ` [${bad.slice(0, 3).join("; ")}]` : ""}`);
    }
    for (const path of ["/", "/budgets?tab=month", "/accounts?tab=bank"]) {
      await go(page, path);
      const icons = await page.evaluate(() => {
        const found = Array.from(document.querySelectorAll("button, a")).filter((el) => {
          const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || "").trim() !== "");
          const words = Array.from(el.querySelectorAll("span, small")).some((n) => !n.closest(".pj-badge, .pj-sr") && !n.querySelector("svg") && (n.textContent || "").trim() !== "");
          return !own && !words && !!el.querySelector("svg");
        });
        found.forEach((el, i) => el.setAttribute("data-probe", String(i)));
        return found.map((el, i) => ({ i, label: el.getAttribute("aria-label") || "", title: el.getAttribute("title") || "", width: el.getBoundingClientRect().width }));
      });
      check(icons.length > 0 && icons.every((x) => x.label.trim() !== ""), `case 17 ${path}: all ${icons.length} icon-only controls have an aria-label${icons.filter((x) => x.label.trim() === "").length ? ` [missing on #${icons.filter((x) => x.label.trim() === "").map((x) => x.i).join(",")}]` : ""}`);
      const visible = icons.filter((x) => x.width > 0).slice(0, 4);
      for (const x of visible) {
        await page.mouse.move(2, 2);
        await page.locator(`[data-probe="${x.i}"]`).hover();
        const tip = page.locator(".pj-tooltip");
        const shown = await tip.waitFor({ state: "visible", timeout: 2000 }).then(() => true, () => false);
        const text = shown ? norm(await tip.innerText()) : "";
        check(shown && text.length > 0 && (x.label.includes(text) || text.includes(x.label)), `case 17 ${path}: hovering "${x.label}" shows a visible tooltip (${text})`);
      }
    }
    await go(page, "/");
    await page.locator(".pj-fab").focus();
    await page.locator(".pj-tooltip").waitFor({ state: "visible", timeout: 2000 }).catch(() => undefined);
    check(norm(await page.locator(".pj-tooltip").first().innerText().catch(() => "")) === "הוספה מהירה", "case 17: keyboard focus on the add button shows its tooltip");
    await context.close();
  }
  for (const theme of ALL_THEMES) {
    const { context, page } = await open(browser, { width: 1280, height: 900, theme });
    let worst = 99;
    let worstText = "";
    for (const [path, sel] of [["/accounts?tab=credit", ".pj-covchip"], ["/budgets?tab=month", ".pj-covchip, .pj-kpi-use .pj-chip"], ["/", ".pj-covchip, .pj-kpi-use .pj-chip"]]) {
      await go(page, path);
      const rs = await contrastAll(page, sel);
      check(rs.length > 0, `case 17 [${theme}] ${path}: status chips found for measuring (${rs.length})`);
      for (const r of rs) if (r.ratio < worst) { worst = r.ratio; worstText = r.text; }
    }
    check(worst >= 4.5, `case 17 [${theme}]: new status chips keep contrast >= 4.5 (lowest ${worst} on "${worstText}")`);
    await page.screenshot({ path: join(OUT, `m32-budget-theme-${theme}.png`), fullPage: true });
    await context.close();
  }
  {
    const { context, page } = await open(browser, { width: 1280, height: 800 });
    for (const [name, path] of [["home", "/"], ["budget-month", "/budgets?tab=month"], ["budget-plan", "/budgets?tab=plan"], ["accounts-credit", "/accounts?tab=credit"], ["accounts-loans", "/accounts?tab=loans"], ["accounts-assets", "/accounts?tab=assets"], ["reports-monthly", "/reports?tab=monthly"], ["reports-comparison", "/reports?tab=comparison"]]) await shot(page, `m32-d1280-${name}`, path);
    await context.close();
  }
  {
    const { context, page } = await open(browser, { width: 390, height: 844 });
    for (const [name, path] of [["home", "/"], ["budget-month", "/budgets?tab=month"], ["accounts-loans", "/accounts?tab=loans"], ["reports-monthly", "/reports?tab=monthly"]]) await shot(page, `m32-p390-${name}`, path);
    await context.close();
  }
  {
    const { context, page } = await open(browser, { width: 820, height: 1100 });
    for (const [name, path] of [["home", "/"], ["budget-month", "/budgets?tab=month"], ["accounts-credit", "/accounts?tab=credit"]]) await shot(page, `m32-t820-${name}`, path);
    await context.close();
  }
});

if (ONLY.size === 0) {
// Screenshots
{
  const { context, page } = await open(browser, { width: 1280, height: 800 });
  const shots = [
    ["home", "/"], ["tx-expenses", "/transactions?tab=expenses"], ["tx-incomes", "/transactions?tab=incomes"],
    ["budget-month", "/budgets?tab=month"], ["budget-plan", "/budgets?tab=plan"],
    ["accounts-credit", "/accounts?tab=credit"], ["accounts-bank", "/accounts?tab=bank"], ["accounts-reconcile", "/accounts?tab=reconcile"],
    ["accounts-connections", "/accounts?tab=connections"], ["accounts-loans", "/accounts?tab=loans"],
    ["goals-savings", "/accounts?tab=savings"], ["goals-assets", "/accounts?tab=assets"],
    ["reports-monthly", "/reports?tab=monthly"], ["reports-forecast", "/reports?tab=forecast"],
    ["commitments-agenda", "/commitments?tab=agenda"], ["commitments-calendar", "/commitments?tab=calendar"],
    ["settings-preferences", "/settings?tab=preferences"], ["manage", "/manage"], ["imports", "/imports"], ["data", "/data"],
    ["review", "/review"], ["alerts", "/alerts"], ["crm-list", "/crm/customers"], ["login", "/login"],
  ];
  for (const [name, path] of shots) await shot(page, `d1280-${name}`, path);
  await shot(page, "d1280-budget-category-drawer", "/budgets?tab=month", async (p) => { await p.locator(".pj-catcard").first().click(); await p.waitForTimeout(300); });
  await shot(page, "d1280-flow-credit-source", "/accounts?tab=credit&card=visa4821");
  await context.close();
}
for (const scenario of ["partial", "unknown", "empty", "error"]) {
  const { context, page } = await open(browser, { width: 1280, height: 800, scenario });
  await shot(page, `d1280-home-${scenario}`, "/");
  await context.close();
}
{
  const { context, page } = await open(browser, { width: 390, height: 844 });
  const shots = [
    ["home", "/"], ["transactions", "/transactions?tab=expenses"], ["budget-month", "/budgets?tab=month"], ["accounts-credit", "/accounts?tab=credit"],
    ["calendar", "/commitments?tab=calendar"], ["reports-monthly", "/reports?tab=monthly"], ["settings", "/settings?tab=preferences"], ["goals", "/accounts?tab=savings"],
    ["imports", "/imports"], ["login", "/login"],
  ];
  for (const [name, path] of shots) await shot(page, `p390-${name}`, path);
  await shot(page, "p390-more-sheet", "/", async (p) => { await p.locator("nav.pj-bottom-nav button").click(); await p.waitForTimeout(300); });
  await context.close();
}
{
  const { context, page } = await open(browser, { width: 390, height: 844, scenario: "unknown" });
  await shot(page, "p390-home-unknown", "/");
  await context.close();
}
{
  const { context, page } = await open(browser, { width: 820, height: 1100 });
  for (const [name, path] of [["home", "/"], ["budget-month", "/budgets?tab=month"], ["accounts-credit", "/accounts?tab=credit"], ["transactions", "/transactions?tab=expenses"]]) await shot(page, `t820-${name}`, path);
  await context.close();
}
for (const theme of ["dark-luxury", "forest", "light", "neon-purple", "ocean", "red-cyan", "rose-gold", "sunset"]) {
  const { context, page } = await open(browser, { width: 1280, height: 800, theme });
  await shot(page, `theme-${theme}-home`, "/");
  await context.close();
}

// M3 corrected screens
{
  const { context, page } = await open(browser, { width: 1280, height: 800 });
  await shot(page, "m3-budget-month", "/budgets?tab=month");
  await shot(page, "m3-categories-rules", "/settings?tab=categories");
  await shot(page, "m3-reports-12-months", "/reports?tab=monthly", async (p) => { await p.getByRole("radio", { name: "12 חודשים" }).click(); await p.waitForTimeout(200); });
  await shot(page, "m3-card-reconciliation", "/accounts?tab=credit");
  await shot(page, "m3-transparency-drawer", "/", async (p) => { await p.getByRole("button", { name: /מה בתוך היצא/ }).click(); await p.waitForTimeout(300); });
  await context.close();
}

}
await browser.close();
console.log(`\n${checks - failures.filter((f) => !f.startsWith("screenshot")).length}/${checks} checks passed; ${failures.length} failure(s).`);
if (failures.length) { console.log(failures.map((f) => ` - ${f}`).join("\n")); process.exit(1); }
