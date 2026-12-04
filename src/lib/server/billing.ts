// Billing export (CSV) and monthly visit report ("carnet de passage", PDF).
// The export is re-runnable: each row has a stable ID, the first export fixes the amount of the
// receivable (billed on that date), a later run of the same month returns the same rows. It never
// marks money as received. Native invoices stay with the tester's invoicing tool.
import PDFDocument from 'pdfkit';
import { all, one, tx } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { getSettings } from './settings.ts';
import { receivables, upsertReceivable } from './cash.ts';
import { ledger } from './ledger.ts';
import { VAT_FRANCHISE_MENTION } from '#lib/domain/legal.ts';
import { endOfMonth, minutesToHHMM, todayParis } from '#lib/domain/dates.ts';

export const BILLING_COLUMNS = [
	['id_export', 'Identifiant stable de la ligne : PRED-<contrat>-<AAAAMM>. Le même mois réexporté donne les mêmes identifiants.'],
	['periode_debut', 'Premier jour de la période facturée (AAAA-MM-JJ)'],
	['periode_fin', 'Dernier jour de la période facturée'],
	['client', 'Donneur d’ordre (syndic, entreprise)'],
	['client_siret', 'SIRET du client s’il est connu'],
	['site', 'Lieu d’intervention'],
	['contrat_id', 'Identifiant du contrat dans Prediclean'],
	['description', 'Prestation et nombre de passages'],
	['passages_prevus', 'Passages prévus dans le mois'],
	['passages_faits', 'Passages relevés faits ou partiels'],
	['montant_ht', 'Montant HT (point décimal)'],
	['regime_tva', 'franchise ou taux appliqué (20 %)'],
	['montant_tva', 'Montant de TVA (0.00 en franchise)'],
	['montant_ttc', 'Montant TTC'],
	['mention_tva', 'Mention à reporter sur la facture en franchise'],
	['echeance', 'Date d’échéance prévue (AAAA-MM-JJ)'],
	['montant_ht_centimes', 'Montant HT en centimes (entier)']
] as const;

