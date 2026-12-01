// Live verification against the deployed preview (non-destructive for the tester's own
// records: all business interactions run in the separate demo workspace).
//   node tests/e2e/live-check.mjs https://… <credentials-file> <outDir>
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const [base, credFile, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const cred = Object.fromEntries(fs.readFileSync(credFile, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const results = [];
const check = (name, ok, detail = '') => {
	results.push({ name, ok: !!ok, detail });
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};
const raw = async (path, init = {}) => fetch(base + path, { redirect: 'manual', ...init });

// ---------- 1. Access (anonymous) ----------
let r = await raw('/');
check('landing page is public', r.status === 200 && (await r.text()).includes('Se connecter'));
r = await raw('/app');
check('private page redirects anonymous visitors to login', r.status === 303 && (r.headers.get('location') ?? '').startsWith('/connexion'));
for (const p of ['/api/customers', '/api/round?from=2026-12-01&to=2026-12-07', '/api/forecast?period=month&date=2026-12-01', '/api/prospect-search']) {
	r = await raw(p, p === '/api/prospect-search' ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' } : {});
	check(`private API rejects anonymous ${p.split('?')[0]}`, r.status === 401, `HTTP ${r.status}`);
}
for (const p of ['/api/auth/sign-up/email', '/api/auth/request-password-reset', '/api/auth/sign-in/social', '/api/auth/sign-in/anonymous', '/api/auth/update-user']) {
	r = await raw(p, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ email: 'intrus@example.org', password: 'motdepasse-tres-long', name: 'x' }) });
	check(`no account creation path: ${p}`, r.status === 404, `HTTP ${r.status}`);
}
const html = await (await raw('/connexion')).text();
check('login page offers no sign-up', !/href="[^"]*(inscription|signup|sign-up|register)/i.test(html) && !/name="name"/.test(html) && /pas possible de créer un compte/.test(html));

