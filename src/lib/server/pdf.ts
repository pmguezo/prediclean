// French PDF documents generated from immutable records:
// - devis: from an issued (sent) or accepted quote revision only
// - cahier des charges: the site specification + the frequencies of that revision
// Standard PDF fonts (WinAnsi) cover French accents and the euro sign.
import PDFDocument from 'pdfkit';
import { one } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { getSettings, type Settings } from './settings.ts';
import { quoteView, type QuoteLine } from './quotes.ts';
import { getSpec } from './specs.ts';
import { describeRecurrence, occurrencesPerYear } from '#lib/domain/recurrence.ts';
import { minutesToHHMM, formatDateFr } from '#lib/domain/dates.ts';
import { VAT_FRANCHISE_MENTION } from '#lib/domain/legal.ts';
import { PRORATION_LABELS } from '#lib/domain/billing.ts';

const eur = (c: number) => (c / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ /g, ' ') + ' €';
const clean = (t: string) => t.replace(/[  ]/g, ' ').replace(/[’]/g, "'");
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().join('/');

function render(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Producer: 'Prediclean', Creator: 'Prediclean' } });
		const chunks: Buffer[] = [];
		doc.on('data', (c: Buffer) => chunks.push(c));
		doc.on('end', () => resolve(Buffer.concat(chunks)));
		doc.on('error', reject);
		try {
			build(doc);
			doc.end();
		} catch (e) {
			reject(e);
		}
	});
}

function header(doc: PDFKit.PDFDocument, s: Settings, title: string, sub: string) {
	const id = s.identity;
	const name = id.legalName || s.sender.company || s.sender.name || 'Votre entreprise';
	doc.font('Helvetica-Bold').fontSize(13).fillColor('#0a5450').text(clean(name));
	doc.font('Helvetica').fontSize(9).fillColor('#1d2433');
	const lines = [
		id.legalForm,
		id.address,
		id.siret ? `SIRET ${id.siret}` : 'SIRET : à compléter dans vos réglages',
		id.vatRegime === 'assujetti' && id.vatNumber ? `TVA intracommunautaire ${id.vatNumber}` : null,
		[s.sender.phone, s.sender.email].filter(Boolean).join(' · ') || null,
		id.insurance ? `Assurance : ${id.insurance}` : null
	].filter(Boolean) as string[];
	for (const l of lines) doc.text(clean(l));
	doc.moveDown(1);
	doc.font('Helvetica-Bold').fontSize(16).text(clean(title));
	doc.font('Helvetica').fontSize(10).fillColor('#404a5c').text(clean(sub));
	doc.fillColor('#1d2433').moveDown(0.8);
}

function monthlyAmount(l: QuoteLine): number | null {
	if (l.price_status === 'free') return 0;
	if (l.price_cents === null) return null;
	if (l.billing_mode === 'monthly') return l.price_cents;
	const vpm = occurrencesPerYear(l.recurrence, l.start_date) / 12;
	const unit = l.billing_mode === 'hourly' ? Math.round((l.price_cents * l.duration_min) / 60) : l.price_cents;
	return Math.round(unit * vpm);
}

function lineText(l: QuoteLine) {
	const when = l.fixed_start !== null ? `à ${minutesToHHMM(l.fixed_start)}` : `entre ${minutesToHHMM(l.window_start)} et ${minutesToHHMM(l.window_end)}`;
	return `${l.label ? `${l.label} — ` : ''}${describeRecurrence(l.recurrence)}, ${l.duration_min} min par passage, ${when}`;
}

