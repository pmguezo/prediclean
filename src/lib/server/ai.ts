// Optional assisted actions through OpenRouter, server-side only.
// - Models come from AI_MODELS (first = preferred, the next ones are fallbacks). Their
//   price is read from OpenRouter's public model list (cached 1 h) and every request
//   carries provider.max_price at that price, so a pricier provider route is refused.
// - Spend is capped per calendar month (AI_MONTHLY_CAP_CENTS, default 200 = 2 €; dollars
//   are counted 1:1 as euros, which over-counts). Set the same limit on the key itself in
//   OpenRouter as the hard stop: this counter only sees this server's calls.
// - Minimal inputs: e-mails, phone numbers and SIRET-like numbers are stripped.
// - Every output is validated and shown for review; nothing is saved automatically.
import crypto from 'node:crypto';
import { getDb, one, run } from './db/index.ts';

export const DEFAULT_MODELS = ['anthropic/claude-haiku-5.5', 'openai/gpt-6-luna'];
const API = 'https://openrouter.ai/api/v1';
const MAX_TOKENS = 1500;

export function configuredModels(): string[] {
	const list = (process.env.AI_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean);
	return list.length ? list : DEFAULT_MODELS;
}
export function monthlyCapCents(): number {
	const n = Number(process.env.AI_MONTHLY_CAP_CENTS);
	return Number.isFinite(n) && n >= 0 && process.env.AI_MONTHLY_CAP_CENTS !== '' && process.env.AI_MONTHLY_CAP_CENTS !== undefined ? Math.round(n) : 200;
}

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

export type ModelInfo = { id: string; promptPerToken: number; completionPerToken: number; requestPrice: number; structured: boolean };
let modelCache: { at: number; models: Map<string, ModelInfo> } | null = null;
/** Configured models that OpenRouter lists today, with their current price. */
export async function availableModels(): Promise<ModelInfo[]> {
	if (!modelCache || Date.now() - modelCache.at > 3600_000) {
		const res = await fetch(`${API}/models`, { signal: AbortSignal.timeout(8000) });
		if (!res.ok) throw new Error(`liste des modèles indisponible (HTTP ${res.status})`);
		const json = (await res.json()) as { data: { id: string; pricing?: Record<string, string>; supported_parameters?: string[] }[] };
		const models = new Map<string, ModelInfo>();
		for (const m of json.data) {
			const p = m.pricing ?? {};
			models.set(m.id, {
				id: m.id,
				promptPerToken: Number(p.prompt ?? 0) || 0,
				completionPerToken: Number(p.completion ?? 0) || 0,
				requestPrice: Number(p.request ?? 0) || 0,
				// Some models (e.g. several :free variants) do not accept strict json_schema output.
				structured: !!m.supported_parameters?.includes('structured_outputs')
			});
		}
		modelCache = { at: Date.now(), models };
	}
	return configuredModels().flatMap((id) => modelCache!.models.get(id) ?? []);
}

/** This server's AI spend for the current calendar month (UTC), in micro-dollars. */
export function monthSpentMicroUsd(): number {
	return one<{ s: number }>(`SELECT COALESCE(SUM(cost_microusd), 0) AS s FROM ai_log WHERE at >= strftime('%Y-%m-01', 'now')`)?.s ?? 0;
}
export function spendStatus() {
	return { spentCents: Math.ceil(monthSpentMicroUsd() / 10_000), capCents: monthlyCapCents() };
}

export class AiUnavailable extends Error {}

/** Remove e-mails, phone numbers and SIRET-like numbers from free text. */
export function redact(text: string, max = 4000): string {
	return text
		.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[e-mail retiré]')
		.replace(/(?:\+33\s?|0)[1-9](?:[\s.-]?\d{2}){4}/g, '[téléphone retiré]')
		.replace(/\b\d{9}(\d{5})?\b/g, '[numéro retiré]')
		.slice(0, max);
}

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

const costMicro = (m: ModelInfo, tin: number, tout: number) => Math.ceil((m.promptPerToken * tin + m.completionPerToken * tout + m.requestPrice) * 1e6);

