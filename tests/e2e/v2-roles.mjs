// Role scoping check (rehearsal or a disposable instance: it creates two fictional accounts in the
// 20-person example workspace, then revokes them).
//   node tests/e2e/v2-roles.mjs <base-url> <owner-credentials-file>
import { chromium } from 'playwright';
import fs from 'node:fs';
const [base, credFile] = process.argv.slice(2);
const cred = Object.fromEntries(fs.readFileSync(credFile, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const check = (n, ok, d = '') => console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${d}`);
const browser = await chromium.launch();
async function session(email, password) {
	const ctx = await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris' });
	const page = await ctx.newPage();
	await page.goto(base + '/connexion');
	await page.fill('#email', email);
	await page.fill('#password', password);
	await page.click('button[type=submit]');
	await page.waitForURL(/\/app/, { timeout: 20000 });
	const api = (path, init = {}) => page.evaluate(async ([p, i]) => { const r = await fetch(p, i); return { status: r.status, body: await r.json().catch(() => null) }; }, [path, init]);
	return { page, api, ctx };
}
const owner = await session(cred.identifiant, cred.mot_de_passe);
await owner.api('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'team' }) });
const t = (await owner.api('/api/team')).body;
check('team workspace has 20 people (owner, 17 employees, 2 partners)', t.people.length === 20, `${t.people.length}`);
const emp = t.people.find((p) => p.kind === 'employee');
const sub = t.people.find((p) => p.kind === 'subcontractor');
const post = (path, body) => owner.api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const ge = (await post('/api/team/access', { action: 'grant', workerId: emp.id, role: 'employee', email: `agent-${Date.now()}@exemple.invalid` })).body;
const gs = (await post('/api/team/access', { action: 'grant', workerId: sub.id, role: 'subcontractor', email: `partenaire-${Date.now()}@exemple.invalid` })).body;
check('owner provisions two accounts with one-time passwords', !!ge?.password && !!gs?.password);
// find a future visit of the employee and offer one to the partner
const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); const monday = d.toISOString().slice(0, 10);
let offerId = null;
for (let i = 0; i < 5 && !offerId; i++) {
	const day = new Date(monday + 'T12:00:00Z'); day.setUTCDate(day.getUTCDate() + i);
	const date = day.toISOString().slice(0, 10);
	const dd = (await owner.api('/api/team/day?date=' + date)).body;
	const r = dd.routes.find((x) => x.kind === 'employee' && x.visits.length);
	if (r) {
		const o = await post('/api/team/offers', { action: 'create', contractId: r.visits[0].contractId, date, workerId: sub.id });
		offerId = o.body?.id ?? null;
	}
}
check('owner offers a visit to the partner', !!offerId);

const e = await session(ge.email, ge.password);
check('employee lands on Mes passages', e.page.url().includes('/app/moi'), e.page.url());
await e.page.goto(base + '/app/pilotage');
check('employee is kept out of Pilotage', e.page.url().includes('/app/moi'), e.page.url());
for (const p of ['/api/pilotage', '/api/quotes', '/api/billing?month=2026-11', '/api/team', '/api/customers', '/api/sites/1/carnet?month=2026-11', '/api/quotes/1/pdf']) {
	const r = await e.api(p);
	check(`employee gets 403 on ${p.split('?')[0]}`, r.status === 403, `HTTP ${r.status}`);
}
const md = await e.api('/api/me/day');
check('employee sees only their own day, without prices', md.status === 200 && !JSON.stringify(md.body).match(/price|cents/), `HTTP ${md.status}`);

const s = await session(gs.email, gs.password);
check('partner lands on offers and missions', s.page.url().includes('/app/partenaire'), s.page.url());
const offers = (await s.api('/api/me/offers')).body;
check('partner sees the offer, without access notes before accepting', offers.length >= 1 && offers.every((o) => o.status !== 'pending' || o.access === null));
const acc = await s.api('/api/me/offers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: offerId, accept: true }) });
check('partner accepts the offer', acc.status === 200 && acc.body.status === 'accepted', JSON.stringify(acc.body));
const again = await s.api('/api/me/offers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: offerId, accept: true }) });
check('a second acceptance is refused', again.status === 409, `HTTP ${again.status}`);
check('partner gets 403 on the round and on files', (await s.api('/api/round?from=2026-12-01&to=2026-12-01')).status === 403 && (await s.api('/api/quotes/1/pdf')).status === 403);

await post('/api/team/offers', { action: 'withdraw', id: offerId });
for (const w of [emp.id, sub.id]) await post('/api/team/access', { action: 'revoke', workerId: w });
const after = await e.api('/api/me/day');
check('revoked access ends the session', after.status === 401 || after.status === 403, `HTTP ${after.status}`);
await owner.api('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'real' }) });
await browser.close();
