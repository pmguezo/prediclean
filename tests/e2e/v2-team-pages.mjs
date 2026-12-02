// Live check of the 20-person example workspace pages (read only; switches back to the real workspace).
//   node tests/e2e/v2-team-pages.mjs <base-url> <credentials-file>
import { chromium } from 'playwright';
import fs from 'node:fs';
const [base, credFile] = process.argv.slice(2);
const cred = Object.fromEntries(fs.readFileSync(credFile, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1400, height: 950 }, locale: 'fr-FR', timezoneId: 'Europe/Paris' })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('response', (r) => { if (r.status() >= 500 || r.status() === 404) errors.push(r.status() + ' ' + r.url()); });
await page.goto(base + '/connexion');
await page.fill('#email', cred.identifiant); await page.fill('#password', cred.mot_de_passe);
await page.click('button[type=submit]'); await page.waitForURL(/\/app/);
await page.evaluate(() => fetch('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'team' }) }));
for (const p of ['/app/equipe', '/app/tournee', '/app/planning/disponibilites', '/app/equipe/affectations', '/app/pilotage', '/app/pilotage/facturation', '/app/pilotage/tresorerie', '/app/pilotage/portefeuille', '/app/pilotage/scenarios']) {
  const t = Date.now(); const r = await page.goto(base + p, { waitUntil: 'networkidle', timeout: 60000 });
  const txt = (await page.locator('main').count()) ? await page.locator('main').innerText() : '';
  console.log(`${r.status() === 200 && txt.length > 100 ? 'PASS' : 'FAIL'} ${p} ${Date.now() - t} ms`);
}
console.log(errors.length ? 'FAIL errors ' + errors.slice(0, 3).join(' | ') : 'PASS no errors');
await page.evaluate(() => fetch('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'real' }) }));
await browser.close();
