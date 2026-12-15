// « Rechercher les coordonnées »: find a buyer's published business contact points.
//
// 1. Identity: the SIRENE establishment (name, brand, address, SIREN/SIRET of the branch).
// 2. Website discovery (fast, respectful, offline-safe):
//    a) Website provided by the owner, OR
//    b) Verified official domain discovery via DNS + HTTPS on smart French domain candidates
//       (verified against SIREN/SIRET, postal code/city, or strong name+activity match), OR
//    c) Fast best-effort OpenStreetMap (Overpass) fallback (4 s cap, never blocks 60 s).
// 3. Multi-page extraction (robots.txt honoured, ≤4 pages: home, contact, local branch/agence,
//    mentions-legales): parses JSON-LD structured data, tel:/mailto: links and page text.
//    Only published *generic* business mailboxes, business phones and contact-form URLs are kept;
//    personal addresses, DPO/RGPD and consumer-mediator emails are excluded.
// 4. Every value keeps its source URL, date, channel and branch-match quality.
// Nothing is invented, bought or sent: the owner verifies and decides.
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { all, one, run } from './db/index.ts';
import { ValidationError } from './errors.ts';

const UA = 'prediclean-contact-check/1.1 (recherche ponctuelle déclenchée par un utilisateur ; respect de robots.txt)';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

const GENERIC_LOCAL = [
	'contact', 'contacts', 'accueil', 'info', 'infos', 'information', 'informations', 'agence', 'agences', 'syndic', 'syndics', 'gestion', 'gerance', 'administration',
	'secretariat', 'bonjour', 'hello', 'commercial', 'copropriete', 'coproprietes', 'copro', 'standard', 'service', 'services', 'clients', 'client',
	'nantes', 'office', 'cabinet', 'immobilier', 'location', 'transaction', 'reception', 'mail', 'courrier', 'devis', 'rh', 'compta', 'comptabilite', 'direction', 'relation'
];

const EXCLUDED_LOCAL = new Set(['rgpd', 'dpo', 'cnil', 'donnees', 'privacy', 'webmaster', 'web', 'noreply', 'no-reply', 'donotreply', 'abuse', 'postmaster', 'hostmaster', 'admin', 'support', 'technique', 'dev', 'seo', 'marketing']);

const EXCLUDED_DOMAINS = [
	'example.com', 'exemple.fr', 'sentry.io', 'wixpress.com', 'domain.com', 'email.com', 'w3.org', 'schema.org', 'google.com', 'facebook.com',
	'anmconso.com', 'anm-conso.com', 'medimmoconso.fr', 'vivonsmieuxensemble.fr', 'cm2c.net', 'cnpm-mediation-consommation.eu', 'mediation-conso.fr', 'mediateur-consommation.fr',
	'vupar.fr', 'solocal.com', 'pagesjaunes.fr', 'immo-facile.com', 'hektor.immo'
];

/** Known French real-estate / syndic network domains (matched only when brand tokens clearly match). */
const KNOWN_NETWORKS: [RegExp, string[]][] = [
	[/\bfoncia\b/, ['www.foncia.com', 'fr.foncia.com']],
	[/\bcitya\b/, ['www.citya.com']],
	[/\bnexity\b/, ['www.nexity.fr']],
	[/\bsergic\b/, ['www.sergic.com']],
	[/\bsquare\s*habitat\b/, ['www.squarehabitat.fr']],
	[/\bkermarrec\b/, ['www.kermarrec-habitation.fr', 'www.kermarrec-immobilier.fr']],
	[/\blamotte\b/, ['www.lamotte.fr']],
	[/\bcisn\b/, ['www.cisn.fr', 'www.cisn-immobilier.fr']],
	[/\borpi\b/, ['www.orpi.com']],
	[/\blaforet\b/, ['www.laforet.com']],
	[/\bcentury\s*21\b/, ['www.century21.fr']],
	[/\bguy\s*hoquet\b/, ['www.guy-hoquet.com']],
	[/\bimmo\s*de\s*france\b/, ['www.immodefrance.com', 'www.immodefrance-ouest.fr']],
	[/\bthierry\b.*\b(immo|cabinet|syndic)\b|\b(cabinet|syndic)\b.*\bthierry\b/, ['www.thierry-immobilier.fr']],
	[/\bbras\b.*\b(immo|cabinet|syndic)\b|\b(cabinet|syndic)\b.*\bbras\b/, ['www.bras-immobilier.fr']],
	[/\bblot\b.*\b(immo|syndic|habitat)\b/, ['www.blot-immobilier.fr']],
	[/\bpichet\b/, ['www.pichet.fr']],
	[/\bcarmen\b.*\bimmo/, ['www.carmen-immobilier.com']],
	[/\bhuman\b.*\bimmo/, ['www.human-immobilier.fr']],
	[/\bloiselet\b/, ['www.loiselet-daigremont.com']],
	[/\boralia\b/, ['www.oralia.fr']],
	[/\blamy\b/, ['www.lamy-immobilier.fr']],
	[/\bprocivis\b/, ['www.procivis.fr']],
	[/\bsogimmo\b/, ['www.sogimmo.fr']]
];

