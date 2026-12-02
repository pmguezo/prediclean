// Anonymous landing page check: both stories can be finished (desktop and phone), keyboard and
// reduced motion work, no login, no API call, no outgoing message.
//   node tests/e2e/v2-landing.mjs <base-url> [shots-dir]
import { chromium, devices } from 'playwright';
const [base, shots = '/tmp'] = process.argv.slice(2);
const check = (n, ok, d = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${d}`);
const browser = await chromium.launch();
async function run(label, ctxOpts) {
	const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris', ...ctxOpts });
	const page = await ctx.newPage();
	const errors = [];
	const calls = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	page.on('request', (r) => {
		const u = new URL(r.url());
		if (u.pathname.startsWith('/api/') || /mailto:|smtp/.test(r.url()) || (r.method() !== 'GET' && u.origin !== new URL(base).origin)) calls.push(`${r.method()} ${r.url().slice(0, 80)}`);
	});
	await page.goto(base + '/', { waitUntil: 'networkidle' });
	const first = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map((s) => s.src).length);
	check(`${label}: first screen shows the question and the €50 result`, /50,00 € HT/.test(await page.locator('main').innerText()));
	const before = await page.locator('.story').count();
	check(`${label}: stories are not mounted before scrolling`, before === 0, `${before}`);
	await page.locator('#demo').scrollIntoViewIfNeeded();
	await page.waitForSelector('.story', { timeout: 15000 });
	const s1 = page.locator('.story').first();
	await s1.scrollIntoViewIfNeeded();
	if (!ctxOpts?.reducedMotion) {
		await page.waitForTimeout(4500);
		const cur = await s1.locator('.steps button[aria-current="step"]').innerText();
		check(`${label}: story 1 plays on its own while visible`, !cur.startsWith('1.'), cur);
	}
	// the visitor takes over: step through to the end, change the building and the price
	await s1.locator('.steps button').nth(1).click();
	await s1.locator('#sq-site').selectOption({ index: 1 });
	const stepAfter = await s1.locator('.steps button[aria-current="step"]').innerText();
	await page.waitForTimeout(4500);
	check(`${label}: first interaction stops the automation`, (await s1.locator('.steps button[aria-current="step"]').innerText()) === stepAfter);
	await s1.locator('.steps button').nth(3).click();
	await s1.locator('#sq-price').fill('80');
	await s1.locator('.steps button').nth(4).click();
	await s1.locator('#sq-body').fill('Bonjour, message modifié par le visiteur.');
	await s1.locator('.steps button').nth(5).click();
	const t1 = await s1.innerText();
	if (process.env.DEBUG) console.log(t1.slice(t1.indexOf('Ce que change'), t1.indexOf('Ce que change') + 300));
	check(`${label}: story 1 reaches the month comparison with the edited price`, /Ce que change ce chantier sur le mois/.test(t1) && /928,00/.test(t1));
	// keyboard: replay with Enter
	await s1.getByRole('button', { name: 'Rejouer depuis le début' }).focus();
	await page.keyboard.press('Enter');
	check(`${label}: keyboard replay returns to step 1`, (await s1.locator('.steps button[aria-current="step"]').innerText()).startsWith('1.'));
	const s2 = page.locator('.story').nth(1);
	await s2.scrollIntoViewIfNeeded();
	await page.waitForSelector('.story >> nth=1');
	await s2.locator('.steps button').nth(3).click();
	check(`${label}: story 2 can be finished`, /point de bascule|aussi intéressant/.test(await s2.innerText()));
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	check(`${label}: no horizontal scroll`, overflow <= 1, `${overflow}px`);
	check(`${label}: no API call, login or outgoing message`, calls.length === 0, calls.join(', '));
	check(`${label}: no page error`, errors.length === 0, errors[0] ?? '');
	await page.screenshot({ path: `${shots}/landing-${label}.png`, fullPage: true });
	void first;
	await ctx.close();
}
await run('ordinateur', { viewport: { width: 1360, height: 900 } });
await run('téléphone', { ...devices['iPhone 13'] });
await run('mouvement-réduit', { viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
await browser.close();
