// v4 UX & business logic refactor E2E verification (demo workspace only; real workspace untouched).
//   node tests/e2e/v4-ux-refactor.mjs <base-url> <credentials-file>
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const [base, credFile] = process.argv.slice(2);
if (!base || !credFile) {
	console.error('Usage: node tests/e2e/v4-ux-refactor.mjs <base-url> <credentials-file>');
	process.exit(2);
}

const cred = Object.fromEntries(
	fs
		.readFileSync(credFile, 'utf8')
		.split('\n')
		.filter((l) => l.includes('=') && !l.startsWith('#'))
		.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])
);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
const page = await ctx.newPage();

let fails = 0;
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
page.on('console', (m) => {
	if (m.type() === 'error' && !/geopf|tile|openstreetmap/i.test(m.text())) {
		errors.push('console: ' + m.text());
	}
});
page.on('response', (r) => {
	if (r.status() >= 500 && !/geopf|tile|openstreetmap/i.test(r.url())) {
		errors.push(`${r.status()} ${r.url()}`);
	}
});

const check = (name, ok, detail = '') => {
	if (!ok) fails++;
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

const api = (path, init = {}) =>
	page.evaluate(
		async ([p, i]) => {
			const r = await fetch(p, i);
			return { status: r.status, body: await r.json().catch(() => null) };
		},
		[path, init]
	);

try {
	// 1. Login and switch immediately to demo workspace (never touch real business)
	await page.goto(base + '/connexion', { waitUntil: 'networkidle' });
	await page.fill('#email', cred.identifiant);
	await page.fill('#password', cred.mot_de_passe);
	await page.click('button[type=submit]');
	await page.waitForURL(/\/app/);

	await api('/api/context', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ mode: 'demo' })
	});

	// 2. Modular Toolkit launchpad & "Mes outils" drawer
	await page.goto(base + '/app', { waitUntil: 'networkidle' });
	const appText = await page.locator('main').innerText();
	check('toolkit: /app renders Boîte à outils cards', /Tournée|Prospection|Devis/.test(appText));

	const toolsBtn = page.getByRole('button', { name: /Mes outils/i }).first();
	await toolsBtn.click();
	await page.waitForSelector('input[type=checkbox]', { timeout: 5000 });
	// Toggle Scénarios off via API/UI and confirm non-blocking direct URL banner
	const scenToggle = page.locator('label', { hasText: /Scénarios/i }).locator('input[type=checkbox]').first();
	const wasChecked = await scenToggle.isChecked();
	if (wasChecked) {
		await scenToggle.click();
		await page.waitForTimeout(600);
	}
	await page.goto(base + '/app/pilotage/scenarios', { waitUntil: 'networkidle' });
	const bannerText = await page.locator('body').innerText();
	check(
		'toolkit: hidden tool stays directly reachable with non-blocking enable banner',
		/Afficher dans mon menu|masqué/i.test(bannerText) && /Scénarios/.test(bannerText)
	);
	// Re-enable via banner button
	const reenableBtn = page.getByRole('button', { name: /Afficher dans mon menu/i });
	if (await reenableBtn.count()) {
		await reenableBtn.first().click();
		await page.waitForTimeout(600);
	} else {
		await api('/api/settings', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ enabledTools: ['tournee', 'prospection', 'devis', 'suivi', 'scenarios'] })
		});
	}

	// 3. Streamlined Settings (vehicle presets + VAT in %)
	await page.goto(base + '/app/reglages', { waitUntil: 'networkidle' });
	const regText = await page.locator('main').innerText();
	check(
		'settings: vehicle presets & simplified VAT shown',
		/Citadine|Utilitaire/i.test(regText) && !/centièmes de %/i.test(regText)
	);

	// 4. Map search UX + onlyProSyndic filter + contacts in DB
	await page.goto(base + '/app/carte', { waitUntil: 'domcontentloaded' });
	// Wait for auto-search results to populate
	await page.waitForSelector('.hit', { timeout: 25000 });
	const carteText = await page.locator('main').innerText();
	check('map: auto-loads hits on open without manual click', (await page.locator('.hit').count()) > 0, `${await page.locator('.hit').count()} hits`);
	check(
		'map: onlyProSyndic filter active & reports hidden copros',
		/syndic pro/i.test(carteText)
	);
	const hasContactPill = (await page.locator('.hit .pill-contact, .hit [title*="Téléphone"], .hit .c-pill, .hit').filter({ hasText: /☎|@|Tél|Mail|contact/i }).count()) > 0;
	const searchRes = await api('/api/prospect-search', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			areas: [{ id: 'nantes', name: 'Nantes centre', kind: 'radius', lat: 47.2184, lng: -1.5536, km: 3 }],
			categories: ['copro', 'syndic', 'bureaux'],
			onlyProSyndic: true
		})
	});
	const enrichedHits =
		(searchRes.body?.copros?.filter((c) => c.contacts?.phone || c.contacts?.email).length ?? 0) +
		(searchRes.body?.etabs?.filter((e) => e.contacts?.phone || e.contacts?.email).length ?? 0);
	check(
		'map & contacts: enriched phone/email present in search results',
		enrichedHits > 0,
		`${enrichedHits} enriched hits (UI contact badge: ${hasContactPill})`
	);
	const proCheck = searchRes.body?.copros?.every((c) => c.syndicType === 'professionnel') ?? false;
	check(
		'map filter: onlyProSyndic returns exclusively professional syndics',
		proCheck && (searchRes.body?.stats?.hiddenWithoutSyndic ?? 0) > 0,
		`hiddenWithoutSyndic=${searchRes.body?.stats?.hiddenWithoutSyndic}, copros=${searchRes.body?.copros?.length}`
	);

	// Click first hit to open ProspectCard
	await page.locator('.hit').first().click();
	await page.waitForTimeout(800);
	const addRoundBtn = page.getByRole('button', { name: /Ajouter à ma tournée/i });
	check('map: ProspectCard offers "+ Ajouter à ma tournée"', (await addRoundBtn.count()) > 0);

	// 5. On-the-fly Tournée Composer
	if (await addRoundBtn.count()) {
		await addRoundBtn.first().click();
		await page.waitForURL(/\/app\/tournee/, { timeout: 10000 });
	} else {
		await page.goto(base + '/app/tournee?composer=1', { waitUntil: 'domcontentloaded' });
	}
	await page.waitForSelector('main', { timeout: 10000 });
	await page.waitForTimeout(1000);
	const composerText = await page.locator('main').innerText();
	check(
		'tournee composer: opens with pre-filled stop or composer controls',
		/Composer une tournée|Enregistrer la tournée|Optimiser/i.test(composerText)
	);
	// Test draft-preview API directly with 2 Nantes stops
	const nextWed = new Date();
	nextWed.setDate(nextWed.getDate() + ((3 - nextWed.getDay() + 7) % 7 || 7));
	const dateIso = nextWed.toISOString().slice(0, 10);
	const previewRes = await api('/api/round/draft-preview', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			date: dateIso,
			optimize: true,
			stops: [
				{ key: 'a', label: 'Arrêt A', address: 'Nantes', lat: 47.2184, lng: -1.5536, durationMin: 45, priceCents: 4500 },
				{ key: 'b', label: 'Arrêt B', address: 'Nantes', lat: 47.2301, lng: -1.5682, durationMin: 30, priceCents: 3500 }
			]
		})
	});
	check(
		'tournee composer: draft-preview computes legs, km, and timing',
		previewRes.status === 200 && previewRes.body?.items?.length >= 2 && previewRes.body?.siteMin >= 75,
		`status=${previewRes.status} siteMin=${previewRes.body?.siteMin} travelMin=${previewRes.body?.travelMin} km=${((previewRes.body?.meters ?? 0) / 1000).toFixed(1)}`
	);

	// 6. Unified Scenarios lifecycle (create, inspect, inline review, discard)
	await page.goto(`${base}/app/pilotage/scenarios?action=reprice`, { waitUntil: 'networkidle' });
	const firstContractVal = await page.locator('#sc-c option:not([disabled])').first().getAttribute('value');
	check('scenarios: demo workspace has at least one contract', Boolean(firstContractVal), `contractId=${firstContractVal}`);
	if (firstContractVal) {
		await page.selectOption('#sc-c', firstContractVal);
		await page.fill('#sc-p', '64');
		await page.locator('form.form button[type=submit]').click();
		await page.waitForSelector('th.alt', { timeout: 25000 });
		const scenText = await page.locator('main').innerText();
		check(
			'scenarios: creates draft, shows verdict & comparison table',
			/Écart/.test(scenText) && /Chiffre d’affaires HT/.test(scenText)
		);
		// Open inline review panel (no redirect to /app/previsions!)
		const reviewBtn = page.getByRole('button', { name: /Appliquer à ma tournée/i }).first();
		await reviewBtn.click();
		await page.waitForSelector('button:has-text("Confirmer et appliquer")', { timeout: 15000 });
		check(
			'scenarios: inline review opens on the same page without teleporting',
			page.url().includes('/app/pilotage/scenarios') && /Confirmer et appliquer/i.test(await page.locator('main').innerText())
		);
		// Discard all drafts we created
		const scs = ((await api('/api/scenarios')).body ?? []).filter((x) => x.status === 'draft');
		for (const s of scs) {
			await api('/api/scenarios/' + s.id, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ action: 'discard' })
			});
		}
	}

	// 7. Mobile responsiveness check (iPhone 13: 390x844)
	const mobCtx = await browser.newContext({ ...devices['iPhone 13'], locale: 'fr-FR', timezoneId: 'Europe/Paris' });
	await mobCtx.addCookies(await ctx.cookies());
	const mob = await mobCtx.newPage();
	mob.on('pageerror', (e) => errors.push('mob pageerror: ' + String(e)));
	for (const p of ['/app', '/app/carte', '/app/tournee?composer=1', '/app/pilotage/scenarios', '/app/reglages']) {
		await mob.goto(base + p, { waitUntil: 'domcontentloaded' });
		await mob.waitForSelector('main', { timeout: 15000 });
		await mob.waitForTimeout(800);
		const overflow = await mob.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		check(`mobile ${p}: no horizontal overflow`, overflow <= 2, `overflow=${overflow}px`);
	}
	await mobCtx.close();

	// Restore demo settings & switch back to real context
	await api('/api/context', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ mode: 'reset' })
	});
	await api('/api/context', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ mode: 'real' })
	});

	check('no runtime console/page/5xx errors', errors.length === 0, errors.slice(0, 4).join(' | '));
} finally {
	await browser.close();
}

process.exit(fails ? 1 : 0);
