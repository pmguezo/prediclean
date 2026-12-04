// v3 landing (anonymous): first screen, shared profile choice, four showcases, phone and desktop,
// reduced motion and keyboard, no horizontal scroll at 360 px, tiles only once a map is near.
//   node tests/e2e/v3-landing.mjs <base-url> [screenshot-dir]
import { chromium } from 'playwright';
const [base, shots] = process.argv.slice(2);
const browser = await chromium.launch();
let fails = 0;
const check = (n, ok, d = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${d}`); };
for (const vp of [{ name: 'phone', viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true }, { name: 'desktop', viewport: { width: 1366, height: 860 } }]) {
	const ctx = await browser.newContext({ ...vp, locale: 'fr-FR', reducedMotion: 'reduce' });
	const page = await ctx.newPage();
	const errors = [];
	const tiles = [];
	let leaflet = false;
	page.on('pageerror', (e) => errors.push(String(e)));
	page.on('console', (m) => { if (m.type() === 'error' && !/geopf|tile/i.test(m.text())) errors.push(m.text()); });
	page.on('request', (r) => { if (/geopf\.fr\/wmts/.test(r.url())) tiles.push(r.url()); if (/leaflet/i.test(r.url())) leaflet = true; });
	await page.goto(base + '/', { waitUntil: 'networkidle' });
	check(`${vp.name}: no top bar, title, Connexion and three profile buttons`, (await page.locator('header').count()) === 0 && (await page.textContent('h1')) === 'Prediclean' && (await page.getByRole('link', { name: 'Connexion' }).count()) === 1 && (await page.locator('.row3 button').count()) === 3);
	check(`${vp.name}: first screen loads no map, no tiles`, !leaflet && tiles.length === 0);
	const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	check(`${vp.name}: no horizontal scroll`, sw <= 0, String(sw));
	const rowY = await page.locator('.row3 button').evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
	check(`${vp.name}: profile buttons on one row`, new Set(rowY).size === 1, rowY.join(','));
	if (shots) await page.screenshot({ path: `${shots}/d-first-${vp.name}.png` });
	// keyboard: Tab to the second profile button and press Enter
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Enter');
	await page.waitForSelector('#carte .frame', { timeout: 20000 });
	check(`${vp.name}: keyboard choice sets « Avec des renforts » and the URL`, page.url().includes('profil=renfort') && (await page.locator('#carte [role=radio][aria-checked=true]').textContent()) === 'Avec des renforts');
	await page.waitForTimeout(1500);
	check(`${vp.name}: tiles requested once the map is near`, tiles.length > 0, String(tiles.length));
	// sub-steps of « Chercher »
	await page.locator('#carte').getByRole('button', { name: 'Chercher dans le quartier' }).click();
	const subs = await page.locator('#carte .dot').count();
	check(`${vp.name}: search methods as sub-steps`, subs === 5);
	for (let i = 0; i < 4; i++) await page.locator('#carte').getByRole('button', { name: 'Autre façon de chercher' }).click();
	check(`${vp.name}: « près d’une tournée » for renfort`, (await page.textContent('#carte h3')).includes('Près d’une tournée'));
	if (shots) await page.screenshot({ path: `${shots}/d-map-${vp.name}.png` });
	// switch profile from a showcase: all reset, solo wording
	await page.locator('#carte [role=radio]', { hasText: 'En solo' }).click();
	check(`${vp.name}: switching resets to step 1`, (await page.textContent('#carte h3')).includes('ma tournée'));
	await page.locator('#devis').scrollIntoViewIfNeeded();
	await page.waitForSelector('#devis .frame');
	await page.locator('#devis').getByRole('button', { name: 'Trouver le créneau' }).click();
	await page.locator('#devis').getByRole('button', { name: 'Et le prix ?' }).click();
	await page.locator('#devis').getByRole('button', { name: 'Voir le résultat' }).click();
	const q = await page.textContent('#devis');
	check(`${vp.name}: solo quote says net per month and per worked hour`, /net par mois/.test(q) && /par heure travaillée/.test(q) && !/marge/i.test(q));
	if (shots) await page.screenshot({ path: `${shots}/d-quote-${vp.name}.png` });
	await page.locator('#devis [role=radio]', { hasText: 'Avec salariés' }).click();
	await page.locator('#devis').getByRole('button', { name: 'Trouver le créneau' }).click();
	await page.locator('#devis').getByRole('button', { name: 'Et le prix ?' }).click();
	await page.locator('#devis').getByRole('button', { name: 'Voir le résultat' }).click();
	check(`${vp.name}: equipe quote shows payroll`, /masse salariale/.test(await page.textContent('#devis')));
	check(`${vp.name}: the choice is shared by every showcase`, (await page.locator('#carte [role=radio][aria-checked=true]').textContent()) === 'Avec salariés');
	await page.locator('#semaine').scrollIntoViewIfNeeded();
	await page.waitForSelector('#semaine .ev');
	await page.locator('#semaine .ev').first().click();
	if (vp.name === 'phone') {
		await page.locator('#semaine').getByRole('tab', { name: 'Carte' }).click();
		await page.waitForTimeout(800);
		check('phone: week tabs switch to the map', await page.locator('#semaine .layout > .map').isVisible());
	}
	check(`${vp.name}: selection shown in both views`, (await page.locator('#semaine .ev.on').count()) === 1 && (await page.locator('#semaine .lp-n.on').count()) === 1);
	if (shots) await page.screenshot({ path: `${shots}/d-week-${vp.name}.png` });
	await page.locator('#message').scrollIntoViewIfNeeded();
	await page.waitForSelector('#message .mail');
	check(`${vp.name}: message shows missing fields`, (await page.locator('#message .gap').count()) > 0);
	await page.reload({ waitUntil: 'networkidle' });
	check(`${vp.name}: choice survives a reload`, (await page.locator('.row3 button[aria-pressed=true]').textContent()) === 'Avec salariés');
	const sw2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	check(`${vp.name}: still no horizontal scroll with showcases`, sw2 <= 0, String(sw2));
	check(`${vp.name}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
	await ctx.close();
}
await browser.close();
process.exit(fails ? 1 : 0);
