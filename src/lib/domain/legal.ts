// Dated, sourced references used by the app. Each value says where it comes from and when it was
// checked; the owner can override the business-specific ones (rates, VAT position) in settings.
// These are management estimates, not tax or payroll advice.

export interface SourcedValue<T> {
	value: T;
	label: string;
	source: string;
	checked: string;
	appliesFrom?: string;
	note?: string;
}

/** Franchise en base de TVA: mention printed on quotes and documents. */
export const VAT_FRANCHISE_MENTION: SourcedValue<string> = {
	value: 'TVA non applicable, art. L. 223 et s. du code des impositions sur les biens et services (CIBS)',
	label: 'Mention de franchise en base de TVA',
	source: 'https://entreprendre.service-public.gouv.fr/vosdroits/F36244',
	checked: '2026-12-02 (page vérifiée le 13 mars 2026)',
	appliesFrom: '2026-09-01',
	note: 'L’ancienne mention « TVA non applicable - article 293 B du CGI » reste tolérée jusqu’au 31 décembre 2027 selon la même page.'
};

export const VAT_FRANCHISE_THRESHOLDS: SourcedValue<{ servicesCents: number; servicesMajoreCents: number }> = {
	value: { servicesCents: 3_750_000, servicesMajoreCents: 4_125_000 },
	label: 'Seuils de franchise en base de TVA (prestations de services, CA HT)',
	source: 'https://entreprendre.service-public.gouv.fr/vosdroits/F36244',
	checked: '2026-12-02 (page vérifiée le 13 mars 2026)',
	note: 'Seuils inchangés pour 2026 selon la page.'
};

/** Micro-entrepreneur social contributions on turnover (BIC services: the usual case for cleaning). */
export const MICRO_SOCIAL_RATES: SourcedValue<{ bicServicesBp: number; bicServicesWithVflBp: number; bncBp: number }> = {
	value: { bicServicesBp: 2120, bicServicesWithVflBp: 2290, bncBp: 2560 },
	label: 'Cotisations sociales micro-entrepreneur (% du chiffre d’affaires)',
	source: 'https://entreprendre.service-public.gouv.fr/vosdroits/F36232',
	checked: '2026-12-02 (page vérifiée le 1er janvier 2026)',
	note: 'Prestations de services BIC 21,2 % (22,9 % avec versement libératoire). La contribution à la formation professionnelle n’est pas indiquée sur la page : ajoutez-la si elle s’applique à vous.'
};

/** Labour rules enforced when the employer enables them (Code du travail, general rules). */
export const LABOUR_RULES = {
	dailyMaxMinutes: {
		value: 600,
		label: 'Durée quotidienne de travail effectif maximale : 10 heures',
		source: 'Code du travail L3121-18 — https://code.travail.gouv.fr/code-du-travail/l3121-18',
		checked: '2026-12-02',
		note: 'Dérogations possibles (inspection, urgence, accord collectif) : non modélisées.'
	} satisfies SourcedValue<number>,
	dailyRestMinutes: {
		value: 660,
		label: 'Repos quotidien minimal : 11 heures consécutives',
		source: 'Code du travail L3131-1 — https://code.travail.gouv.fr/code-du-travail/l3131-1',
		checked: '2026-12-02'
	} satisfies SourcedValue<number>,
	partTimeWeeklyMinMinutes: {
		value: 24 * 60,
		label: 'Durée minimale du temps partiel : 24 heures par semaine (sauf accord)',
		source: 'Code du travail L3123-27 — https://code.travail.gouv.fr/code-du-travail/l3123-27',
		checked: '2026-12-02',
		note: 'La convention collective des entreprises de propreté (avenant n° 3 du 5 mars 2014 sur le temps partiel) peut prévoir autre chose : non vérifié, donc signalé seulement, jamais imposé.'
	} satisfies SourcedValue<number>,
	collectiveAgreement: {
		value: 'Convention collective nationale des entreprises de propreté et services associés du 26 juillet 2011 (IDCC 3043)',
		label: 'Convention collective',
		source: 'https://code.travail.gouv.fr/convention-collective/3043-entreprises-de-proprete-et-services-associes',
		checked: '2026-12-02',
		note: 'Les règles propres à la convention (coupures, temps de trajet entre chantiers) n’ont pas pu être vérifiées sur une source officielle accessible : elles ne sont pas appliquées automatiquement.'
	} satisfies SourcedValue<string>
};

/** Mentions printed on a quote. Conservative list; the official "devis" page could not be fetched on 2026-12-02. */
export const QUOTE_MENTIONS: SourcedValue<string[]> = {
	value: [
		'Date du devis et durée de validité',
		'Nom ou dénomination, forme juridique, adresse et SIRET de l’entreprise',
		'Nom et adresse du client et lieu d’intervention',
		'Description précise des prestations, fréquence, quantités',
		'Prix unitaires et totaux HT, taux et montant de TVA, total TTC, ou mention de franchise de TVA',
		'Conditions de paiement',
		'Mention « Bon pour accord », date et signature du client'
	],
	label: 'Mentions figurant sur le devis',
	source: 'Liste prudente établie à partir des pratiques courantes ; la fiche officielle sur les devis n’a pas pu être consultée lors de la vérification',
	checked: '2026-12-02',
	note: 'À faire relire par votre expert-comptable ou votre organisme de formalités.'
};