export interface Found {
	channel: 'email' | 'phone' | 'form' | 'website';
	value: string;
	sourceUrl: string;
	source: 'website' | 'osm' | 'manual';
	branchMatch: 'matched' | 'head_office' | 'ambiguous' | 'unknown' | 'wrong';
}

let lastNet = 0;
async function polite(ms = 300) {
	const wait = Math.max(0, lastNet + ms - Date.now());
	if (wait) await new Promise((r) => setTimeout(r, wait));
	lastNet = Date.now();
}

async function fetchText(url: string, timeoutMs = 5500, maxBytes = 600_000): Promise<{ status: number; text: string; finalUrl: string }> {
	if (process.env.PROVIDERS_OFFLINE === '1') throw new Error('fournisseurs désactivés');
	await polite(250);
	const ctrl = new AbortController();
	const t = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const r = await fetch(url, {
			signal: ctrl.signal,
			redirect: 'follow',
			headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,text/plain;q=0.8', 'accept-language': 'fr-FR,fr;q=0.9' }
		});
		const buf = await r.arrayBuffer();
		const text = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, maxBytes));
		return { status: r.status, text, finalUrl: r.url };
	} catch (e) {
		throw new Error((e as Error).name === 'AbortError' ? 'délai dépassé' : (e as Error).message);
	} finally {
		clearTimeout(t);
	}
}

/** Minimal robots.txt check for our user agent and "*". */
export function robotsAllows(robots: string, path: string): boolean {
	const lines = robots.split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim());
	let applies = false;
	let any = false;
	const rules: { allow: boolean; p: string }[] = [];
	for (const l of lines) {
		const [k, ...rest] = l.split(':');
		const v = rest.join(':').trim();
		if (/^user-agent$/i.test(k)) {
			applies = v === '*' || /prediclean/i.test(v);
			if (applies) any = true;
		} else if (applies && /^disallow$/i.test(k) && v) rules.push({ allow: false, p: v });
		else if (applies && /^allow$/i.test(k) && v) rules.push({ allow: true, p: v });
	}
	if (!any) return true;
	const m = rules.filter((r) => path.startsWith(r.p.replace(/\*.*$/, ''))).sort((a, b) => b.p.length - a.p.length)[0];
	return !m || m.allow;
}

const norm = (s: string) =>
	s
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

const STOP = new Set([
	'sarl', 'sas', 'sa', 'eurl', 'sasu', 'snc', 'selarl', 'scop', 'sem', 'association', 'et', 'de', 'des', 'du', 'la', 'le', 'les', 'aux', 'sur', 'en',
	'immobilier', 'immobiliere', 'immo', 'gestion', 'cabinet', 'agence', 'syndic', 'groupe', 'nantes', 'france', 'sci', 'societe', 'services', 'service',
	'ouest', 'atlantique', 'loire', 'bretagne', 'pays', 'associes', 'fils', 'holding', 'exploitation', 'entreprise', 'etablissement'
]);

const LEGAL_FORMS = new Set(['sarl', 'sas', 'sa', 'eurl', 'sasu', 'snc', 'sci', 'selarl', 'societe', 'ets', 'ste', 'sté']);

export const nameTokens = (s: string) => norm(s).split(' ').filter((t) => t.length >= 3 && !STOP.has(t));

function registrableDomain(hostname: string): string {
	const parts = hostname.toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
	return parts.length >= 2 ? parts.slice(-2).join('.') : parts.join('.');
}

export function isGenericEmail(email: string, nameHint = '', siteHostname = ''): boolean {
	const clean = email.trim().toLowerCase();
	const parts = clean.split('@');
	if (parts.length !== 2) return false;
	const [local, domain] = parts;
	if (!local || !domain || !domain.includes('.')) return false;
	if (/\.(png|jpg|jpeg|gif|svg|webp|js|css|pdf)$/.test(domain)) return false;
	if (EXCLUDED_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d))) return false;
	if (/mediateur|mediation/.test(domain)) return false;
	const l = local.replace(/[-_.]?\d+$/, '');
	if (EXCLUDED_LOCAL.has(l) || /^(rgpd|dpo|cnil|no-?reply|webmaster)[._-]/.test(l)) return false;

	// If we crawled a specific company website, ignore emails belonging to unrelated third-party domains (e.g. web agency footer),
	// except common French business mail hosts (orange, wanadoo, free, sfr, gmail, outlook, laposte) when local matches the business name.
	if (siteHostname) {
		const siteReg = registrableDomain(siteHostname);
		const mailReg = registrableDomain(domain);
		const commonHost = /^(orange|wanadoo|free|sfr|gmail|outlook|hotmail|laposte|bbox|icloud|yahoo)\./.test(mailReg);
		if (siteReg && mailReg !== siteReg && !commonHost) {
			const toks = nameTokens(nameHint);
			if (!toks.some((t) => mailReg.includes(t))) return false;
		}
	}

	if (GENERIC_LOCAL.includes(l)) return true;
	if (GENERIC_LOCAL.some((g) => l === `${g}s` || l.startsWith(`${g}.`) || l.startsWith(`${g}-`) || l.endsWith(`.${g}`) || l.endsWith(`-${g}`))) return true;
	// the agency's own name as mailbox (e.g. cisn@…) is generic; a "firstname.lastname" never is
	if (/[._]/.test(l)) return false;
	const toks = nameTokens(nameHint);
	return toks.some((t) => l === t || l.includes(t));
}