const dec = (c: number) => (c / 100).toFixed(2);
const csvCell = (v: unknown) => {
	const s = v === null || v === undefined ? '' : String(v);
	return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function billingExport(b: number, month: string, opts: { today?: string } = {}) {
	if (!/^\d{4}-\d{2}$/.test(month)) throw new ValidationError('Mois invalide (AAAA-MM).');
	const from = `${month}-01`;
	const to = endOfMonth(from);
	const today = opts.today ?? todayParis();
	if (from > today) throw new ValidationError('Impossible d’exporter un mois qui n’a pas encore commencé.');
	const s = getSettings(b);
	return tx(() => {
		const rec = receivables(b, from, to, null, { today });
		const l = ledger(b, from, to, null, { today });
		const counts = new Map<number, { planned: number; done: number; missing: number }>();
		for (const r of l.records) {
			const c = counts.get(r.contractId) ?? { planned: 0, done: 0, missing: 0 };
			c.planned++;
			if (r.state === 'done' || r.state === 'partial') c.done++;
			if (r.priceStatus === 'missing') c.missing++;
			counts.set(r.contractId, c);
		}
		const rows: Record<string, string | number>[] = [];
		const missing: { contractId: number; site: string }[] = [];
		for (const r of rec.list.filter((x) => x.period === month)) {
			const c = counts.get(r.contractId) ?? { planned: 0, done: 0, missing: 0 };
			if (c.missing) {
				missing.push({ contractId: r.contractId, site: r.site });
				continue;
			}
			const exportId = `PRED-${r.contractId}-${month.replace('-', '')}`;
			// fix the amount on first export; a re-run keeps it (stable rows)
			upsertReceivable(b, r.contractId, month, { billedOn: r.billedOn ?? today, exportId }, { today });
			const stored = one<{ amount_ht_cents: number; vat_cents: number; amount_ttc_cents: number; due_date: string }>(`SELECT amount_ht_cents, vat_cents, amount_ttc_cents, due_date FROM receivable WHERE contract_id = ? AND period = ?`, r.contractId, month)!;
			const cust = one<{ name: string | null; siret: string | null }>(`SELECT cu.name, cu.siret FROM contract c JOIN site si ON si.id = c.site_id LEFT JOIN customer cu ON cu.id = si.customer_id WHERE c.id = ?`, r.contractId);
			rows.push({
				id_export: exportId,
				periode_debut: from,
				periode_fin: to,
				client: cust?.name ?? '',
				client_siret: cust?.siret ?? '',
				site: r.site,
				contrat_id: r.contractId,
				description: `Entretien ${r.site} — ${month} (${c.done} passage(s) relevé(s) sur ${c.planned})`,
				passages_prevus: c.planned,
				passages_faits: c.done,
				montant_ht: dec(stored.amount_ht_cents),
				regime_tva: s.identity.vatRegime === 'assujetti' ? `${s.identity.vatRateBp / 100} %` : 'franchise',
				montant_tva: dec(stored.vat_cents),
				montant_ttc: dec(stored.amount_ttc_cents),
				mention_tva: s.identity.vatRegime === 'assujetti' ? '' : VAT_FRANCHISE_MENTION.value,
				echeance: stored.due_date,
				montant_ht_centimes: stored.amount_ht_cents
			});
		}
		const header = BILLING_COLUMNS.map((c) => c[0]);
		const csv = '﻿' + [header.join(';'), ...rows.map((r) => header.map((h) => csvCell(r[h])).join(';'))].join('\r\n') + '\r\n';
		return { month, rows, missing, csv, totalHtCents: rows.reduce((t, r) => t + Number(r.montant_ht_centimes), 0) };
	});
}

export interface CarnetFields {
	times: boolean;
	durations: boolean;
	workers: boolean;
	issues: boolean;
}

/** Monthly visit report from actual records, for one site, with explicitly chosen fields. */
export async function carnetPdf(b: number, siteId: number, month: string, fields: CarnetFields): Promise<{ filename: string; pdf: Buffer }> {
	if (!/^\d{4}-\d{2}$/.test(month)) throw new ValidationError('Mois invalide.');
	const site = one<{ name: string; address: string; customer_id: number | null }>(`SELECT name, address, customer_id FROM site WHERE id = ? AND business_id = ?`, siteId, b);
	if (!site) throw new ValidationError('Site introuvable.');
	const from = `${month}-01`;
	const to = endOfMonth(from);
	const l = ledger(b, from, to, null);
	const recs = l.records.filter((r) => r.siteId === siteId).sort((x, y) => x.date.localeCompare(y.date));
	const visits = new Map(all<{ contract_id: number; date: string; planned_start: number | null; actual_minutes: number | null; issue: string | null; note: string | null; outcome_note: string | null; worker_id: number | null }>(
		`SELECT v.contract_id, v.date, v.planned_start, v.actual_minutes, v.issue, v.note, v.outcome_note, v.worker_id FROM visit v JOIN contract c ON c.id = v.contract_id WHERE c.site_id = ? AND v.date BETWEEN ? AND ?`,
		siteId, from, to
	).map((v) => [`${v.contract_id}|${v.date}`, v]));
	const names = new Map(all<{ id: number; name: string }>(`SELECT id, name FROM worker WHERE business_id = ?`, b).map((w) => [w.id, w.name.split(' ')[0]]));
	const s = getSettings(b);
	const STATE: Record<string, string> = { done: 'fait', partial: 'partiel', missed: 'non effectué', planned: 'prévu', past_unrecorded: 'non relevé' };
	const pdf: Buffer = await new Promise((resolve, reject) => {
		const doc = new PDFDocument({ size: 'A4', margin: 48 });
		const chunks: Buffer[] = [];
		doc.on('data', (c: Buffer) => chunks.push(c));
		doc.on('end', () => resolve(Buffer.concat(chunks)));
		doc.on('error', reject);
		const clean = (x: string) => x.replace(/[  ]/g, ' ').replace(/[’]/g, "'");
		doc.font('Helvetica-Bold').fontSize(13).fillColor('#0a5450').text(clean(s.identity.legalName || s.sender.company || 'Prestataire'));
		doc.fillColor('#1d2433').font('Helvetica-Bold').fontSize(16).text(clean(`Carnet de passage — ${site.name}`));
		doc.font('Helvetica').fontSize(10).text(clean(`${site.address} · ${new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(from + 'T00:00:00Z'))}`));
		doc.moveDown(0.8);
		for (const r of recs) {
			const v = visits.get(`${r.contractId}|${r.date}`);
			const parts = [r.date.split('-').reverse().join('/'), STATE[r.state] ?? r.state];
			if (fields.times && v?.planned_start != null) parts.push(`vers ${minutesToHHMM(v.planned_start)}`);
			if (fields.durations && (r.state === 'done' || r.state === 'partial')) parts.push(`${v?.actual_minutes ?? r.siteMin} min`);
			if (fields.workers && r.workerId && names.get(r.workerId)) parts.push(`par ${names.get(r.workerId)}`);
			doc.font('Helvetica').fontSize(10).text(clean(`• ${parts.join(' — ')}`));
			if (fields.issues && (v?.issue || v?.outcome_note)) doc.fontSize(9).fillColor('#8a5a00').text(clean(`   Signalement : ${v.issue ?? v.outcome_note}`)).fillColor('#1d2433');
		}
		const done = recs.filter((r) => r.state === 'done').length;
		const partial = recs.filter((r) => r.state === 'partial').length;
		const missed = recs.filter((r) => r.state === 'missed').length;
		const unrec = recs.filter((r) => r.state === 'past_unrecorded').length;
		doc.moveDown(0.8).font('Helvetica-Bold').fontSize(10).text(clean(`${recs.length} passage(s) prévus : ${done} faits, ${partial} partiels, ${missed} non effectués${unrec ? `, ${unrec} non relevés` : ''}.`));
		doc.font('Helvetica').fontSize(8).fillColor('#566072').text(clean('Établi à partir des relevés de passage. Les codes d’accès et les informations personnelles ne figurent pas sur ce document.'));
		doc.end();
	});
	return { filename: `carnet-${site.name.replace(/[^\w-]+/g, '-').slice(0, 40)}-${month}.pdf`, pdf };
}
