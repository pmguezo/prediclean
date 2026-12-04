// Optional assisted actions through OpenRouter, server-side only.
// - Only explicitly approved zero-priced model variants; pricing is re-checked against
//   OpenRouter's public model list before every call and the request carries
//   provider.max_price = 0, so a paid fallback is impossible.
// - Minimal, anonymous inputs: no contact names, e-mails, phone numbers or client addresses.
// - Every output is validated and shown for review; nothing is saved automatically.
import crypto from 'node:crypto';
import { getDb, one, run } from './db/index.ts';

export const APPROVED_FREE_MODELS = ['nvidia/nemotron-3.5-super-vl:free', 'nvidia/nemotron-3-ultra-550b-a55b:free'];
const API = 'https://openrouter.ai/api/v1';

function encKey(): Buffer | null {
	const k = process.env.APP_ENCRYPTION_KEY;
	if (!k || !/^[0-9a-f]{64}$/i.test(k)) return null;
	return Buffer.from(k, 'hex');
}

export function saveKey(b: number, key: string | null) {
	if (!key) {
		run(`DELETE FROM app_secret WHERE business_id = ? AND name = 'openrouter'`, b);
		return;
	}
	if (!/^sk-or-[A-Za-z0-9_-]{10,200}$/.test(key.trim())) throw new Error('Clé OpenRouter invalide (elle commence par sk-or-).');
	const k = encKey();
	if (!k) throw new Error('Chiffrement non configuré sur le serveur (APP_ENCRYPTION_KEY).');
	const iv = crypto.randomBytes(12);
	const c = crypto.createCipheriv('aes-256-gcm', k, iv);
	const enc = Buffer.concat([c.update(key.trim(), 'utf8'), c.final()]);
	const value = [iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
	run(
		`INSERT INTO app_secret (business_id, name, value_enc) VALUES (?, 'openrouter', ?) ON CONFLICT(business_id, name) DO UPDATE SET value_enc = excluded.value_enc, updated_at = datetime('now')`,
		b,
		value
	);
}

function loadKey(b: number): string | null {
	const row = one<{ value_enc: string }>(`SELECT value_enc FROM app_secret WHERE business_id = ? AND name = 'openrouter'`, b);
	if (row) {
		const k = encKey();
		if (!k) return null;
		try {
			const [iv, tag, enc] = row.value_enc.split('.').map((x) => Buffer.from(x, 'base64'));
			const d = crypto.createDecipheriv('aes-256-gcm', k, iv);
			d.setAuthTag(tag);
			return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
		} catch {
			return null;
		}
	}
	return process.env.OPENROUTER_API_KEY || null;
}

export function allowDataCollection(b: number): boolean {
	return !!one(`SELECT 1 FROM app_secret WHERE business_id = ? AND name = 'openrouter_dc' AND value_enc = '1'`, b);
}
export function setAllowDataCollection(b: number, allow: boolean) {
	run(`INSERT INTO app_secret (business_id, name, value_enc) VALUES (?, 'openrouter_dc', ?) ON CONFLICT(business_id, name) DO UPDATE SET value_enc = excluded.value_enc, updated_at = datetime('now')`, b, allow ? '1' : '0');
}

export function keyStatus(b: number): { configured: boolean; source: 'workspace' | 'server' | null; updatedAt: string | null } {
	const row = one<{ updated_at: string }>(`SELECT updated_at FROM app_secret WHERE business_id = ? AND name = 'openrouter'`, b);
	if (row) return { configured: true, source: 'workspace', updatedAt: row.updated_at };
	if (process.env.OPENROUTER_API_KEY) return { configured: true, source: 'server', updatedAt: null };
	return { configured: false, source: null, updatedAt: null };
}

let priceCache: { at: number; free: Set<string>; structured: Set<string> } | null = null;
export async function freeApprovedModels(): Promise<string[]> {
	if (!priceCache || Date.now() - priceCache.at > 3600_000) {
		const res = await fetch(`${API}/models`, { signal: AbortSignal.timeout(8000) });
		if (!res.ok) throw new Error(`liste des modèles indisponible (HTTP ${res.status})`);
		const json = (await res.json()) as { data: { id: string; pricing: Record<string, string>; supported_parameters?: string[] }[] };
		const free = new Set(
			json.data.filter((m) => Object.values(m.pricing ?? {}).every((v) => v === '0' || v === '0.0' || Number(v) === 0)).map((m) => m.id)
		);
		// Some free variants (e.g. nemotron-3-ultra:free) do not accept strict json_schema output.
		const structured = new Set(json.data.filter((m) => m.supported_parameters?.includes('structured_outputs')).map((m) => m.id));
		priceCache = { at: Date.now(), free, structured };
	}
	return APPROVED_FREE_MODELS.filter((m) => priceCache!.free.has(m));
}

export class AiUnavailable extends Error {}

/** Parse a model reply as one JSON object, tolerating code fences or a short preamble. */
export function parseJsonReply(content: string): unknown {
	const t = content.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
	try {
		return JSON.parse(t);
	} catch {
		const a = t.indexOf('{');
		const z = t.lastIndexOf('}');
		if (a >= 0 && z > a) return JSON.parse(t.slice(a, z + 1));
		throw new Error('réponse non JSON');
	}
}

/** Remove e-mails, phone numbers and SIRET-like numbers from free text. */
export function redact(text: string): string {
	return text
		.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[e-mail retiré]')
		.replace(/(?:\+33\s?|0)[1-9](?:[\s.-]?\d{2}){4}/g, '[téléphone retiré]')
		.replace(/\b\d{9}(\d{5})?\b/g, '[numéro retiré]')
		.slice(0, 4000);
}

async function complete(b: number, action: string, system: string, user: string, schema: Record<string, unknown>): Promise<{ data: unknown; model: string }> {
	if (process.env.PROVIDERS_OFFLINE === '1') throw new AiUnavailable('Assistance indisponible (mode hors ligne).');
	const key = loadKey(b);
	if (!key) throw new AiUnavailable('Aucune clé OpenRouter : l’assistance IA est désactivée. Tout reste faisable à la main.');
	let models: string[];
	try {
		models = await freeApprovedModels();
	} catch (e) {
		throw new AiUnavailable(`Impossible de vérifier que le modèle est gratuit (${(e as Error).message}) : appel annulé.`);
	}
	if (models.length === 0) throw new AiUnavailable('Aucun modèle gratuit approuvé n’est disponible aujourd’hui : appel annulé (jamais de modèle payant).');
	let lastErr = '';
	for (const model of models) {
		const strict = priceCache?.structured.has(model) ?? false;
		const base = {
			model,
			provider: { allow_fallbacks: false, max_price: { prompt: 0, completion: 0, request: 0, image: 0 }, data_collection: allowDataCollection(b) ? 'allow' : 'deny' },
			temperature: 0.2,
			max_tokens: 1200
		};
		const msgUser = { role: 'user', content: user };
		try {
			const res = await fetch(`${API}/chat/completions`, {
				method: 'POST',
				signal: AbortSignal.timeout(45000),
				headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-title': 'Prediclean pilot' },
				body: JSON.stringify(
					strict
						? { ...base, messages: [{ role: 'system', content: system }, msgUser], response_format: { type: 'json_schema', json_schema: { name: action, strict: true, schema } } }
						: {
								...base,
								messages: [
									{ role: 'system', content: `${system}\nRéponds uniquement par un objet JSON conforme à ce schéma, sans texte autour :\n${JSON.stringify(schema)}` },
									msgUser
								],
								response_format: { type: 'json_object' }
							}
				)
			});
			if (res.status === 429) {
				lastErr = 'quota gratuit épuisé pour le moment';
				continue;
			}
			if (res.status === 402) throw new AiUnavailable('OpenRouter demande un paiement : appel refusé.');
			if (!res.ok) {
				const t = (await res.text()).slice(0, 300);
				lastErr = /data policy|data_collection/i.test(t)
					? 'le modèle gratuit exige d’autoriser l’usage des données envoyées (option dans les réglages)'
					: `HTTP ${res.status}`;
				continue;
			}
			const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
			const content = json.choices?.[0]?.message?.content ?? '';
			const data = parseJsonReply(content);
			run(`INSERT INTO ai_log (business_id, action, model, ok) VALUES (?, ?, ?, 1)`, b, action, model);
			return { data, model };
		} catch (e) {
			if (e instanceof AiUnavailable) throw e;
			lastErr = (e as Error).message;
		}
	}
	run(`INSERT INTO ai_log (business_id, action, model, ok, error) VALUES (?, ?, ?, 0, ?)`, b, action, models.join(','), lastErr.slice(0, 200));
	throw new AiUnavailable(`Assistance indisponible (${lastErr}). Continuez à la main.`);
}

const int = (v: unknown, lo: number, hi: number) => {
	const n = Math.round(Number(v));
	return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};
const hhmm = (v: unknown) => {
	const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? ''));
	if (!m) return null;
	const x = Number(m[1]) * 60 + Number(m[2]);
	return x >= 0 && x <= 1440 ? x : null;
};