export function formatFrenchPhone(raw: string): string | null {
	const cleaned = raw.replace(/\(0\)/g, '').replace(/^(\+33|0033)/, '0').replace(/\D/g, '');
	if (!/^0[1-589]\d{8}$/.test(cleaned)) return null;
	// reject obvious fake / placeholder numbers
	if (/^0\d(\d)\1{7}$/.test(cleaned) || cleaned === '0123456789') return null;
	return cleaned.replace(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1 $2 $3 $4 $5');
}

export function extractPhones(html: string): string[] {
	const out = new Set<string>();
	// 1. Structured JSON-LD telephone fields
	for (const m of html.matchAll(/"telephone"\s*:\s*"([^"]{8,28})"/gi)) {
		const d = formatFrenchPhone(m[1]);
		if (d) out.add(d);
	}
	// 2. Explicit tel: links
	for (const m of html.matchAll(/tel:([+\d][\d .\-()]{8,22})/gi)) {
		const d = formatFrenchPhone(m[1]);
		if (d) out.add(d);
	}
	// 3. Visible text (strip scripts/styles first so coordinates/IDs in JS are never matched)
	const text = html
		.replace(/<script[\s\S]*?<\/script>/gi, ' ')
		.replace(/<style[\s\S]*?<\/style>/gi, ' ')
		.replace(/<[^>]+>/g, ' ');
	for (const m of text.matchAll(/(?:(?:\+33|0033)\s*(?:\(0\)\s*)?|\b0)[1-59](?:[ .\-]?\d{2}){4}\b/g)) {
		// avoid matching fragments inside 14-digit SIRETs or long numbers
		const idx = m.index ?? 0;
		const before = text.slice(Math.max(0, idx - 2), idx);
		const after = text.slice(idx + m[0].length, idx + m[0].length + 2);
		if (/\d/.test(before) || /\d/.test(after)) continue;
		const d = formatFrenchPhone(m[0]);
		if (d) out.add(d);
	}
	return [...out].slice(0, 6);
}

