// « Rechercher les coordonnées »: find a buyer's published business contact points.
//
// 1. Identity: the SIRENE establishment (name, brand, address of the branch).
// 2. Website: one the owner typed, else OpenStreetMap (ODbL) objects named like the buyer
//    around the branch's coordinates (Overpass, one query at a time, with backoff).
// 3. The branch's website: robots.txt honoured, at most 3 pages (home, contact pages), small
//    timeouts. Only published *generic* mailboxes (contact@, accueil@…), business phone numbers and
//    contact-form URLs are kept; personal-looking addresses are never stored.
// 4. Each value keeps its source URL, date, channel and how well it matches the branch.
// Nothing is invented, bought or sent: the owner verifies and decides.
import crypto from 'node:crypto';
import { all, one, run } from './db/index.ts';
import { ValidationError } from './errors.ts';

const UA = 'prediclean-contact-check/1.0 (recherche ponctuelle déclenchée par un utilisateur ; respect de robots.txt)';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

const GENERIC_LOCAL = [
	'contact', 'contacts', 'accueil', 'info', 'infos', 'information', 'informations', 'agence', 'syndic', 'syndics', 'gestion', 'gerance', 'administration',
	'secretariat', 'bonjour', 'hello', 'commercial', 'copropriete', 'coproprietes', 'copro', 'standard', 'service', 'services', 'clients', 'client',
	'nantes', 'office', 'cabinet', 'immobilier', 'location', 'transaction', 'reception', 'mail', 'courrier', 'devis', 'rh', 'compta', 'comptabilite'
];

export interface Found {
	channel: 'email' | 'phone' | 'form' | 'website';
	value: string;
	sourceUrl: string;
	source: 'website' | 'osm' | 'manual';
	branchMatch: 'matched' | 'head_office' | 'ambiguous' | 'unknown' | 'wrong';
}

let lastNet = 0;
async function polite(ms = 1200) {
	const wait = Math.max(0, lastNet + ms - Date.now());
	if (wait) await new Promise((r) => setTimeout(r, wait));
	lastNet = Date.now();
}