/** 1. Schedule fields from a French job brief. */
export async function extractSchedule(b: number, brief: string) {
	const schema = {
		type: 'object',
		additionalProperties: false,
		required: ['duree_minutes', 'jours', 'frequence_semaines', 'acces_debut', 'acces_fin', 'heure_imposee', 'remarques'],
		properties: {
			duree_minutes: { type: ['integer', 'null'] },
			jours: { type: 'array', items: { type: 'string', enum: ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'] } },
			frequence_semaines: { type: ['integer', 'null'] },
			acces_debut: { type: ['string', 'null'], description: 'HH:MM' },
			acces_fin: { type: ['string', 'null'], description: 'HH:MM' },
			heure_imposee: { type: ['string', 'null'], description: 'HH:MM si le client impose une heure' },
			remarques: { type: 'string' }
		}
	};
	const { data, model } = await complete(
		b,
		'extract_schedule',
		'Tu aides une personne qui fait du ménage professionnel. Extrais du descriptif uniquement ce qui est écrit : durée par passage, jours, fréquence, créneau d’accès, heure imposée. Si une information manque, mets null (ne devine pas). Réponds en JSON.',
		redact(brief),
		schema
	);
	const d = data as Record<string, unknown>;
	const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
	return {
		model,
		durationMin: int(d.duree_minutes, 5, 720),
		weekdays: (Array.isArray(d.jours) ? d.jours : []).map((x) => days.indexOf(String(x)) + 1).filter((x) => x > 0),
		intervalWeeks: int(d.frequence_semaines, 1, 8),
		windowStart: hhmm(d.acces_debut),
		windowEnd: hhmm(d.acces_fin),
		fixedStart: hhmm(d.heure_imposee),
		notes: String(d.remarques ?? '').slice(0, 500)
	};
}

/** 2. Supply quantities priced only from the tester's own catalogue. */
export async function suggestSupplies(b: number, input: { siteType: string; lots: number | null; durationMin: number; visitsPerMonth: number; notes: string }) {
	const catalog = getDb().prepare(`SELECT id, name, unit, unit_price_cents FROM catalog_item WHERE business_id = ? ORDER BY name`).all(b) as {
		id: number;
		name: string;
		unit: string;
		unit_price_cents: number | null;
	}[];
	const schema = {
		type: 'object',
		additionalProperties: false,
		required: ['lignes'],
		properties: {
			lignes: {
				type: 'array',
				items: {
					type: 'object',
					additionalProperties: false,
					required: ['produit_id', 'libelle', 'quantite_par_mois', 'hypothese'],
					properties: {
						produit_id: { type: ['integer', 'null'], description: 'id du catalogue, ou null si le produit n’y est pas' },
						libelle: { type: 'string' },
						quantite_par_mois: { type: 'number' },
						hypothese: { type: 'string' }
					}
				}
			}
		}
	};
	const user = JSON.stringify({
		chantier: { type: input.siteType, lots: input.lots, duree_par_passage_min: input.durationMin, passages_par_mois: input.visitsPerMonth, remarques: redact(input.notes ?? '') },
		catalogue: catalog.map((c) => ({ id: c.id, produit: c.name, unite: c.unit }))
	});
	const { data, model } = await complete(
		b,
		'suggest_supplies',
		'Tu estimes les consommables d’un chantier de ménage. Propose des quantités mensuelles prudentes en utilisant les produits du catalogue fourni (par leur id). Ne donne jamais de prix. Si un produit utile manque au catalogue, mets produit_id à null. Explique chaque hypothèse en une phrase. Réponds en JSON.',
		user,
		schema
	);
	const lines = ((data as { lignes?: unknown[] }).lignes ?? []).slice(0, 15).map((l) => {
		const x = l as Record<string, unknown>;
		const item = catalog.find((c) => c.id === Number(x.produit_id));
		const qty = Number(x.quantite_par_mois);
		const q = Number.isFinite(qty) && qty >= 0 && qty < 1000 ? Math.round(qty * 100) / 100 : null;
		return {
			catalogItemId: item?.id ?? null,
			name: item?.name ?? String(x.libelle ?? '').slice(0, 120),
			unit: item?.unit ?? null,
			qtyPerMonth: q,
			// price only from the catalogue; unknown stays blank (null)
			unitPriceCents: item?.unit_price_cents ?? null,
			assumption: String(x.hypothese ?? '').slice(0, 300)
		};
	});
	return { model, lines };
}

/** 3. Short prospect e-mail draft from the tester's template, with placeholders kept. */
export async function draftEmail(b: number, input: { template: { subject: string; body: string }; context: { type: string; lots: number | null; day: string | null; slot: string | null; price: string | null } }) {
	const schema = {
		type: 'object',
		additionalProperties: false,
		required: ['objet', 'message'],
		properties: { objet: { type: 'string' }, message: { type: 'string' } }
	};
	const { data, model } = await complete(
		b,
		'draft_email',
		'Tu reformules un court courriel de prospection B2B en français, poli et concret (120 mots maximum), à partir du modèle de la personne. Garde EXACTEMENT les champs entre doubles accolades (ex. {{destinataire}}, {{immeuble}}, {{mon_nom}}) sans les remplir ni en inventer d’autres. Garde la phrase permettant de refuser les prochains messages. Réponds en JSON.',
		JSON.stringify({ modele: { objet: redact(input.template.subject), message: redact(input.template.body) }, contexte: input.context }),
		schema
	);
	const d = data as Record<string, unknown>;
	const subject = String(d.objet ?? '').slice(0, 200);
	const body = String(d.message ?? '').slice(0, 3000);
	if (!subject || !body) throw new AiUnavailable('Réponse vide : gardez votre modèle.');
	const allowed = new Set(['destinataire', 'immeuble', 'adresse_site', 'ville', 'jour', 'creneau', 'prix', 'mon_nom', 'mon_entreprise', 'mon_telephone']);
	const unknown = [...(subject + body).matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]).filter((k) => !allowed.has(k));
	return { model, subject, body, unknownPlaceholders: [...new Set(unknown)], optOutKept: /(ne plus|stop|plus recevoir|plus être contacté)/i.test(body) };
}
