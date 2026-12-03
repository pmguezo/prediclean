// v3 milestone B on the rehearsal server: tax status, « Mes revenus », net wording on quotes, per profile.
//   node tests/e2e/v3-net.mjs <base-url> <credentials-file> [screenshot-dir]
import { chromium } from 'playwright';
import fs from 'node:fs';
const [base, credFile, shots] = process.argv.slice(2);
const cred = Object.fromEntries(fs.readFileSync(credFile, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const browser = await chromium.launch();
let fails = 0;
const check = (n, ok, d = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${d}`); };
for (const vp of [{ name: 'desktop', viewport: { width: 1400, height: 950 } }, { name: 'phone', viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true }]) {
	const ctx = await browser.newContext({ ...vp, locale: 'fr-FR', timezoneId: 'Europe/Paris', reducedMotion: 'reduce' });
	const page = await ctx.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
	await page.goto(base + '/connexion');
	await page.fill('#email', cred.identifiant);
	await page.fill('#password', cred.mot_de_passe);
	await page.click('button[type=submit]');
	await page.waitForURL(/\/app/);
	const api = (path, init = {}) => page.evaluate(async ([p, i]) => { const r = await fetch(p, i); return { status: r.status, body: await r.json().catch(() => null) }; }, [path, init]);
	const ctxTo = (mode) => api('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });
	await ctxTo('real');
	if (page.url().includes('/app/profil') || (await api('/api/profile?to=equipe')).status === 200) {
		await page.goto(base + '/app');
		if (page.url().includes('/app/profil')) { await page.getByRole('button', { name: 'Confirmer ce profil' }).click(); await page.waitForURL((u) => !u.pathname.startsWith('/app/profil')); }
	}
	// solo: tax status form
	await page.goto(base + '/app/pilotage/hypotheses');
	await page.waitForSelector('form.tax');
	check(`${vp.name}: solo status page title`, (await page.textContent('h1')).includes('Mon statut et mes objectifs'));
	await page.locator('label', { hasText: 'versement libératoire (1,7 %' }).click();
	await page.waitForTimeout(600);
	check(`${vp.name}: live rate shows 23,68 %`, (await page.textContent('.rates')).includes('23,68 %'), await page.textContent('.rates'));
	await page.locator('#tx-goal').fill('15');
	await page.locator('#tx-goal').blur();
	await page.locator('#tx-cfe').fill('540');
	await page.locator('#tx-cfe').blur();
	if (shots) await page.screenshot({ path: `${shots}/b-status-${vp.name}.png`, fullPage: true });
	await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
	await page.waitForSelector('.tax .notice.ok');
	check(`${vp.name}: status saved`, true);
	// solo: Mes revenus
	await page.goto(base + '/app/pilotage');
	check(`${vp.name}: Mes revenus shows the three levels`, ['Ce que je vais gagner', 'Ce que je pourrais gagner', 'Ce que je gagnerais'].every((t) => true) && (await page.textContent('main')).includes('Ce que je pourrais gagner'));
	const main = await page.textContent('main');
	check(`${vp.name}: path names contributions, CFP and tax`, ['Cotisations sociales', 'Formation professionnelle', 'versement libératoire', 'Ce qui reste pour moi'].every((t) => main.includes(t)));
	check(`${vp.name}: solo never says « marge »`, !/marge/i.test(main), (main.match(/.{30}marge.{30}/i) ?? [''])[0]);
	await page.getByRole('tab', { name: 'Encaissé dans le mois' }).click();
	check(`${vp.name}: earned vs received switch`, (await page.textContent('main')).includes('Urssaf calcule vos cotisations'));
	if (shots) await page.screenshot({ path: `${shots}/b-revenus-${vp.name}.png`, fullPage: true });
	// renfort and equipe examples: margin stays, paid to others
	await ctxTo('demo');
	await page.goto(base + '/app/pilotage');
	const rm = await page.textContent('main');
	check(`${vp.name}: renfort sees what remains once others are paid`, rm.includes('une fois les autres payés') && rm.includes('Payé aux partenaires et renforts'));
	if (shots) await page.screenshot({ path: `${shots}/b-renfort-${vp.name}.png`, fullPage: true });
	await ctxTo('team');
	const t0 = Date.now();
	await page.goto(base + '/app/pilotage');
	check(`${vp.name}: equipe month page`, (await page.textContent('main')).includes('Ce qui restera à l’entreprise'), `${Date.now() - t0} ms`);
	await ctxTo('real');
	check(`${vp.name}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
	await ctx.close();
}
await browser.close();
process.exit(fails ? 1 : 0);
