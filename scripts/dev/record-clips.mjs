// Records the three landing-page clips against the fictional recording server.
// Usage: node scripts/dev/record-clips.mjs http://localhost:5174 <credFile> <outDir>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [base, credFile, out] = process.argv.slice(2);
const cred = Object.fromEntries(fs.readFileSync(credFile, 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const size = { width: 1280, height: 800 };

// log in once, without recording
const login = await browser.newContext({ viewport: size });
const lp = await login.newPage();
await lp.goto(base + '/connexion', { waitUntil: 'networkidle' });
await lp.fill('#email', cred.identifiant);
await lp.fill('#password', cred.mot_de_passe);
await lp.click('button[type=submit]');
await lp.waitForURL(/\/app/, { timeout: 60000 });
const state = await login.storageState();
await login.close();

async function clip(name, fn) {
	const ctx = await browser.newContext({ viewport: size, storageState: state, recordVideo: { dir: path.join(out, 'raw'), size }, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
	const page = await ctx.newPage();
	const t0 = Date.now();
	const cues = [];
	const cue = (text, ms = 3500) => cues.push({ start: (Date.now() - t0) / 1000, end: (Date.now() - t0 + ms) / 1000, text });
	await fn(page, cue);
	await page.waitForTimeout(1200);
	const video = page.video();
	await ctx.close();
	const raw = await video.path();
	fs.renameSync(raw, path.join(out, `${name}.webm`));
	const ts = (s) => {
		const ms = Math.max(0, Math.round(s * 1000));
		const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
		const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
		const sec = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
		return `${h}:${m}:${sec}.${String(ms % 1000).padStart(3, '0')}`;
	};
	fs.writeFileSync(path.join(out, `${name}.fr.vtt`), 'WEBVTT\n\n' + cues.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.text}\n`).join('\n'));
	console.log('recorded', name, ((Date.now() - t0) / 1000).toFixed(1) + 's');
}

await clip('clip-1', async (page, cue) => {
	await page.goto(base + '/app/carte', { waitUntil: 'networkidle' });
	await page.waitForFunction(() => window.__pc?.map);
	await page.evaluate(() => window.__pc.map.setView([47.2335, -1.5495], 15));
	await page.waitForTimeout(1500);
	cue('On entoure le quartier où l’on travaille déjà.');
	await page.getByRole('button', { name: 'Dessiner à main levée' }).click();
	const box = await page.locator('.mapcol .map').boundingBox();
	const cx = box.x + box.width / 2;
	const cy = box.y + box.height / 2;
	const r = Math.min(box.width, box.height) * 0.36;
	await page.mouse.click(cx + r, cy);
	for (let a = 0; a <= 360; a += 10) {
		const rad = (a * Math.PI) / 180;
		await page.mouse.move(cx + r * Math.cos(rad) * 1.1, cy + r * Math.sin(rad) * 0.85, { steps: 2 });
		await page.waitForTimeout(25);
	}
	await page.mouse.click(cx + r * 1.1, cy + 2);
	await page.waitForTimeout(700);
	await page.fill('input[aria-label="Nom de la zone"]', 'Quartier Saint-Félix');
	await page.getByRole('button', { name: 'Enregistrer la zone' }).click();
	await page.waitForSelector('.hits li', { timeout: 30000 });
	cue('Les copropriétés de la zone apparaissent, avec leurs lots et leur syndic.', 4000);
	await page.waitForTimeout(3000);
	const item = page.locator('.hits li button', { hasText: 'ATLANTIQUE' }).first();
	await item.scrollIntoViewIfNeeded();
	await item.click();
	await page.waitForTimeout(1500);
	cue('Le syndic qui décide est à Rennes : hors de la zone, mais bien relié à l’immeuble.', 5000);
	await page.waitForTimeout(5000);
});

await clip('clip-2', async (page, cue) => {
	await page.goto(base + '/app/carte', { waitUntil: 'networkidle' });
	await page.waitForFunction(() => window.__pc?.map);
	await page.getByRole('button', { name: /Rechercher dans/ }).click();
	await page.waitForSelector('.hits li', { timeout: 30000 });
	const item = page.locator('.hits li button', { hasText: 'Les Glycines' }).first();
	await item.click();
	await page.waitForTimeout(1200);
	cue('Depuis la fiche de l’immeuble, on simule un passage.');
	await page.locator('.card-wrap').getByRole('button', { name: 'Simuler un passage' }).click();
	await page.waitForURL(/simuler/);
	await page.waitForTimeout(1500);
	cue('Une heure sur place, accès entre 7 h et 19 h, la semaine prochaine.', 3500);
	await page.waitForTimeout(2500);
	await page.getByRole('button', { name: 'Trouver les créneaux' }).click();
	cue('Prediclean teste chaque trou de la semaine avec les vrais trajets routiers.', 4500);
	await page.waitForSelector('.opt', { timeout: 90000 });
	await page.waitForTimeout(1500);
	cue('Les meilleurs créneaux : jour, heure, route en plus, temps à réserver, prix minimum.', 5000);
	await page.waitForTimeout(4500);
	await page.locator('.map-wrap').scrollIntoViewIfNeeded();
	cue('Sur la carte : en jaune les trajets ajoutés, en pointillé rouge le trajet remplacé.', 5000);
	await page.waitForTimeout(5000);
});

await clip('clip-3', async (page, cue) => {
	await page.goto(base + '/app/simuler?prospect=1', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Trouver les créneaux' }).click();
	await page.waitForSelector('.opt', { timeout: 90000 });
	await page.locator('.sentence').scrollIntoViewIfNeeded();
	cue('La phrase à dire au client, et le prix minimum conseillé.', 4500);
	await page.waitForTimeout(4000);
	await page.locator('h3', { hasText: 'Ce qui compose le prix' }).scrollIntoViewIfNeeded();
	cue('Chaque ligne du coût est visible : votre temps, le véhicule, les fournitures, la marge.', 5000);
	await page.waitForTimeout(4500);
	await page.locator('#q-price').scrollIntoViewIfNeeded();
	await page.locator('#q-price').pressSequentially('55', { delay: 150 });
	cue('À 55 € HT, ce qu’il reste par passage une fois tout payé.', 4500);
	await page.waitForTimeout(4000);
	await page.fill('input[aria-label="Nom du scénario"]', 'Avec Les Glycines');
	await page.getByRole('button', { name: 'Ajouter au scénario' }).click();
	await page.waitForTimeout(1500);
	await page.goto(base + '/app/previsions', { waitUntil: 'networkidle' });
	await page.waitForSelector('th.scen', { timeout: 20000 });
	cue('Dans les prévisions : la tournée confirmée et le scénario, côte à côte.', 5000);
	await page.waitForTimeout(5500);
});

await browser.close();