function log(b: number, action: string, model: string, ok: boolean, error: string | null, tin = 0, tout = 0, cost = 0) {
	run(
		`INSERT INTO ai_log (business_id, action, model, ok, error, tokens_in, tokens_out, cost_microusd) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		b,
		action,
		model,
		ok ? 1 : 0,
		error,
		tin || null,
		tout || null,
		cost
	);
}

async function complete(
	b: number,
	action: string,
	system: string,
	user: string,
	schema: Record<string, unknown>,
	maxTokens = MAX_TOKENS
): Promise<{ data: unknown; model: string }> {
	if (process.env.PROVIDERS_OFFLINE === '1') throw new AiUnavailable('Assistance indisponible (mode hors ligne).');
	const key = loadKey(b);
	if (!key) throw new AiUnavailable('Aucune clé OpenRouter : l’assistance IA est désactivée. Tout reste faisable à la main.');
	let models: ModelInfo[];
	try {
		models = await availableModels();
	} catch (e) {
		throw new AiUnavailable(`Impossible de vérifier le prix du modèle (${(e as Error).message}) : appel annulé.`);
	}
	if (models.length === 0) throw new AiUnavailable('Aucun des modèles configurés n’est proposé par OpenRouter aujourd’hui : appel annulé.');
	const capMicro = monthlyCapCents() * 10_000;
	// rough upper bound for this call: ~3 chars per token for French, plus the schema
	const estIn = Math.ceil((system.length + user.length + JSON.stringify(schema).length) / 3);
	let lastErr = '';
	for (const m of models) {
		const worst = costMicro(m, estIn, maxTokens);
		if (monthSpentMicroUsd() + worst > capMicro) {
			throw new AiUnavailable(`Plafond mensuel de l’assistance IA atteint (${(monthlyCapCents() / 100).toFixed(2).replace('.', ',')} €) : continuez à la main jusqu’au mois prochain.`);
		}
		const base = {
			model: m.id,
			provider: {
				allow_fallbacks: true,
				data_collection: allowDataCollection(b) ? 'allow' : 'deny',
				// never pay more than the listed price ($ per million tokens)
				max_price: { prompt: m.promptPerToken * 1e6, completion: m.completionPerToken * 1e6 }
			},
			temperature: 0.2,
			max_tokens: maxTokens,
			// extraction and rewording need no hidden reasoning; it would only cost output tokens
			reasoning: { enabled: false },
			usage: { include: true }
		};
		const msgUser = { role: 'user', content: user };
		const body = m.structured
			? { ...base, messages: [{ role: 'system', content: system }, msgUser], response_format: { type: 'json_schema', json_schema: { name: action, strict: true, schema } } }
			: {
					...base,
					messages: [{ role: 'system', content: `${system}\nRéponds uniquement par un objet JSON conforme à ce schéma, sans texte autour :\n${JSON.stringify(schema)}` }, msgUser],
					response_format: { type: 'json_object' }
				};
		try {
			const res = await fetch(`${API}/chat/completions`, {
				method: 'POST',
				signal: AbortSignal.timeout(45000),
				headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'x-title': 'Prediclean', 'http-referer': 'https://prediclean.com' },
				body: JSON.stringify(body)
			});
			if (res.status === 402 || res.status === 403) {
				log(b, action, m.id, false, `HTTP ${res.status}`);
				throw new AiUnavailable('Crédit OpenRouter épuisé ou limite de la clé atteinte : continuez à la main.');
			}
			if (res.status === 401) {
				log(b, action, m.id, false, 'HTTP 401');
				throw new AiUnavailable('Clé OpenRouter refusée : vérifiez-la dans les réglages.');
			}
			if (!res.ok) {
				lastErr = res.status === 429 ? 'trop de demandes, réessayez dans une minute' : `HTTP ${res.status}`;
				continue;
			}
			const json = (await res.json()) as {
				choices?: { message?: { content?: string }; finish_reason?: string }[];
				usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
			};
			const tin = json.usage?.prompt_tokens ?? estIn;
			const tout = json.usage?.completion_tokens ?? maxTokens;
			const cost = typeof json.usage?.cost === 'number' ? Math.ceil(json.usage.cost * 1e6) : costMicro(m, tin, tout);
			const content = json.choices?.[0]?.message?.content ?? '';
			let data: unknown;
			try {
				data = parseJsonReply(content);
			} catch {
				log(b, action, m.id, false, json.choices?.[0]?.finish_reason === 'length' ? 'réponse tronquée' : 'réponse non JSON', tin, tout, cost);
				lastErr = 'réponse illisible';
				continue;
			}
			log(b, action, m.id, true, null, tin, tout, cost);
			return { data, model: m.id };
		} catch (e) {
			if (e instanceof AiUnavailable) throw e;
			lastErr = (e as Error).name === 'TimeoutError' ? 'délai dépassé' : (e as Error).message;
		}
	}
	log(b, action, models.map((m) => m.id).join(','), false, lastErr.slice(0, 200));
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
		'Tu reformules un court courriel de prospection B2B en français, poli et concret (120 mots maximum), à partir du modèle de la personne. Garde EXACTEMENT les champs entre doubles accolades (ex. {{destinataire}}, {{immeuble}}, {{mon_nom}}) sans les remplir ni en inventer d’autres. Garde la phrase permettant de refuser les prochains messages. Tu ne connais pas le genre de la personne qui écrit : évite les tournures accordées à la première personne (pas de « ravi » ni de « disponible » ; écris plutôt « Au plaisir d’échanger avec vous » ou « Je reste à votre disposition »). Relis l’orthographe, les élisions (« me l’indiquer ») et la ponctuation française avant de répondre. Réponds en JSON.',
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

/** 4. Turn a pasted free-form client list (e-mail, PDF copy, messy table) into import rows. */
export const IMPORT_COLUMNS = ['Client', 'Type', 'Nom du site', 'Adresse', 'Code postal', 'Ville', 'Jours', 'Heure', 'Durée', 'Prix HT', 'Facturation', 'Début', 'Fin'] as const;
export async function structureImport(b: number, text: string) {
	const fields: Record<string, string> = {
		client: 'nom du client (syndic, entreprise, copropriété)',
		type: 'syndic ou entreprise',
		nom_site: 'nom de l’immeuble, de la résidence ou des bureaux',
		adresse: 'numéro et rue',
		code_postal: '5 chiffres',
		ville: '',
		jours: 'jours de passage en toutes lettres, séparés par des virgules (ex. « lundi, jeudi »)',
		heure: 'HH:MM',
		duree: 'durée d’un passage, ex. « 45 min » ou « 1 h 30 »',
		prix_ht: 'montant HT en euros, chiffres seulement',
		facturation: 'passage, heure ou mois',
		debut: 'AAAA-MM-JJ',
		fin: 'AAAA-MM-JJ'
	};
	const keys = Object.keys(fields);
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
					required: keys,
					properties: Object.fromEntries(keys.map((k) => [k, { type: ['string', 'null'], ...(fields[k] ? { description: fields[k] } : {}) }]))
				}
			}
		}
	};
	const { data, model } = await complete(
		b,
		'structure_import',
		'Tu aides une personne qui fait du ménage professionnel à reprendre sa liste de clients. Le texte collé peut venir d’un e-mail, d’un PDF ou d’un tableau mal formé. ' +
			'Produis une ligne par site nettoyé (un même client peut avoir plusieurs sites). Recopie uniquement ce qui est écrit : si une information manque ou est ambiguë, mets null, ' +
			'ne complète jamais une adresse, un code postal ou un prix de toi-même. Convertis seulement les formats (jours en toutes lettres, heures en HH:MM, dates en AAAA-MM-JJ, montants HT sans symbole). ' +
			'Si un montant est indiqué TTC, mets null dans prix_ht. Réponds en JSON.',
		redact(text, 12000),
		schema,
		8000
	);
	const clean = (v: unknown, max = 200) => (v === null || v === undefined ? '' : String(v).replace(/[\r\n;]+/g, ' ').trim().slice(0, max));
	const rows = ((data as { lignes?: unknown[] }).lignes ?? []).slice(0, 300).map((l) => {
		const x = (l ?? {}) as Record<string, unknown>;
		const row: Record<string, string> = {};
		keys.forEach((k, i) => (row[IMPORT_COLUMNS[i]] = clean(x[k])));
		// format guards: drop values that do not match what the importer expects
		if (row['Code postal'] && !/^\d{5}$/.test(row['Code postal'])) row['Code postal'] = '';
		if (row['Heure'] && !/^\d{1,2}:\d{2}$/.test(row['Heure'])) row['Heure'] = '';
		for (const d of ['Début', 'Fin']) if (row[d] && !/^\d{4}-\d{2}-\d{2}$/.test(row[d])) row[d] = '';
		if (row['Prix HT'] && !/^\d+(?:[.,]\d{1,2})?$/.test(row['Prix HT']) && !/^gratuit$/i.test(row['Prix HT'])) row['Prix HT'] = '';
		return row;
	});
	return { model, columns: [...IMPORT_COLUMNS], rows: rows.filter((r) => Object.values(r).some(Boolean)) };
}
