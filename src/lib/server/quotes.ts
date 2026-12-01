// Quotes freeze the assumptions used; applying a quote creates the contract once.
import { one, run, tx } from './db/index.ts';
import { getSettings, pricingSnapshot, ValidationError } from './settings.ts';
import { createContract, createCustomer, createSite, type ContractInput } from './records.ts';

export interface ApplyInput {
	quoteId?: number | null;
	title: string;
	target: { siteId?: number | null; lat?: number; lng?: number; label?: string; address?: string; prospectId?: number | null };
	customer?: { id?: number | null; name?: string; kind?: string; email?: string | null; phone?: string | null; address?: string | null; lat?: number | null; lng?: number | null } | null;
	contract: Omit<ContractInput, 'site_id' | 'scenario_id' | 'quote_id' | 'status'>;
	snapshot: { inputs: unknown; result: unknown; assumptions: unknown; floor_cents: number };
	mode: 'draft' | 'scenario' | 'confirm';
	scenarioId?: number | null;
	scenarioName?: string | null;
}

export function saveOrApply(b: number, input: ApplyInput) {
	return tx(() => {
		// Idempotency: a quote already applied returns its contract, never a second one.
		if (input.quoteId) {
			const q = one<{ id: number; contract_id: number | null; status: string }>(`SELECT id, contract_id, status FROM quote WHERE id = ? AND business_id = ?`, input.quoteId, b);
			if (!q) throw new ValidationError('Devis introuvable.');
			if (q.contract_id) return { quoteId: q.id, contractId: q.contract_id, siteId: null, already: true };
		}
		// Make sure the site exists (prospect or new address become a site on apply/save).
		let siteId = input.target.siteId ?? null;
		if (siteId && !one(`SELECT 1 FROM site WHERE id = ? AND business_id = ?`, siteId, b)) throw new ValidationError('Site introuvable.');
		if (input.target.prospectId) {
			const p = one<{ site_id: number | null }>(`SELECT site_id FROM prospect WHERE id = ? AND business_id = ?`, input.target.prospectId, b);
			if (!p) throw new ValidationError('Prospect introuvable.');
			if (p.site_id) siteId = p.site_id;
		}
		if (!siteId && input.mode !== 'draft') {
			if (!Number.isFinite(input.target.lat) || !Number.isFinite(input.target.lng)) throw new ValidationError('Adresse du chantier manquante.');
			let customerId = input.customer?.id ?? null;
			if (!customerId && input.customer?.name) customerId = createCustomer(b, { ...input.customer, name: input.customer.name, source: 'devis' });
			siteId = createSite(b, {
				customer_id: customerId,
				name: input.target.label || input.target.address || 'Nouveau chantier',
				address: input.target.address || input.target.label || '',
				lat: input.target.lat,
				lng: input.target.lng,
				geocode_status: 'ok',
				source: input.target.prospectId ? 'prospect' : 'devis'
			});
			if (input.target.prospectId) run(`UPDATE prospect SET site_id = ?, updated_at = datetime('now') WHERE id = ? AND business_id = ?`, siteId, input.target.prospectId, b);
		}
		const s = getSettings(b);
		const frozen = JSON.stringify({ ...pricingSnapshot(s), used: input.snapshot.assumptions });
		let quoteId = input.quoteId ?? null;
		if (!quoteId) {
			quoteId = run(
				`INSERT INTO quote (business_id, site_id, title, assumptions, inputs, result, billing_mode, price_cents, floor_cents, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
				b, siteId, input.title.slice(0, 200), frozen, JSON.stringify(input.snapshot.inputs), JSON.stringify(input.snapshot.result),
				input.contract.billing_mode ?? 'per_visit', input.contract.price_cents ?? null, input.snapshot.floor_cents
			).lastInsertRowid as number;
		}
		if (input.mode === 'draft') return { quoteId, contractId: null, siteId, already: false };

		let scenarioId: number | null = null;
		if (input.mode === 'scenario') {
			scenarioId = input.scenarioId ?? null;
			if (scenarioId) {
				const sc = one<{ status: string }>(`SELECT status FROM scenario WHERE id = ? AND business_id = ?`, scenarioId, b);
				if (!sc) throw new ValidationError('Scénario introuvable.');
				if (sc.status !== 'draft') throw new ValidationError('Ce scénario est déjà accepté ou abandonné.');
			} else {
				scenarioId = run(`INSERT INTO scenario (business_id, name) VALUES (?, ?)`, b, (input.scenarioName || `Avec ${input.title}`).slice(0, 120)).lastInsertRowid as number;
			}
		}
		const contractId = createContract(b, { ...input.contract, site_id: siteId!, scenario_id: scenarioId, status: input.mode === 'confirm' ? 'confirmed' : 'proposed', quote_id: quoteId });
		run(
			`UPDATE quote SET status = 'accepted', accepted_at = datetime('now'), contract_id = ?, scenario_id = ?, site_id = ?, assumptions = ? WHERE id = ? AND business_id = ?`,
			contractId, scenarioId, siteId, frozen, quoteId, b
		);
		if (input.mode === 'confirm') {
			run(`UPDATE prospect SET status = 'client', updated_at = datetime('now') WHERE site_id = ? AND business_id = ?`, siteId, b);
		}
		return { quoteId, contractId, siteId, scenarioId, already: false };
	});
}
