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

// ---------------------------------------------------------------------------------------------
// v3: micro-entrepreneur net earnings. Every value is dated (a change on 1 January never rewrites
// the past) and was read on the official page named in `source` on the date in `checked`.
// Pages: autoentrepreneur.urssaf.fr « L'essentiel du statut » (no date on the page),
// entreprendre.service-public.gouv.fr and impots.gouv.fr (their « Vérifié le » / « modifié le » date
// is quoted in `checked`).

/** A value in force from a date (ISO). The list is sorted by `from`. */
export interface Dated<T> {
	from: string;
	value: T;
}

export function valueAt<T>(list: Dated<T>[], date: string): T {
	let v = list[0].value;
	for (const d of list) if (d.from <= date) v = d.value;
	return v;
}

const URSSAF_AE = 'https://www.autoentrepreneur.urssaf.fr/portail/accueil/sinformer-sur-le-statut/lessentiel-du-statut.html';

/** Social contributions, BIC prestations de services (cleaning), % of turnover received. */
export const MICRO_SOCIAL_BIC_SERVICES: SourcedValue<Dated<number>[]> = {
	value: [{ from: '2000-01-01', value: 2120 }],
	label: 'Cotisations sociales, prestations de services BIC',
	source: `${URSSAF_AE} ; https://entreprendre.service-public.gouv.fr/vosdroits/F36232`,
	checked: '2026-12-03 (service-public : vérifié le 1er janvier 2026)',
	note: '21,2 % du chiffre d’affaires encaissé, en 2026 comme en 2025 (seule la répartition interne change en 2026). Aucun changement pour 2027 publié au 3 décembre 2026 : à confirmer après la loi de financement de la sécurité sociale 2027.'
};

/** ACRE: reduction of the social rate, by date of start of activity. */
export const MICRO_ACRE: SourcedValue<Dated<{ reductionBp: number }>[]> = {
	value: [
		{ from: '2000-01-01', value: { reductionBp: 5000 } },
		{ from: '2026-07-01', value: { reductionBp: 2500 } }
	],
	label: 'ACRE : réduction des cotisations sociales la première année',
	source: `https://entreprendre.service-public.gouv.fr/vosdroits/F11677 ; ${URSSAF_AE}`,
	checked: '2026-12-03 (service-public : vérifié le 1er juillet 2026)',
	note: 'Activité démarrée jusqu’au 30 juin 2026 : 50 % de réduction (10,6 % au lieu de 21,2 %). À partir du 1er juillet 2026 : 25 % (15,9 %). Jusqu’à la fin du 3e trimestre civil qui suit le début d’activité. Sur demande à l’Urssaf dans les 60 jours, sous conditions (demandeur d’emploi, moins de 26 ans, etc.).'
};

/** Contribution à la formation professionnelle, % of turnover, on top of the social rate. */
export const MICRO_CFP: SourcedValue<{ artisanBp: number; commercantBp: number }> = {
	value: { artisanBp: 30, commercantBp: 10 },
	label: 'Contribution à la formation professionnelle (CFP)',
	source: URSSAF_AE,
	checked: '2026-12-03',
	note: 'Artisan 0,3 %, commerçant 0,1 %, en plus des 21,2 %. Le nettoyage courant des bâtiments relève de l’artisanat de service (code de l’artisanat, art. R111-1, liste réécrite par le décret n° 2026-87) : artisan par défaut. Service-public range la CFP dans le forfait ; l’Urssaf l’ajoute : nous suivons l’Urssaf.'
};

/** Chamber tax (taxe pour frais de chambre), % of turnover, from the second year. */
export const MICRO_CHAMBER: SourcedValue<{ artisanBp: number; commercantBp: number }> = {
	value: { artisanBp: 48, commercantBp: 4.4 },
	label: 'Taxe pour frais de chambre consulaire',
	source: URSSAF_AE,
	checked: '2026-12-03',
	note: 'Chambre de métiers : 0,48 % (0,65 % en Alsace, 0,83 % en Moselle) ; CCI, prestations de services : 0,044 %. Due à partir de la deuxième année d’activité, pas due si le chiffre d’affaires de l’avant-dernière année était inférieur à 5 000 €.'
};

/** Versement libératoire de l'impôt sur le revenu, BIC services. */
export const MICRO_VL: SourcedValue<{ rateBp: number; rfrPerPart: Dated<number>[] }> = {
	value: {
		rateBp: 170,
		rfrPerPart: [
			{ from: '2026-01-01', value: 2_931_500 },
			{ from: '2027-01-01', value: 2_957_900 }
		]
	},
	label: 'Versement libératoire de l’impôt sur le revenu (prestations de services BIC)',
	source: 'https://www.impots.gouv.fr/professionnel/questions/en-tant-que-micro-entrepreneur-sous-quelles-conditions-puis-je-opter-pour-l ; https://entreprendre.service-public.gouv.fr/vosdroits/F23267',
	checked: '2026-12-03 (impots.gouv : modifié le 14/10/2026 ; service-public : vérifié le 13 mai 2026)',
	note: '1,7 % du chiffre d’affaires. Possible en 2026 si le revenu fiscal de référence 2024 ne dépasse pas 29 315 € par part (2027 : 29 579 € par part sur 2025). Option avant le 30 septembre pour l’année suivante, ou dans les 3 mois de la création.'
};

