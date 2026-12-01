import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import fs from 'node:fs';
const [base, credFile] = process.argv.slice(2);
const cred = Object.fromEntries(fs.readFileSync(credFile, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1300, height: 900 } })).newPage();
const report = async (name) => {
	const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).exclude('.leaflet-container').exclude('.ec').analyze();
	console.log(name, r.violations.length ? r.violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes[0].target.join(' ')}`).join(' | ') : 'OK');
};
await page.goto(base + '/', { waitUntil: 'networkidle' });
await report('landing');
await page.goto(base + '/connexion', { waitUntil: 'networkidle' });
await report('connexion');
await page.fill('#email', cred.identifiant); await page.fill('#password', cred.mot_de_passe);
await page.click('button[type=submit]'); await page.waitForURL(/\/app/);
await page.evaluate(() => fetch('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'demo' }) }));
for (const p of ['/app', '/app/carte', '/app/simuler', '/app/tournee', '/app/previsions', '/app/clients', '/app/reglages', '/app/import', '/app/modeles', '/app/prospects']) {
	await page.goto(base + p, { waitUntil: 'networkidle' });
	await page.waitForTimeout(800);
	await report(p);
}
await browser.close();