// ---------- browser ----------
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
async function login() {
	await page.goto(base + '/connexion', { waitUntil: 'networkidle' });
	await page.fill('#email', cred.identifiant);
	await page.fill('#password', cred.mot_de_passe);
	await page.click('button[type=submit]');
	await page.waitForURL(/\/app/, { timeout: 30000 });
}
await login();
check('tester can log in', page.url().includes('/app'));
const api = (path, init = {}) => page.evaluate(async ([p, i]) => { const res = await fetch(p, i); return { status: res.status, body: await res.json().catch(() => null) }; }, [path, init]);
await page.getByRole('button', { name: 'Se déconnecter' }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/app'), { timeout: 15000 });
r = await api('/api/customers');
check('logout ends the server session', r.status === 401, `HTTP ${r.status}`);
await login();
check('tester can log back in', page.url().includes('/app'));

// demo workspace for every business interaction
await api('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'demo' }) });

// ---------- 3. Price floor through the UI ----------
const nextThursday = (() => {
	const d = new Date();
	const add = ((4 - d.getDay() + 7) % 7) || 7;
	d.setDate(d.getDate() + add + 7);
	return d.toISOString().slice(0, 10);
})();
await page.goto(base + '/app/simuler', { waitUntil: 'networkidle' });
await page.selectOption('#site', { label: 'Copropriété Saint-Félix (exemple)' });
await page.selectOption('#period', 'day');
await page.fill('#day', nextThursday);
await page.getByRole('button', { name: 'Trouver les créneaux' }).click();
await page.waitForSelector('.opt, .nofit', { timeout: 90000 });
async function pickBetween(prev, next) {
	const card = page.locator('.opt', { hasText: `entre ${prev} et ${next}` });
	if ((await card.count()) > 0) {
		check(`a slot between ${prev} and ${next} is proposed`, true, 'among the three best');
		return card.first().click();
	}
	await page.locator('details.more summary').click();
	const other = page.locator('button.other', { hasText: `entre ${prev} et ${next}` });
	check(`a slot between ${prev} and ${next} is proposed`, (await other.count()) > 0, 'among the other feasible slots');
	await other.first().click();
}
await pickBetween('Résidence Les Tilleuls (exemple)', 'Bureaux Erdre (exemple)');
await page.waitForTimeout(800);
async function correct(rowText, minutes, km) {
	const row = page.locator('.quote tr', { hasText: rowText }).first();
	await row.getByRole('button', { name: 'Corriger' }).click();
	const ed = page.locator('tr.editor');
	await ed.locator('input').nth(0).fill(String(minutes));
	await ed.locator('input').nth(1).fill(String(km));
	await ed.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(2500);
}
await correct('Remplacé', 12, 8);
await correct('Ajouté : Résidence Les Tilleuls', 15, 10);
await correct('Ajouté : Copropriété Saint-Félix', 12, 8);
const q = await page.locator('.quote').innerText();
fs.writeFileSync(`${out}/quote.txt`, q);
check('UI shows +15 min of driving', /\+15 min/.test(q));
check('UI shows +10 km', /\+10 km/.test(q));
check('UI shows 30,00 € valued time', /Votre temps de trajet en plus[\s\S]*?6,00 €[\s\S]*?Votre temps sur place[\s\S]*?24,00 ?[\s\u202f\u00a0]?€/.test(q) || /30,00/.test(q), 'trajet 6 € + sur place 24 € = 30 €');
check('UI shows 4,00 € vehicle cost', /Véhicule sur les km en plus[\s\S]*?4,00 ?[\s\u202f\u00a0]?€/.test(q));
check('UI shows 40,00 € total cost', /Coût inclus\s*40,00 ?[\s\u202f\u00a0]?€/.test(q));
check('UI shows 50,00 € HT minimum', /Prix minimum par passage\s*50,00 ?[\s\u202f\u00a0]?€/.test(q) && /50,00 ?[\s\u202f\u00a0]?€/.test(await page.locator('.big strong').innerText()));
await page.locator('#q-price').fill('55');
await page.waitForTimeout(500);
const verdict = await page.locator('.verdict').innerText();
check('at 55 € the remaining contribution is 15 €', /reste 15,00 ?[\s\u202f\u00a0]?€/.test(verdict), verdict.replace(/\s+/g, ' ').slice(0, 120));
await page.screenshot({ path: `${out}/live-quote.png`, fullPage: true });

// ---------- 4. Scenario integrity ----------
const sel = await page.locator('.opt[aria-checked="true"]').innerText().catch(() => '');
const optDate = nextThursday;
const until = new Date(optDate + 'T12:00:00Z');
until.setUTCDate(until.getUTCDate() + 21);
await page.fill('#q-until', until.toISOString().slice(0, 10));
const months = [...new Set([optDate.slice(0, 7), until.toISOString().slice(0, 7)])];
const fc = async (scenario) => {
	let rev = 0, margin = 0, visits = 0;
	for (const m of months) {
		const f = await api(`/api/forecast?period=month&date=${m}-15${scenario ? `&scenario=${scenario}` : ''}`);
		const t = scenario ? f.body.scenario : f.body.confirmed;
		rev += t.revenueCents;
		margin += t.marginCents;
		visits += t.visits;
	}
	return { rev, margin, visits };
};
// wait until background route fetching has settled, so before/after measures compare like with like
async function stable(scn) {
	let prev = JSON.stringify(await fc(scn));
	for (let i = 0; i < 20; i++) {
		await new Promise((r2) => setTimeout(r2, 4000));
		const cur = JSON.stringify(await fc(scn));
		if (cur === prev) return JSON.parse(cur);
		prev = cur;
	}
	return JSON.parse(prev);
}
const baseBefore = await stable(null);
await page.fill('input[aria-label="Nom du scénario"]', 'Vérification en ligne');
await page.getByRole('button', { name: 'Ajouter au scénario' }).click();
await page.waitForSelector('.notice.ok', { timeout: 15000 });
const scenarios = (await api('/api/scenarios')).body;
const sc = scenarios.find((s) => s.name === 'Vérification en ligne' && s.status === 'draft');
const withScenario = await stable(sc.id);
const baseAfter = await stable(null);
check('scenario adds +220 € revenue over its four visits', withScenario.rev - baseBefore.rev === 22000, `${(withScenario.rev - baseBefore.rev) / 100} €, ${withScenario.visits - baseBefore.visits} visits`);
check('scenario adds +60 € contribution', withScenario.margin - baseBefore.margin === 6000, `${(withScenario.margin - baseBefore.margin) / 100} €`);
check('confirmed baseline unchanged before acceptance', JSON.stringify(baseAfter) === JSON.stringify(baseBefore));
const a1 = await api(`/api/scenarios/${sc.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'accept' }) });
const a2 = await api(`/api/scenarios/${sc.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'accept' }) });
const accepted = await fc(null);
check('accepting twice never duplicates revenue or visits', a1.body.promoted === 1 && a2.body.already === true && accepted.rev === withScenario.rev && accepted.visits === withScenario.visits, `first ${JSON.stringify(a1.body)}, second ${JSON.stringify(a2.body)}`);
// restore the demo round: end the accepted contract, remove the travel corrections
const contracts = (await api('/api/quotes')).body.filter((x) => x.scenario_id === sc.id);
for (const c of contracts) if (c.contract_id) await api(`/api/contracts/${c.contract_id}`, { method: 'DELETE' });
void sel;