async function fetchText(url: string, timeoutMs = 7000, maxBytes = 700_000): Promise<{ status: number; text: string; finalUrl: string }> {
	if (process.env.PROVIDERS_OFFLINE === '1') throw new Error('fournisseurs désactivés');
	await polite(800);
	const ctrl = new AbortController();
	const t = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,text/plain;q=0.8' } });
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
		.replace(/[̀-ͯ]/g, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();
const STOP = new Set(['sarl', 'sas', 'sa', 'eurl', 'sasu', 'et', 'de', 'des', 'du', 'la', 'le', 'les', 'immobilier', 'immobiliere', 'gestion', 'cabinet', 'agence', 'syndic', 'groupe', 'nantes', 'france', 'sci', 'societe']);
export const nameTokens = (s: string) => norm(s).split(' ').filter((t) => t.length >= 3 && !STOP.has(t));

export function isGenericEmail(email: string, nameHint = ''): boolean {
	const [local, domain] = email.toLowerCase().split('@');
	if (!local || !domain) return false;
	if (/\.(png|jpg|gif|svg|webp)$/.test(domain)) return false;
	if (/example|exemple|sentry|wixpress|domain\.com|email\.com/.test(domain)) return false;
	const l = local.replace(/[-_.]?\d+$/, '');
	if (GENERIC_LOCAL.includes(l)) return true;
	if (GENERIC_LOCAL.some((g) => l === `${g}s` || l.startsWith(`${g}.`) || l.startsWith(`${g}-`) || l.endsWith(`.${g}`) || l.endsWith(`-${g}`))) return true;
	// the agency's own name as mailbox (e.g. cisn@…) is generic; a "firstname.lastname" never is
	if (/[._]/.test(l)) return false;
	const toks = nameTokens(nameHint);
	return toks.some((t) => l === t || l.includes(t));
}

export function extractPhones(html: string): string[] {
	const out = new Set<string>();
	const fmt = (d: string) => d.replace(/^(\+33|0033)/, '0').replace(/\D/g, '').replace(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1 $2 $3 $4 $5');
	for (const m of html.matchAll(/tel:([+\d][\d .\-()]{8,20})/gi)) {
		const d = fmt(m[1]);
		if (/^0[1-59]( \d{2}){4}$/.test(d)) out.add(d);
	}
	const text = html.replace(/<[^>]+>/g, ' ');
	for (const m of text.matchAll(/(?:\+33\s?|0033\s?|\b0)[1-59](?:[ .\-]?\d{2}){4}\b/g)) {
		const d = fmt(m[0]);
		if (/^0[1-59]( \d{2}){4}$/.test(d)) out.add(d);
	}
	return [...out].slice(0, 5);
}

export function extractEmails(html: string, nameHint: string): string[] {
	const raw = new Set<string>();
	const decoded = html.replace(/&#64;|&commat;|\[at\]|\(at\)| at /gi, '@').replace(/&#46;|\[dot\]|\(dot\)/gi, '.');
	for (const m of decoded.matchAll(/mailto:([^"'?\s>]+)/gi)) raw.add(decodeURIComponent(m[1]).trim().toLowerCase());
	for (const m of decoded.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) raw.add(m[0].toLowerCase());
	return [...raw].filter((e) => isGenericEmail(e, nameHint)).slice(0, 5);
}

export function contactLinks(html: string, base: string): string[] {
	const out: string[] = [];
	for (const m of html.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)) {
		const href = m[1];
		const label = norm(m[2].replace(/<[^>]+>/g, ' '));
		if (/contact|nous joindre|nous ecrire|agences?|coordonnees/.test(label) || /contact|nous-joindre|coordonnees/i.test(href)) {
			try {
				const u = new URL(href, base);
				if (u.hostname === new URL(base).hostname && !out.includes(u.href)) out.push(u.href);
			} catch {
				/* ignore malformed links */
			}
		}
	}
	return out.slice(0, 2);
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
	const t = norm(text);
	const street = norm(b.address ?? '').split(' ').filter((x) => x.length > 3 && !/^\d+$/.test(x));
	const pc = b.postcode ?? '';
	const hasPc = pc && t.includes(pc);
	const streetHit = street.length > 0 && street.filter((x) => t.includes(x)).length >= Math.min(2, street.length);
	if (hasPc && streetHit) return 'matched';
	const otherPcs = [...new Set([...t.matchAll(/\b(\d{5})\b/g)].map((m) => m[1]).filter((x) => /^(0[1-9]|[1-8]\d|9[0-5])\d{3}$/.test(x) && x !== pc))];
	if (hasPc && otherPcs.length <= 1) return 'matched';
	if (!hasPc && otherPcs.length >= 2) return 'ambiguous';
	if (!hasPc && otherPcs.length === 1) return 'head_office';
	return 'unknown';
}

async function overpassWebsite(b: Branch): Promise<{ website: string | null; phone: string | null; email: string | null; url: string | null; error?: string }> {
	if (b.lat === null || b.lng === null) return { website: null, phone: null, email: null, url: null };
	const toks = nameTokens(`${b.brand ?? ''} ${b.name}`);
	if (!toks.length) return { website: null, phone: null, email: null, url: null };
	const q = `[out:json][timeout:20];nwr(around:150,${b.lat},${b.lng})["name"];out tags 60;`;
	let lastErr = '';
	for (const [i, ep] of OVERPASS.entries()) {
		try {
			await polite(1500 * (i + 1));
			const ctrl = new AbortController();
			const t = setTimeout(() => ctrl.abort(), 22000);
			const r = await fetch(ep, { method: 'POST', signal: ctrl.signal, headers: { 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) });
			clearTimeout(t);
			if (!r.ok) {
				lastErr = `HTTP ${r.status}`;
				continue;
			}
			const j = (await r.json()) as { elements: { type: string; id: number; tags?: Record<string, string> }[] };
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
			lastErr = (e as Error).message;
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
export async function discover(siret: string, opts: { website?: string | null } = {}): Promise<Discovery> {
	const b = one<Branch>(`SELECT siret, name, brand, address, postcode, city, lat, lng FROM pub_etab WHERE siret = ?`, siret);
	if (!b) throw new ValidationError('Établissement introuvable dans l’index public.');
	const found: Found[] = [];
	let website = opts.website?.trim() || null;
	let detail = '';
	let osmUrl: string | null = null;
	if (!website) {
		const o = await overpassWebsite(b);
		osmUrl = o.url;
		if (o.error) detail = `OpenStreetMap indisponible (${o.error}). `;
		if (o.website) website = o.website;
		if (o.phone && o.url) {
			const d = o.phone.replace(/^\+33\s?/, '0').replace(/\D/g, '').replace(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1 $2 $3 $4 $5');
			if (/^0[1-59]( \d{2}){4}$/.test(d)) found.push({ channel: 'phone', value: d, sourceUrl: o.url, source: 'osm', branchMatch: 'matched' });
		}
		if (o.email && o.url && isGenericEmail(o.email, `${b.brand ?? ''} ${b.name}`)) found.push({ channel: 'email', value: o.email.toLowerCase(), sourceUrl: o.url, source: 'osm', branchMatch: 'matched' });
	}
	if (!website) {
		const status = found.length ? 'found' : 'no_website';
		return save(b.siret, { siret, status, website: null, found, detail: detail + (osmUrl ? 'Fiche OpenStreetMap sans site web.' : 'Aucun site web trouvé dans OpenStreetMap : indiquez-le si vous le connaissez.') });
	}
	if (!/^https?:\/\//i.test(website)) website = `https://${website}`;
	let origin: URL;
	try {
		origin = new URL(website);
	} catch {
		return save(b.siret, { siret, status: 'unreachable', website, found, detail: 'Adresse de site invalide.' });
	}
	// a site whose name shares nothing with the buyer is probably not theirs
	const domainToks = norm(origin.hostname.replace(/^www\./, '').split('.').slice(0, -1).join(' '));
	const nameMatch = nameTokens(`${b.brand ?? ''} ${b.name}`).some((t) => domainToks.includes(t) || t.includes(domainToks.replace(/ /g, '')));
	try {
		let robots = '';
		try {
			const r = await fetchText(`${origin.origin}/robots.txt`, 5000, 60_000);
			if (r.status === 200) robots = r.text;
		} catch {
			/* no robots.txt: allowed */
		}
		const pages: { url: string; html: string }[] = [];
		const tryPage = async (u: string) => {
			if (pages.length >= 3) return;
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
		await tryPage(origin.href);
		if (!pages.length) return save(b.siret, { siret, status: robots && !robotsAllows(robots, '/') ? 'blocked' : 'unreachable', website, found, detail });
		for (const l of contactLinks(pages[0].html, pages[0].url)) await tryPage(l);
		const hint = `${b.brand ?? ''} ${b.name}`;
		for (const p of pages) {
			const match = nameMatch ? branchMatch(p.html.replace(/<[^>]+>/g, ' '), b) : 'wrong';
			for (const e of extractEmails(p.html, hint)) found.push({ channel: 'email', value: e, sourceUrl: p.url, source: 'website', branchMatch: match });
			for (const ph of extractPhones(p.html)) found.push({ channel: 'phone', value: ph, sourceUrl: p.url, source: 'website', branchMatch: match });
			if (p.url !== pages[0].url && hasForm(p.html)) found.push({ channel: 'form', value: p.url, sourceUrl: p.url, source: 'website', branchMatch: match });
		}
		found.push({ channel: 'website', value: origin.origin, sourceUrl: osmUrl ?? origin.origin, source: osmUrl ? 'osm' : 'manual', branchMatch: nameMatch ? 'unknown' : 'wrong' });
		return save(b.siret, { siret, status: found.some((f) => f.channel !== 'website') ? 'found' : 'nothing', website, found, detail: detail + (nameMatch ? '' : 'Le nom du site ne correspond pas au nom de l’entreprise : à vérifier.') });
	} catch (e) {
		return save(b.siret, { siret, status: 'unreachable', website, found, detail: detail + (e as Error).message });
	}
}

function save(siret: string, d: Discovery): Discovery {
	// deduplicate (same channel and value): keep the best branch match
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
		 LEFT JOIN contact_decision d ON d.contact_id = c.id AND d.business_id = ? WHERE c.siret = ? ORDER BY c.channel, c.branch_match`,
		b, siret
	).filter((r) => !suppressed.has(valueHash(r.value)));
	const lookup = one<{ at: string; status: string; website: string | null; detail: string | null }>(`SELECT at, status, website, detail FROM contact_lookup WHERE siret = ?`, siret) ?? null;
	return { contacts: rows, lookup };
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