function table(doc: PDFKit.PDFDocument, rows: string[][], widths: number[], opts: { bold?: number[]; right?: number[] } = {}) {
	const x0 = doc.page.margins.left;
	for (let r = 0; r < rows.length; r++) {
		const y = doc.y;
		let h = 0;
		rows[r].forEach((cell, i) => {
			const x = x0 + widths.slice(0, i).reduce((a, b) => a + b, 0);
			doc.font(r === 0 || opts.bold?.includes(r) ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
			const hh = doc.heightOfString(clean(cell), { width: widths[i] - 6 });
			h = Math.max(h, hh);
			doc.text(clean(cell), x + 3, y + 3, { width: widths[i] - 6, align: opts.right?.includes(i) ? 'right' : 'left' });
		});
		doc.moveTo(x0, y + h + 6).lineTo(x0 + widths.reduce((a, b) => a + b, 0), y + h + 6).strokeColor('#d5dcda').stroke();
		doc.y = y + h + 8;
		if (doc.y > doc.page.height - 120) doc.addPage();
	}
	doc.x = x0;
}

export async function quotePdf(b: number, quoteId: number, rev?: number): Promise<{ filename: string; pdf: Buffer }> {
	const q = quoteView(b, quoteId);
	const revRow = rev ? q.revisions.find((r) => r.rev === rev) : q.revisions.find((r) => r.rev === q.rev);
	if (!revRow) throw new ValidationError('Version introuvable.');
	if (revRow.state !== 'issued') throw new ValidationError('Le PDF est produit à partir d’une version émise : marquez d’abord le devis comme envoyé.');
	const full = one<{ lines: string; issued_at: string }>(`SELECT lines, issued_at FROM quote_revision WHERE quote_id = ? AND rev = ?`, q.id, revRow.rev)!;
	const lines = JSON.parse(full.lines) as QuoteLine[];
	const s = getSettings(b);
	const site = q.siteId ? one<{ name: string; address: string; customer_id: number | null }>(`SELECT name, address, customer_id FROM site WHERE id = ?`, q.siteId) : null;
	const customer = site?.customer_id ? one<{ name: string; address: string | null }>(`SELECT name, address FROM customer WHERE id = ?`, site.customer_id) : null;
	const spec = q.siteId ? getSpec(b, q.siteId) : null;
	const vat = s.identity.vatRegime === 'assujetti';
	const pdf = await render((doc) => {
		header(doc, s, `Devis ${q.ref} — version ${revRow.rev}`, `Émis le ${dmy(full.issued_at)}${q.validUntil ? `, valable jusqu'au ${dmy(q.validUntil)}` : ''}`);
		doc.font('Helvetica-Bold').fontSize(10).text('Client');
		doc.font('Helvetica').fontSize(10).text(clean(customer?.name ?? q.customer?.name ?? 'À compléter'));
		if (customer?.address) doc.text(clean(customer.address));
		doc.moveDown(0.4).font('Helvetica-Bold').text("Lieu d'intervention");
		doc.font('Helvetica').text(clean(`${site?.name ?? q.title}${site?.address ? `, ${site.address}` : q.target?.address ? `, ${q.target.address}` : ''}`));
		doc.moveDown(0.8);
		const rows = [['Prestation', 'Prix unitaire HT', 'Montant mensuel HT']];
		let totalHt = 0;
		let unknown = 0;
		for (const l of lines) {
			const unit =
				l.price_status === 'free' ? 'offert' : l.price_cents === null ? 'à définir' : `${eur(l.price_cents)} ${l.billing_mode === 'monthly' ? 'par mois' : l.billing_mode === 'hourly' ? "de l'heure" : 'par passage'}`;
			const m = monthlyAmount(l);
			if (m === null) unknown++;
			else totalHt += m;
			rows.push([
				lineText(l) + (l.billing_mode === 'monthly' ? `\n${PRORATION_LABELS[l.proration]}` : ''),
				unit,
				m === null ? 'à définir' : l.billing_mode === 'monthly' ? eur(m) : `${eur(m)} (moyenne)`
			]);
		}
		table(doc, rows, [280, 110, 109], { right: [1, 2] });
		const vatCents = vat ? Math.round((totalHt * s.identity.vatRateBp) / 10000) : 0;
		const totals = [
			['', 'Total mensuel HT', eur(totalHt)],
			vat ? ['', `TVA ${(s.identity.vatRateBp / 100).toLocaleString('fr-FR')} %`, eur(vatCents)] : ['', 'TVA', '0,00 €'],
			['', 'Total mensuel TTC', eur(totalHt + vatCents)],
			['', 'Estimation annuelle TTC', eur((totalHt + vatCents) * 12)]
		];
		doc.moveDown(0.2);
		table(doc, [['', '', ''], ...totals], [280, 110, 109], { bold: [3], right: [1, 2] });
		if (!vat) doc.font('Helvetica').fontSize(9).text(clean(VAT_FRANCHISE_MENTION.value));
		if (unknown) doc.fontSize(9).text(`${unknown} ligne(s) sans prix ne sont pas comptées dans les totaux.`);
		doc.fontSize(9).text(
			clean("Montants mensuels moyens calculés sur une année de passages (un mois peut compter 4 ou 5 passages). Le forfait mensuel est facturé selon la règle indiquée sur la ligne.")
		);
		doc.moveDown(0.6);
		if (spec && (spec.spec.tasks.length || spec.spec.periodic.length)) {
			doc.font('Helvetica-Bold').fontSize(10).text('Détail des prestations (cahier des charges)');
			doc.font('Helvetica').fontSize(9);
			for (const t of spec.spec.tasks) doc.text(clean(`• ${t.label}`));
			for (const p of spec.spec.periodic) doc.text(clean(`• ${p.label} (${p.every})`));
			if (spec.spec.exclusions) doc.moveDown(0.3).text(clean(`Non compris : ${spec.spec.exclusions}`));
			doc.moveDown(0.6);
		}
		doc.font('Helvetica-Bold').fontSize(10).text('Conditions');
		doc.font('Helvetica').fontSize(9);
		doc.text(clean(`Conditions de paiement : ${s.identity.paymentTerms ?? 'à réception de facture, à 30 jours'}.`));
		doc.text(clean(`Début des prestations : ${formatDateFr(lines[0]?.start_date ?? q.createdAt.slice(0, 10))}.`));
		doc.moveDown(1.2);
		doc.font('Helvetica-Bold').text('Bon pour accord');
		doc.font('Helvetica').text('Date, nom et signature du client :');
		doc.rect(doc.x, doc.y + 4, 240, 60).strokeColor('#b8c3c0').stroke();
	});
	return { filename: `devis-${q.ref}-v${revRow.rev}.pdf`, pdf };
}

export async function specPdf(b: number, quoteId: number): Promise<{ filename: string; pdf: Buffer }> {
	const q = quoteView(b, quoteId);
	const rev = [...q.revisions].reverse().find((r) => r.state === 'issued');
	if (!rev) throw new ValidationError('Le cahier des charges accompagne une version émise du devis.');
	if (!q.siteId) throw new ValidationError('Ce devis n’a pas encore de site.');
	const lines = JSON.parse(one<{ lines: string }>(`SELECT lines FROM quote_revision WHERE quote_id = ? AND rev = ?`, q.id, rev.rev)!.lines) as QuoteLine[];
	const spec = getSpec(b, q.siteId);
	const s = getSettings(b);
	const site = one<{ name: string; address: string; access_notes: string | null }>(`SELECT name, address, access_notes FROM site WHERE id = ?`, q.siteId)!;
	const pdf = await render((doc) => {
		header(doc, s, `Cahier des charges — ${site.name}`, `Annexe au devis ${q.ref}, version ${rev.rev}`);
		doc.font('Helvetica').fontSize(10).text(clean(site.address));
		doc.moveDown(0.6).font('Helvetica-Bold').text('Fréquences');
		doc.font('Helvetica').fontSize(9);
		for (const l of lines) doc.text(clean(`• ${lineText(l)}`));
		doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).text('Surfaces et équipements');
		doc.font('Helvetica').fontSize(9);
		if (!spec.estimate.lines.length) doc.text('Non renseignés.');
		for (const x of spec.estimate.lines) doc.text(clean(`• ${x.label} : ${x.qty.toLocaleString('fr-FR')} ${x.unit}`));
		doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).text('Tâches à chaque passage');
		doc.font('Helvetica').fontSize(9);
		for (const t of spec.spec.tasks) doc.text(clean(`• ${t.label}`));
		if (spec.spec.periodic.length) {
			doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).text('Tâches périodiques');
			doc.font('Helvetica').fontSize(9);
			for (const p of spec.spec.periodic) doc.text(clean(`• ${p.label} (${p.every}, environ ${p.minutes} min)`));
		}
		if (spec.spec.exclusions) {
			doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).text('Exclusions');
			doc.font('Helvetica').fontSize(9).text(clean(spec.spec.exclusions));
		}
		doc.moveDown(0.6).font('Helvetica').fontSize(8).fillColor('#566072').text(clean(`Version ${spec.version} du cahier des charges. Les codes d'accès ne figurent pas sur ce document.`));
	});
	return { filename: `cahier-des-charges-${q.ref}.pdf`, pdf };
}