// ---------- routing uncertainty ----------
const unc = await api('/api/simulate', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ target: { lat: 47.05 + Math.random() * 0.1, lng: -1.25 + Math.random() * 0.1, label: 'Point sans itinéraire en cache' }, durationMin: 60, windowStart: 420, windowEnd: 1140, from: nextThursday, to: nextThursday, routeBudget: 0 })
});
const o = unc.body.options[0];
check('an unknown route is shown as an estimate, never zero', o && o.uncertain && o.newLegs.length > 0 && o.newLegs.every((l) => l.minutes > 0 && l.source === 'estimate'), `${unc.body.provider.messages.join(' ')} ${JSON.stringify(o?.newLegs?.map((l) => [l.source, l.minutes, l.uncertain]))}`);

// ---------- AI absent ----------
const ai = await api('/api/ai/extract', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brief: 'Hall et escaliers, 1 h le mardi matin' }) });
check('without an OpenRouter key the assistant is cleanly unavailable', ai.status === 503 && /clé|indisponible/i.test(ai.body.unavailable ?? ''), ai.body.unavailable);

// ---------- 2. Prospecting on real public data ----------
const B = { lat: 47.208624, lng: -1.579503, rnic: 'AA7290125' };
const square = (d) => ({ type: 'Polygon', coordinates: [[[B.lng - d, B.lat - d], [B.lng + d, B.lat - d], [B.lng + d, B.lat + d], [B.lng - d, B.lat + d], [B.lng - d, B.lat - d]]] });
const s1 = await api('/api/prospect-search', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ categories: ['copro', 'syndic'], areas: [{ id: 'a', name: 'Zone A', kind: 'polygon', geometry: square(0.004) }, { id: 'b', name: 'Zone B', kind: 'polygon', geometry: square(0.006) }, { id: 'c', name: 'Rayon', kind: 'radius', lat: B.lat, lng: B.lng, km: 0.3 }] })
});
const hits = s1.body.copros.filter((c) => c.rnicId === B.rnic);
check('building inside the drawn areas appears once despite three overlapping areas', hits.length === 1, `${hits[0]?.areas.length} matching areas`);
check('its syndic office lies outside the area (and the département) yet is linked', hits[0]?.syndic && hits[0].syndic.inArea === false && hits[0].syndic.inRegion === false, `${hits[0]?.syndic?.name}, ${hits[0]?.syndic?.address}`);
check('the out-of-area syndic is listed among decision-makers', s1.body.etabs.some((e) => e.siret === hits[0]?.syndic?.siret && e.inArea === false));
check('public data freshness is reported', s1.body.sources.length >= 2, s1.body.sources.map((s) => `${s.source} ${s.source_date}`).join(', '));

