// Dev helper: log in with the local tester credentials file and screenshot pages.
// Usage: node scripts/dev/shot.mjs <baseUrl> <outDir> <path> [<path>...]  (env MOBILE=1, DEMO=1)
import { chromium, devices } from 'playwright';
import fs from 'node:fs';
const [base, out, ...paths] = process.argv.slice(2);
const cred = Object.fromEntries(fs.readFileSync(process.env.CRED_FILE ?? 'data/secrets/tester-credentials.txt', 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const browser = await chromium.launch();
const ctx = await browser.newContext(process.env.MOBILE ? { ...devices['Pixel 7'] } : { viewport: { width: 1400, height: 1000 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(base + '/connexion', { waitUntil: 'networkidle' });
await page.fill('#email', cred.identifiant);
await page.fill('#password', cred.mot_de_passe);
await page.click('button[type=submit]');
await page.waitForURL(/\/app/, { timeout: 60000 });
if (process.env.DEMO) {
	await page.evaluate(() => fetch('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'demo' }) }));
}
fs.mkdirSync(out, { recursive: true });
for (const p of paths) {
	await page.goto(base + p, { waitUntil: 'networkidle' });
	await page.waitForTimeout(1500);
	const name = p.replace(/[^a-z0-9]+/gi, '_') || 'root';
	await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
}
if (process.env.SIMULATE) {
	await page.goto(base + '/app/simuler', { waitUntil: 'networkidle' });
	await page.click('button[type=submit]');
	await page.waitForSelector('.opt, .nofit', { timeout: 60000 });
	await page.waitForTimeout(1500);
	await page.screenshot({ path: `${out}/simulate.png`, fullPage: true });
}
console.log('errors:', errors.slice(0, 10));
await browser.close();