/** Standard regime: flat-rate abatement on turnover before the household income tax. */
export const MICRO_ABATEMENT: SourcedValue<{ rateBp: number; minimumCents: number }> = {
	value: { rateBp: 5000, minimumCents: 30_500 },
	label: 'Abattement forfaitaire micro-BIC, prestations de services',
	source: 'https://entreprendre.service-public.gouv.fr/vosdroits/F23267 ; https://www.impots.gouv.fr/professionnel/questions/je-suis-micro-entrepreneur-puis-je-deduire-des-charges',
	checked: '2026-12-03 (service-public : vérifié le 13 mai 2026 ; impots.gouv : modifié le 14/10/2026)',
	note: '50 % du chiffre d’affaires, au moins 305 €. Le reste s’ajoute aux autres revenus du foyer et suit le barème.'
};

/** Income tax scale per part (used only to help estimate a household rate). */
export const INCOME_TAX_SCALE: SourcedValue<Dated<{ upToCents: number | null; rateBp: number }[]>[]> = {
	value: [
		{
			from: '2026-01-01',
			value: [
				{ upToCents: 1_160_000, rateBp: 0 },
				{ upToCents: 2_957_900, rateBp: 1100 },
				{ upToCents: 8_457_700, rateBp: 3000 },
				{ upToCents: 18_191_700, rateBp: 4100 },
				{ upToCents: null, rateBp: 4500 }
			]
		}
	],
	label: 'Barème de l’impôt sur le revenu (par part)',
	source: 'https://www.service-public.fr/particuliers/vosdroits/F1419',
	checked: '2026-12-03 (service-public : vérifié le 12 novembre 2026)',
	note: 'Barème 2026 (revenus 2025). Le barème des revenus 2026 n’est pas encore voté au 3 décembre 2026 (le projet prévoit +2,1 %) : à confirmer. Le plafonnement du quotient familial et la décote ne sont pas modélisés.'
};

/** Micro turnover ceiling for services. */
export const MICRO_CEILING_SERVICES: SourcedValue<Dated<number>[]> = {
	value: [
		{ from: '2023-01-01', value: 7_770_000 },
		{ from: '2026-01-01', value: 8_360_000 }
	],
	label: 'Plafond de chiffre d’affaires du régime micro (prestations de services)',
	source: 'https://entreprendre.service-public.gouv.fr/actualites/A18813 ; https://entreprendre.service-public.gouv.fr/vosdroits/F32353',
	checked: '2026-12-03 (actualité publiée le 26 février 2026 ; fiche vérifiée le 21 février 2026)',
	note: '83 600 € pour 2026, 2027 et 2028 (77 700 € avant). Dépassé deux années de suite : passage au régime réel au 1er janvier suivant. Une seule année de dépassement ne change rien.'
};

/** What happens when the VAT franchise thresholds are crossed. */
export const VAT_CROSSING: SourcedValue<string> = {
	value: 'Au-delà du seuil majoré (41 250 €), la TVA est due dès le jour du dépassement ; entre 37 500 € et 41 250 €, elle est due à partir du 1er janvier suivant.',
	label: 'Dépassement des seuils de franchise de TVA',
	source: 'https://entreprendre.service-public.gouv.fr/vosdroits/F21746 ; https://www.impots.gouv.fr/professionnel/questions/en-tant-que-micro-entrepreneur-puis-je-etre-redevable-de-la-tva',
	checked: '2026-12-03 (service-public : vérifié le 1er janvier 2026 ; impots.gouv : modifié le 18/11/2026)',
	note: 'Seuils 2026 inchangés ; le seuil unique de 25 000 € envisagé en 2025 a été abandonné. Seuils proratisés l’année de création.'
};

/** CFE: exemption the year of creation, half base the next year, exemption under 5 000 € of turnover. */
export const CFE_RULES: SourcedValue<string> = {
	value: 'Exonérée l’année de création, base réduite de moitié l’année suivante ; exonérée si le chiffre d’affaires de l’avant-dernière année n’a pas dépassé 5 000 €.',
	label: 'Cotisation foncière des entreprises (CFE)',
	source: 'https://entreprendre.service-public.gouv.fr/vosdroits/F23547',
	checked: '2026-12-03 (vérifié le 2 avril 2026)',
	note: 'Le montant dépend de la commune : reprenez celui de votre avis (espace professionnel impots.gouv). Due même si vous travaillez chez vos clients.'
};

/** Turnover basis: gross amount received, nothing deducted (subcontracting included). */
export const MICRO_TURNOVER_BASIS: SourcedValue<string> = {
	value: 'Les cotisations se calculent sur le chiffre d’affaires encaissé, montant brut : aucune charge ne peut en être déduite, y compris ce que vous reversez à un sous-traitant.',
	label: 'Base des cotisations du micro-entrepreneur',
	source: 'https://www.autoentrepreneur.urssaf.fr/portail/accueil/une-question/toutes-les-fiches-pratiques/determiner-mon-chiffre-daffaires.html',
	checked: '2026-12-03',
	note: 'La page cite le montant brut et l’absence de toute déduction (seuls les débours sont exclus) ; la sous-traitance n’y est pas nommée : c’est l’application de cette règle générale.'
};

/** A micro-entrepreneur may employ staff, with employer contributions on top. */
export const MICRO_EMPLOYER: SourcedValue<string> = {
	value: 'Un micro-entrepreneur peut embaucher : il paie alors les cotisations patronales et prélève les cotisations salariales, et ces salaires ne se déduisent pas de son chiffre d’affaires.',
	label: 'Embaucher en micro-entreprise',
	source: 'https://entreprendre.service-public.gouv.fr/vosdroits/F36232',
	checked: '2026-12-03 (vérifié le 1er janvier 2026)',
	note: 'Déclaration préalable à l’embauche avant toute prise de poste, puis DSN : détails sur urssaf.fr (page non relue le 3 décembre 2026).'
};