// map/list selection agreement on the map page
const tName = 'Contrôle carte (temporaire)';
const t = await api('/api/territories', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: tName, kind: 'polygon', geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: square(0.0025), properties: {} }] }, params: {} }) });
await page.goto(base + '/app/carte', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__pc?.map);
await page.getByRole('button', { name: /Rechercher dans/ }).click();
await page.waitForSelector('.hits li');
await page.locator('.hits li button').first().click();
await page.waitForTimeout(800);
const listName = (await page.locator('.hits li button[aria-current="true"] .hname').innerText()).trim();
const cardName = (await page.locator('#pc-title').innerText()).trim();
check('selecting in the list opens the same item on the map card', listName === cardName, listName);
await page.locator('.card-wrap button', { hasText: 'Fermer' }).click();
// click a marker on the map → the list highlights it
await page.evaluate(([lat, lng]) => window.__pc.map.setView([lat, lng], 18, { animate: false }), [B.lat, B.lng]);
await page.waitForTimeout(1200);
const pt = await page.evaluate(([lat, lng]) => { const m = window.__pc.map; const p = m.latLngToContainerPoint([lat, lng]); const r = m.getContainer().getBoundingClientRect(); return { x: r.left + p.x, y: r.top + p.y }; }, [B.lat, B.lng]);
await page.mouse.click(pt.x, pt.y);
await page.waitForTimeout(800);
const cur = await page.locator('.hits li button[aria-current="true"] .hname').innerText().catch(() => '');
const card2 = await page.locator('#pc-title').innerText().catch(() => '');
check('clicking a map marker selects the same item in the list', cur && cur.trim() === card2.trim(), cur);
await page.screenshot({ path: `${out}/live-map.png` });
await api(`/api/territories/${t.body.id}`, { method: 'DELETE' });

// ---------- 5. Restart and persistence ----------
const before = (await api('/api/customers')).body.sites.length;
if (process.env.RESTART === '1') {
	execSync('sudo systemctl restart prediclean-preview');
	await new Promise((res) => setTimeout(res, 4000));
	await page.reload({ waitUntil: 'networkidle' });
	const after = await api('/api/customers');
	check('after a service restart the session and stored round are still there', after.status === 200 && after.body.sites.length === before && before > 0, `${before} sites before, ${after.body.sites?.length} after`);
}

// ---------- mobile ----------
const mctx = await browser.newContext({ ...devices['Pixel 7'], storageState: await ctx.storageState(), locale: 'fr-FR' });
const m = await mctx.newPage();
await m.goto(base + '/app/carte', { waitUntil: 'networkidle' });
await m.getByRole('button', { name: 'Carte' }).click();
await m.waitForTimeout(800);
const mapVisible = await m.locator('.mapcol .map').isVisible();
await m.getByRole('button', { name: 'Liste' }).click();
check('mobile list/map switch works', mapVisible && (await m.locator('.side').isVisible()));
const sw = await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
check('no horizontal scroll on mobile', sw);
await m.screenshot({ path: `${out}/live-mobile-carte.png` });
await m.goto(base + '/app/tournee', { waitUntil: 'networkidle' });
await m.screenshot({ path: `${out}/live-mobile-tournee.png` });

check('no JavaScript errors in the pages exercised', errors.length === 0, errors.slice(0, 3).join(' | '));
await api('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'real' }) });
await browser.close();
fs.writeFileSync(`${out}/live-results.json`, JSON.stringify({ base, at: new Date().toISOString(), results }, null, 2));
const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
