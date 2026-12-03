// v3 milestone A on the rehearsal server (it confirms the tester's profile, so never on live):
//   node tests/e2e/v3-profiles.mjs <base-url> <credentials-file> [screenshot-dir]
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
	await api('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'real' }) });
	await page.goto(base + '/app');
	const url = page.url();
	if (url.includes('/app/profil')) {
		check(`${vp.name}: proposed profile asks for confirmation`, (await page.textContent('h1')).includes('Confirmez'));
		if (shots) await page.screenshot({ path: `${shots}/a-confirm-${vp.name}.png`, fullPage: true });
		await page.getByRole('button', { name: 'Confirmer ce profil' }).click();
		await page.waitForURL((u) => !u.pathname.startsWith('/app/profil'));
	}
	check(`${vp.name}: lands in the app after confirmation`, !page.url().includes('/app/profil'), page.url());
	// solo: no team module in menus, direct URL explains
	const nav = vp.name === 'desktop' ? await page.locator('nav.rail').innerText() : '';
	if (vp.name === 'desktop') check('solo: no Équipe in the menu', !/Équipe|Affectations/.test(nav));
	await page.goto(base + '/app/equipe');
	check(`${vp.name}: hidden page explains and links to the switch`, (await page.textContent('main')).includes('n’est pas dans votre profil') && (await page.locator('main a[href="/app/profil"]').count()) > 0);
	if (shots) await page.screenshot({ path: `${shots}/a-hidden-${vp.name}.png`, fullPage: true });
	await page.goto(base + '/app/reglages');
	check(`${vp.name}: réglages names what is hidden`, (await page.textContent('.profile-line')).includes('Masqué pour ce profil'));
	// review screen solo → equipe (not applied)
	await page.goto(base + '/app/profil');
	await page.locator('label', { hasText: 'Avec salariés' }).click();
	await page.getByRole('button', { name: 'Voir ce qui change' }).click();
	await page.waitForSelector('.review');
	check(`${vp.name}: review lists adds and needs`, (await page.textContent('.review')).includes('Ajoutez votre première personne'));
	if (shots) await page.screenshot({ path: `${shots}/a-review-${vp.name}.png`, fullPage: true });
	// example workspaces keep their profile and show the matching menus
	await api('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'demo' }) });
	await page.goto(base + '/app/equipe');
	check(`${vp.name}: renfort example shows Partenaires et renforts`, (await page.textContent('h1')).includes('Partenaires et renforts'));
	await api('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'team' }) });
	await page.goto(base + '/app/equipe');
	check(`${vp.name}: equipe example shows Équipe`, (await page.textContent('h1')).includes('Équipe'));
	await api('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'real' }) });
	check(`${vp.name}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
	await ctx.close();
}
await browser.close();
process.exit(fails ? 1 : 0);
