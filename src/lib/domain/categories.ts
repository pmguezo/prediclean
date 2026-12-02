// Versioned mapping from activity codes (NAF rév. 2) to prospecting categories.
// An office buyer can have any activity: this mapping only seeds the index; the
// tester can qualify any establishment manually (prospect.qualification).
export const MAPPING_VERSION = 'v2-2026-12-02';

export type Category = 'syndic' | 'centre_affaires' | 'bureaux' | 'petits_bureaux';

export const CATEGORY_LABELS: Record<Category, string> = {
	syndic: 'Syndics professionnels',
	centre_affaires: 'Centres d’affaires, coworking',
	bureaux: 'Bureaux (10 salariés ou plus)',
	petits_bureaux: 'Petits bureaux (3 à 9 salariés)'
};

/** Public bodies (administration, NAF 84) buy cleaning through public procurement, not by cold email. */
export const PUBLIC_NAF_PREFIXES = ['84'];
export function isPublicBuyer(naf: string | null, legalForm?: string | null): boolean {
	return !!naf && PUBLIC_NAF_PREFIXES.some((p) => naf.startsWith(p)) || (!!legalForm && /^7/.test(legalForm));
}
export const SMALL_OFFICE_BANDS = ['02', '03'];

/** Syndics: administration d'immeubles et autres biens immobiliers. */
export const SYNDIC_NAF = ['68.32A'];
/** Business centres / domiciliation / coworking. 68.20B only with a matching name. */
export const CENTRE_NAF = ['82.11Z'];
export const CENTRE_NAME_NAF = ['68.20B', '68.20A', '82.99Z'];
export const CENTRE_KEYWORDS = ['coworking', 'co-working', 'centre d affaires', "centre d'affaires", 'business cent', 'domiciliation', 'espace de travail', 'bureaux partag', 'regus', 'spaces', 'workspace'];
/** Office-heavy activities; kept when the establishment has 10+ employees. */
export const OFFICE_NAF_PREFIXES = ['58', '62', '63', '64', '65', '66', '69', '70', '71', '72', '73', '74', '78', '82.1', '84.1', '68.31'];
export const OFFICE_EMPLOYEE_BANDS = ['11', '12', '21', '22', '31', '32', '41', '42', '51', '52', '53'];

export const EMPLOYEE_BANDS: Record<string, string> = {
	NN: 'non renseigné',
	'00': '0 salarié',
	'01': '1 ou 2 salariés',
	'02': '3 à 5 salariés',
	'03': '6 à 9 salariés',
	'11': '10 à 19 salariés',
	'12': '20 à 49 salariés',
	'21': '50 à 99 salariés',
	'22': '100 à 199 salariés',
	'31': '200 à 249 salariés',
	'32': '250 à 499 salariés',
	'41': '500 à 999 salariés',
	'42': '1 000 à 1 999 salariés',
	'51': '2 000 à 4 999 salariés',
	'52': '5 000 à 9 999 salariés',
	'53': '10 000 salariés et plus'
};

export function categorize(naf: string | null, name: string, band: string | null): Category | null {
	if (!naf) return null;
	if (SYNDIC_NAF.includes(naf)) return 'syndic';
	if (CENTRE_NAF.includes(naf)) return 'centre_affaires';
	const n = name.toLowerCase();
	if (CENTRE_NAME_NAF.includes(naf) && CENTRE_KEYWORDS.some((k) => n.includes(k))) return 'centre_affaires';
	if (band && OFFICE_EMPLOYEE_BANDS.includes(band) && OFFICE_NAF_PREFIXES.some((p) => naf.startsWith(p))) return 'bureaux';
	if (band && SMALL_OFFICE_BANDS.includes(band) && OFFICE_NAF_PREFIXES.some((p) => naf.startsWith(p))) return 'petits_bureaux';
	return null;
}

/** SQL predicate (DuckDB) selecting candidate establishments before categorize(). */
export function duckCandidatePredicate(): string {
	const list = (a: string[]) => a.map((x) => `'${x}'`).join(',');
	const prefixes = OFFICE_NAF_PREFIXES.map((p) => `starts_with(activitePrincipaleEtablissement, '${p}')`).join(' OR ');
	return `(activitePrincipaleEtablissement IN (${list([...SYNDIC_NAF, ...CENTRE_NAF, ...CENTRE_NAME_NAF])})
	  OR ((${prefixes}) AND trancheEffectifsEtablissement IN (${list([...OFFICE_EMPLOYEE_BANDS, ...SMALL_OFFICE_BANDS])})))`;
}