export function extractEmails(html: string, nameHint: string, siteHostname = ''): string[] {
	const raw = new Set<string>();
	const stripped = html.replace(/<style[\s\S]*?<\/style>/gi, ' ');
	const decoded = stripped
		.replace(/&#64;|&#x40;|&commat;|\[at\]|\(at\)| at /gi, '@')
		.replace(/&#46;|&#x2e;|\[dot\]|\(dot\)/gi, '.');
	for (const m of decoded.matchAll(/"email"\s*:\s*"([^"@]+@[^"]+)"/gi)) raw.add(m[1].trim().toLowerCase());
	for (const m of decoded.matchAll(/mailto:([^"'?\s>]+)/gi)) {
		try {
			raw.add(decodeURIComponent(m[1]).trim().toLowerCase());
		} catch {
			raw.add(m[1].trim().toLowerCase());
		}
	}
	for (const m of decoded.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) raw.add(m[0].toLowerCase());
	return [...raw].filter((e) => isGenericEmail(e, nameHint, siteHostname)).slice(0, 5);
}

export function contactLinks(html: string, base: string, cityHint = ''): string[] {
	const contactOut: string[] = [];
	const legalOut: string[] = [];
	const branchOut: string[] = [];
	const cityTok = norm(cityHint).split(' ').filter((x) => x.length >= 4)[0] ?? '';
	let baseHost = '';
	try {
		baseHost = new URL(base).hostname;
	} catch {
		return [];
	}
	const push = (arr: string[], href: string) => {
		try {
			const u = new URL(href, base);
			if (u.hostname === baseHost && !u.pathname.match(/\.(pdf|jpg|png|zip)$/i) && !arr.includes(u.href)) arr.push(u.href);
		} catch {
			/* ignore malformed links */
		}
	};
	for (const m of html.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,140}?)<\/a>/gi)) {
		const href = m[1];
		const label = norm(m[2].replace(/<[^>]+>/g, ' '));
		const nhref = norm(href);
		if (cityTok && (label.includes(cityTok) || nhref.includes(cityTok)) && /agence|syndic|contact|cabinet|bureau/.test(label + ' ' + nhref)) {
			push(branchOut, href);
		} else if (/contact|nous joindre|nous ecrire|coordonnees/.test(label) || /contact|nous-joindre|coordonnees/i.test(href)) {
			push(contactOut, href);
		} else if (/mentions?\s*legales?/.test(label) || /mentions?[-_]?legales?/i.test(href)) {
			push(legalOut, href);
		} else if (/agences?/.test(label) || /\/agences?\/?$/i.test(href)) {
			push(contactOut, href);
		}
	}
	const merged: string[] = [];
	for (const u of [...branchOut.slice(0, 1), ...contactOut.slice(0, 2), ...legalOut.slice(0, 1)]) {
		if (!merged.includes(u)) merged.push(u);
	}
	return merged.slice(0, 3);
}

const hasForm = (html: string) => /<form[\s\S]{0,4000}?(type=["']?email|name=["']?[^"'>]*mail|textarea)/i.test(html);

export interface Branch {
	siret: string;
	name: string;
	brand: string | null;
	address: string | null;
	postcode: string | null;
	city: string | null;
	lat: number | null;
	lng: number | null;
}

export function branchMatch(text: string, b: Branch): Found['branchMatch'] {
	const rawDigits = text.replace(/\s+/g, '');
	const siren = b.siret.length >= 9 ? b.siret.slice(0, 9) : '';
	const hasSiret = b.siret.length === 14 && rawDigits.includes(b.siret);
	const hasSiren = siren.length === 9 && rawDigits.includes(siren);

	const t = norm(text);
	const street = norm(b.address ?? '').split(' ').filter((x) => x.length > 3 && !/^\d+$/.test(x));
	const pc = b.postcode ?? '';
	const city = norm(b.city ?? '');
	const hasPc = Boolean(pc && t.includes(pc));
	const hasCity = Boolean(city.length >= 4 && t.includes(city));
	const streetHit = street.length > 0 && street.filter((x) => t.includes(x)).length >= Math.min(2, street.length);

	if (hasSiret) return 'matched';
	if (hasPc && streetHit) return 'matched';
	const otherPcs = [...new Set([...t.matchAll(/\b(\d{5})\b/g)].map((m) => m[1]).filter((x) => /^(0[1-9]|[1-8]\d|9[0-5])\d{3}$/.test(x) && x !== pc))];
	if (hasPc && otherPcs.length <= 1) return 'matched';
	if (hasSiren && (hasPc || hasCity)) return 'matched';
	if (hasSiren) return 'head_office';
	if (hasCity && streetHit) return 'matched';
	if (!hasPc && otherPcs.length >= 2) return 'ambiguous';
	if (!hasPc && otherPcs.length === 1) return 'head_office';
	return 'unknown';
}

/** Generate clean, plausible French official domain candidates from a SIRENE establishment's name & brand. */
export function candidateDomains(b: Branch): string[] {
	const raw = norm(`${b.brand ?? ''} ${b.name}`);
	const out: string[] = [];
	const add = (host: string) => {
		const h = host.toLowerCase().replace(/[^a-z0-9.-]/g, '').replace(/^-+|-+$/g, '').replace(/--+/g, '-');
		if (h.length >= 5 && !out.includes(h)) out.push(h);
	};

	// 1. Known French syndic / real estate networks
	for (const [rx, hosts] of KNOWN_NETWORKS) {
		if (rx.test(raw)) {
			for (const h of hosts) add(h);
		}
	}

	// 2. Build clean slug variants from brand or name (stripping legal forms)
	const isSci = /\bsci\b/.test(raw);
	const sources = [b.brand, b.name].filter((x): x is string => Boolean(x?.trim()));
	for (const src of sources) {
		const words = norm(src).split(' ').filter((w) => w.length > 0 && !LEGAL_FORMS.has(w));
		if (!words.length) continue;
		// SCIs are almost always family holding companies, not commercial websites: avoid guessing single-word domains like legrand.fr
		if (isSci && words.length < 2) continue;
		const fullHyphen = words.join('-');
		const fullJoin = words.join('');
		if (words.length <= 4 && fullHyphen.length >= 4 && fullHyphen.length <= 36) {
			add(`www.${fullHyphen}.fr`);
			add(`www.${fullHyphen}.com`);
			if (fullJoin !== fullHyphen && fullJoin.length <= 28) {
				add(`www.${fullJoin}.fr`);
				add(`www.${fullJoin}.com`);
			}
		}
		if (isSci) continue;
		// Distinct core tokens without generic suffixes (e.g., "CABINET THIERRY" -> "thierry-immobilier.fr", "cabinet-thierry.fr")
		const core = words.filter((w) => !STOP.has(w) && w.length >= 3);
		if (core.length >= 1 && core.length <= 2) {
			const coreH = core.join('-');
			const coreJ = core.join('');
			if (coreH.length >= 4) {
				add(`www.${coreH}.fr`);
				add(`www.${coreH}.com`);
				if (coreJ !== coreH) add(`www.${coreJ}.fr`);
			}
			// Real-estate / syndic domain patterns when name mentions syndic/cabinet/immo/gestion
			if (/syndic|immo|cabinet|gestion|habitat|fonci/.test(raw) && coreH.length >= 3) {
				add(`www.${coreH}-immobilier.fr`);
				add(`www.cabinet-${coreH}.fr`);
				add(`www.${coreH}-syndic.fr`);
			}
		}
	}
	return out.slice(0, 12);
}

async function resolveLiveDomains(candidates: string[]): Promise<string[]> {
	if (process.env.PROVIDERS_OFFLINE === '1' || !candidates.length) return [];
	const resolved: string[] = [];
	await Promise.all(
		candidates.map(async (host) => {
			const apex = host.replace(/^www\./, '');
			try {
				await Promise.race([
					dns.resolve4(host).catch(() => dns.resolve4(apex)),
					new Promise((_, rej) => setTimeout(() => rej(new Error('dns timeout')), 1500))
				]);
				resolved.push(host);
			} catch {
				/* no DNS record */
			}
		})
	);
	// preserve original candidate priority order
	return candidates.filter((c) => resolved.includes(c));
}

function pageBelongsToBranch(html: string, b: Branch, hostname: string): boolean {
	const rawDigits = html.replace(/\s+/g, '');
	const siren = b.siret.length >= 9 ? b.siret.slice(0, 9) : '';
	if (siren.length === 9 && rawDigits.includes(siren)) return true;

	const visible = norm(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '));
	if (!visible || visible.length < 80) return false;
	// reject parked domains
	if (/domain.*for sale|domaine.*vendre|buy this domain|sedoparking|afternic/.test(visible)) return false;

	const toks = nameTokens(`${b.brand ?? ''} ${b.name}`);
	const pc = b.postcode ?? '';
	const dep = pc.slice(0, 2);
	const city = norm(b.city ?? '');
	const hasGeo = (pc && visible.includes(pc)) || (city.length >= 4 && visible.includes(city)) || (dep.length === 2 && new RegExp(`\\b${dep}\\d{3}\\b`).test(visible));
	const tokHits = toks.filter((t) => visible.includes(t)).length;
	const hostNorm = norm(hostname.replace(/^www\./, '').split('.').slice(0, -1).join(' '));
	const hostMatches = toks.some((t) => hostNorm.includes(t) || t.includes(hostNorm.replace(/ /g, '')));
	const isKnownNetwork = KNOWN_NETWORKS.some(([rx, hs]) => rx.test(norm(`${b.brand ?? ''} ${b.name}`)) && hs.some((h) => registrableDomain(h) === registrableDomain(hostname)));

	if (hasGeo && (tokHits >= 1 || hostMatches)) return true;
	// Only known national networks (e.g. foncia.com, citya.com) are accepted without local postcode on the homepage
	if (isKnownNetwork && (tokHits >= 1 || hostMatches)) return true;
	return false;
}

async function discoverOfficialWebsite(b: Branch): Promise<{ url: string; firstPage: { url: string; html: string } } | null> {
	const live = await resolveLiveDomains(candidateDomains(b));
	for (const host of live.slice(0, 4)) {
		for (const candidateUrl of [`https://${host}/`, `https://${host.replace(/^www\./, '')}/`]) {
			try {
				const r = await fetchText(candidateUrl, 4500, 350_000);
				if (r.status >= 200 && r.status < 400 && r.text.length > 200) {
					const finalHost = new URL(r.finalUrl).hostname;
					if (pageBelongsToBranch(r.text, b, finalHost)) {
						return { url: r.finalUrl, firstPage: { url: r.finalUrl, html: r.text } };
					}
					break; // host responded cleanly but isn't this company
				}
			} catch {
				/* try apex or next candidate */
			}
		}
	}
	return null;
}

async function overpassWebsite(b: Branch): Promise<{ website: string | null; phone: string | null; email: string | null; url: string | null; error?: string }> {
	if (process.env.PROVIDERS_OFFLINE === '1') return { website: null, phone: null, email: null, url: null, error: 'mode hors ligne' };
	if (b.lat === null || b.lng === null) return { website: null, phone: null, email: null, url: null };
	const toks = nameTokens(`${b.brand ?? ''} ${b.name}`);
	if (!toks.length) return { website: null, phone: null, email: null, url: null };
	const q = `[out:json][timeout:4];nwr(around:200,${b.lat},${b.lng})["name"];out tags 40;`;
	let lastErr = '';
	for (const ep of OVERPASS) {
		try {
			const ctrl = new AbortController();
			const t = setTimeout(() => ctrl.abort(), 4500);
			const r = await fetch(ep, { method: 'POST', signal: ctrl.signal, headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) });
			clearTimeout(t);
			if (!r.ok) {
				lastErr = `HTTP ${r.status}`;
				continue;
			}
			const txt = await r.text();
			if (!txt.trim().startsWith('{')) {
				lastErr = 'réponse non JSON';
				continue;
			}
			const j = JSON.parse(txt) as { elements: { type: string; id: number; tags?: Record<string, string> }[] };
			const best = j.elements
				.map((e) => ({ e, score: nameTokens(e.tags?.name ?? '').filter((x) => toks.includes(x)).length }))
				.filter((x) => x.score > 0)
				.sort((a, c) => c.score - a.score)[0];
			if (!best) return { website: null, phone: null, email: null, url: null };
			const tg = best.e.tags ?? {};
			return {
				website: tg.website ?? tg['contact:website'] ?? tg.url ?? null,
				phone: tg.phone ?? tg['contact:phone'] ?? null,
				email: tg.email ?? tg['contact:email'] ?? null,
				url: `https://www.openstreetmap.org/${best.e.type}/${best.e.id}`
			};
		} catch (e) {
			lastErr = (e as Error).name === 'AbortError' ? 'délai dépassé' : (e as Error).message;
		}
	}
	return { website: null, phone: null, email: null, url: null, error: lastErr || 'indisponible' };
}

export interface Discovery {
	siret: string;
	status: 'found' | 'nothing' | 'no_website' | 'blocked' | 'unreachable';
	website: string | null;
	found: Found[];
	detail: string;
}

/** Discover the published contact points of one buyer establishment. */
export async function discover(siret: string, opts: { website?: string | null; skipOverpass?: boolean } = {}): Promise<Discovery> {
	const b = one<Branch>(`SELECT siret, name, brand, address, postcode, city, lat, lng FROM pub_etab WHERE siret = ?`, siret);
	if (!b) throw new ValidationError('Établissement introuvable dans l’index public.');
	const found: Found[] = [];
	let website = opts.website?.trim() || null;
	let prefetched: { url: string; html: string } | null = null;
	let detail = '';
	let osmUrl: string | null = null;
	let discoveredSource: 'website' | 'osm' | 'manual' = website ? 'manual' : 'website';

	// 1. Fast verified official domain discovery
	if (!website) {
		const hit = await discoverOfficialWebsite(b);
		if (hit) {
			website = hit.url;
			prefetched = hit.firstPage;
			discoveredSource = 'website';
		}
	}

	// 2. Fast best-effort OpenStreetMap fallback if still no website (never blocks > 4.5s)
	if (!website && !opts.skipOverpass) {
		const o = await overpassWebsite(b);
		osmUrl = o.url;
		if (o.error) detail = `OpenStreetMap indisponible (${o.error}). `;
		if (o.website) {
			website = o.website;
			discoveredSource = 'osm';
		}
		if (o.phone && o.url) {
			const d = formatFrenchPhone(o.phone);
			if (d) found.push({ channel: 'phone', value: d, sourceUrl: o.url, source: 'osm', branchMatch: 'matched' });
		}
		if (o.email && o.url && isGenericEmail(o.email, `${b.brand ?? ''} ${b.name}`)) {
			found.push({ channel: 'email', value: o.email.toLowerCase(), sourceUrl: o.url, source: 'osm', branchMatch: 'matched' });
		}
	}

	if (!website) {
		const status = found.length ? 'found' : 'no_website';
		return save(b.siret, {
			siret,
			status,
			website: null,
			found,
			detail: detail + (osmUrl ? 'Fiche OpenStreetMap sans site web.' : 'Aucun site officiel trouvé automatiquement : saisissez le site web ou les coordonnées si vous les connaissez.')
		});
	}

	if (!/^https?:\/\//i.test(website)) website = `https://${website}`;
	let origin: URL;
	try {
		origin = new URL(website);
	} catch {
		return save(b.siret, { siret, status: 'unreachable', website, found, detail: 'Adresse de site invalide.' });
	}

	const domainToks = norm(origin.hostname.replace(/^www\./, '').split('.').slice(0, -1).join(' '));
	const nameMatch = nameTokens(`${b.brand ?? ''} ${b.name}`).some((t) => domainToks.includes(t) || t.includes(domainToks.replace(/ /g, ''))) || KNOWN_NETWORKS.some(([rx, hs]) => rx.test(norm(`${b.brand ?? ''} ${b.name}`)) && hs.some((h) => registrableDomain(h) === registrableDomain(origin.hostname)));

	try {
		let robots = '';
		try {
			const r = await fetchText(`${origin.origin}/robots.txt`, 3500, 60_000);
			if (r.status === 200) robots = r.text;
		} catch {
			/* no robots.txt: allowed */
		}
		const pages: { url: string; html: string }[] = [];
		const tryPage = async (u: string) => {
			if (pages.length >= 4) return;
			const path = new URL(u).pathname || '/';
			if (robots && !robotsAllows(robots, path)) {
				detail += `${path} exclu par robots.txt. `;
				return;
			}
			const r = await fetchText(u);
			if (r.status >= 400) {
				detail += `${path} : HTTP ${r.status}. `;
				return;
			}
			pages.push({ url: r.finalUrl, html: r.text });
		};

		if (prefetched && (!robots || robotsAllows(robots, new URL(prefetched.url).pathname || '/'))) {
			pages.push(prefetched);
		} else {
			await tryPage(origin.href);
		}
		if (!pages.length) return save(b.siret, { siret, status: robots && !robotsAllows(robots, '/') ? 'blocked' : 'unreachable', website, found, detail });

		const links = contactLinks(pages[0].html, pages[0].url, b.city ?? '');
		for (const l of links) await tryPage(l);

		const hint = `${b.brand ?? ''} ${b.name}`;
		const siteHost = new URL(pages[0].url).hostname;
		// Check SIREN/name match across all fetched pages (mentions-legales often proves identity!)
		const allText = pages.map((p) => p.html).join('\n');
		const sirenVerified = b.siret.length >= 9 && allText.replace(/\s+/g, '').includes(b.siret.slice(0, 9));
		const verifiedSite = nameMatch || sirenVerified;

		for (const p of pages) {
			const plain = p.html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
			let match = verifiedSite ? branchMatch(plain, b) : 'wrong';
			if (match === 'unknown' && sirenVerified) match = 'head_office';
			for (const e of extractEmails(p.html, hint, siteHost)) found.push({ channel: 'email', value: e, sourceUrl: p.url, source: 'website', branchMatch: match });
			for (const ph of extractPhones(p.html)) found.push({ channel: 'phone', value: ph, sourceUrl: p.url, source: 'website', branchMatch: match });
			if (p.url !== pages[0].url && hasForm(p.html)) found.push({ channel: 'form', value: p.url, sourceUrl: p.url, source: 'website', branchMatch: match });
		}
		found.push({
			channel: 'website',
			value: origin.origin,
			sourceUrl: osmUrl ?? origin.origin,
			source: discoveredSource,
			branchMatch: sirenVerified ? 'matched' : verifiedSite ? 'unknown' : 'wrong'
		});
		return save(b.siret, {
			siret,
			status: found.some((f) => f.channel !== 'website') ? 'found' : 'nothing',
			website: origin.origin,
			found,
			detail: detail + (verifiedSite ? '' : 'Le nom du site ne correspond pas clairement au nom de l’entreprise : à vérifier.')
		});
	} catch (e) {
		return save(b.siret, { siret, status: 'unreachable', website, found, detail: detail + (e as Error).message });
	}
}

function save(siret: string, d: Discovery): Discovery {
	const rank: Record<string, number> = { matched: 0, head_office: 1, unknown: 2, ambiguous: 3, wrong: 4 };
	const best = new Map<string, Found>();
	for (const f of d.found) {
		const k = `${f.channel}|${f.value}`;
		const cur = best.get(k);
		if (!cur || rank[f.branchMatch] < rank[cur.branchMatch]) best.set(k, f);
	}
	d.found = [...best.values()];
	for (const f of d.found) {
		run(
			`INSERT INTO buyer_contact (siret, channel, value, source, source_url, branch_match) VALUES (?, ?, ?, ?, ?, ?)
			 ON CONFLICT(siret, channel, value) DO UPDATE SET source_url = excluded.source_url, found_at = datetime('now'), branch_match = excluded.branch_match`,
			siret, f.channel, f.value, f.source, f.sourceUrl, f.branchMatch
		);
	}
	run(
		`INSERT INTO contact_lookup (siret, status, website, detail) VALUES (?, ?, ?, ?) ON CONFLICT(siret) DO UPDATE SET at = datetime('now'), status = excluded.status, website = excluded.website, detail = excluded.detail`,
		siret, d.status, d.website, d.detail.slice(0, 1000)
	);
	return d;
}

export const valueHash = (v: string) => crypto.createHash('sha256').update(v.trim().toLowerCase().replace(/\s+/g, '')).digest('hex');

/** Contacts of a buyer as one business sees them: decisions applied, suppressed values hidden. */
export function buyerContacts(b: number, siret: string) {
	const suppressed = new Set(all<{ value_hash: string }>(`SELECT value_hash FROM contact_suppression WHERE business_id = ? OR business_id IS NULL`, b).map((r) => r.value_hash));
	const rows = all<{ id: number; channel: string; value: string; source: string; source_url: string | null; found_at: string; branch_match: string; decision: string | null }>(
		`SELECT c.id, c.channel, c.value, c.source, c.source_url, c.found_at, c.branch_match, d.decision FROM buyer_contact c
		 LEFT JOIN contact_decision d ON d.contact_id = c.id AND d.business_id = ? WHERE c.siret = ? ORDER BY
		 CASE d.decision WHEN 'approved' THEN 0 WHEN 'rejected' THEN 2 ELSE 1 END,
		 CASE c.channel WHEN 'phone' THEN 0 WHEN 'email' THEN 1 WHEN 'form' THEN 2 ELSE 3 END,
		 CASE c.branch_match WHEN 'matched' THEN 0 WHEN 'head_office' THEN 1 WHEN 'unknown' THEN 2 WHEN 'ambiguous' THEN 3 ELSE 4 END`,
		b, siret
	).filter((r) => !suppressed.has(valueHash(r.value)));
	const lookup = one<{ at: string; status: string; website: string | null; detail: string | null }>(`SELECT at, status, website, detail FROM contact_lookup WHERE siret = ?`, siret) ?? null;
	return { contacts: rows, lookup };
}

/** Save a user-entered contact on a buyer SIRET so it is reused across every building that buyer manages. */
export function saveManualContact(b: number, siret: string, input: { channel: 'email' | 'phone' | 'website' | 'form'; value: string; note?: string | null }) {
	if (!/^\d{14}$/.test(siret)) throw new ValidationError('SIRET invalide.');
	let val = (input.value ?? '').trim();
	if (!val) throw new ValidationError('Saisissez une valeur.');
	if (input.channel === 'phone') {
		const fmt = formatFrenchPhone(val);
		val = fmt ?? val.slice(0, 40);
	} else if (input.channel === 'email') {
		val = val.toLowerCase().slice(0, 200);
		if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val)) throw new ValidationError('Adresse e-mail invalide.');
	} else if (input.channel === 'website' || input.channel === 'form') {
		if (!/^https?:\/\//i.test(val)) val = `https://${val}`;
		try {
			val = new URL(val).href;
		} catch {
			throw new ValidationError('Adresse web invalide.');
		}
	}
	run(
		`INSERT INTO buyer_contact (siret, channel, value, source, source_url, branch_match, note) VALUES (?, ?, ?, 'manual', NULL, 'matched', ?)
		 ON CONFLICT(siret, channel, value) DO UPDATE SET note = COALESCE(excluded.note, buyer_contact.note), found_at = datetime('now')`,
		siret, input.channel, val, input.note?.slice(0, 200) ?? null
	);
	const row = one<{ id: number }>(`SELECT id FROM buyer_contact WHERE siret = ? AND channel = ? AND value = ?`, siret, input.channel, val)!;
	decideContact(b, row.id, 'approved');
	return row.id;
}

export interface ContactSummary {
	phone: string | null;
	email: string | null;
	website: string | null;
	form: string | null;
	count: number;
	verified: boolean;
}

/** Fast batch summary of known contacts for a list of SIRETs (used by map search results). */
export function contactSummaryBySirets(b: number, sirets: string[]): Map<string, ContactSummary> {
	const out = new Map<string, ContactSummary>();
	const uniq = [...new Set(sirets.filter(Boolean))];
	if (!uniq.length) return out;
	const suppressed = new Set(all<{ value_hash: string }>(`SELECT value_hash FROM contact_suppression WHERE business_id = ? OR business_id IS NULL`, b).map((r) => r.value_hash));
	const rank: Record<string, number> = { matched: 0, head_office: 1, unknown: 2, ambiguous: 3, wrong: 4 };
	const bestRank = new Map<string, number>();

	for (let i = 0; i < uniq.length; i += 400) {
		const chunk = uniq.slice(i, i + 400);
		const rows = all<{ siret: string; channel: string; value: string; branch_match: string; decision: string | null }>(
			`SELECT c.siret, c.channel, c.value, c.branch_match, d.decision
			 FROM buyer_contact c
			 LEFT JOIN contact_decision d ON d.contact_id = c.id AND d.business_id = ?
			 WHERE c.siret IN (${chunk.map(() => '?').join(',')}) AND (d.decision IS NULL OR d.decision != 'rejected')`,
			b, ...chunk
		);
		for (const r of rows) {
			if (suppressed.has(valueHash(r.value))) continue;
			if (r.branch_match === 'wrong' && r.decision !== 'approved') continue;
			const cur = out.get(r.siret) ?? { phone: null, email: null, website: null, form: null, count: 0, verified: false };
			const score = (r.decision === 'approved' ? -10 : 0) + (rank[r.branch_match] ?? 3);
			const key = `${r.siret}|${r.channel}`;
			const prevScore = bestRank.get(key);
			if (prevScore === undefined || score < prevScore) {
				bestRank.set(key, score);
				if (r.channel === 'phone') cur.phone = r.value;
				else if (r.channel === 'email') cur.email = r.value;
				else if (r.channel === 'website') cur.website = r.value;
				else if (r.channel === 'form') cur.form = r.value;
			}
			if (r.channel !== 'website') cur.count++;
			if (r.decision === 'approved' || r.branch_match === 'matched') cur.verified = true;
			out.set(r.siret, cur);
		}
	}
	return out;
}

export function decideContact(b: number, contactId: number, decision: 'approved' | 'rejected' | null) {
	if (!one(`SELECT 1 FROM buyer_contact WHERE id = ?`, contactId)) throw new ValidationError('Coordonnée introuvable.');
	if (decision === null) run(`DELETE FROM contact_decision WHERE business_id = ? AND contact_id = ?`, b, contactId);
	else
		run(
			`INSERT INTO contact_decision (business_id, contact_id, decision) VALUES (?, ?, ?) ON CONFLICT(business_id, contact_id) DO UPDATE SET decision = excluded.decision, at = datetime('now')`,
			b, contactId, decision
		);
}

/** A buyer asked not to be contacted at this address/number: never shown again in this workspace. */
export function suppress(b: number, value: string, reason: string | null) {
	run(`INSERT OR IGNORE INTO contact_suppression (business_id, value_hash, reason) VALUES (?, ?, ?)`, b, valueHash(value), reason?.slice(0, 200) ?? null);
}

/** The approved contact of a buyer, reused for every site it manages. */
export function approvedContact(b: number, siret: string) {
	return buyerContacts(b, siret).contacts.filter((c) => c.decision === 'approved');
}
