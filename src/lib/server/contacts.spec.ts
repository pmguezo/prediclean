import { describe, expect, it } from 'vitest';
import {
	branchMatch,
	candidateDomains,
	contactLinks,
	contactSummaryBySirets,
	extractEmails,
	extractPhones,
	formatFrenchPhone,
	isGenericEmail,
	robotsAllows,
	saveManualContact
} from './contacts.ts';
import { freshDb, newBusiness } from './testkit.ts';

describe('contact extraction keeps only generic business contacts', () => {
	it('generic mailboxes yes, personal, rgpd and mediator addresses never', () => {
		expect(isGenericEmail('contact@cabinet-agence-test.fr')).toBe(true);
		expect(isGenericEmail('accueil.nantes@agence-test.fr')).toBe(true);
		expect(isGenericEmail('cisn@cisn.fr', 'CISN Gestion')).toBe(true);
		expect(isGenericEmail('jean.dupont@agence-test.fr')).toBe(false);
		expect(isGenericEmail('jdupont@agence-test.fr', 'Cabinet Martin')).toBe(false);
		expect(isGenericEmail('rgpd@thierry-immobilier.fr')).toBe(false);
		expect(isGenericEmail('contact@anmconso.com', 'Cabinet Thierry', 'www.thierry-immobilier.fr')).toBe(false);
		expect(isGenericEmail('web@vupar.fr', 'Cabinet Thierry', 'www.thierry-immobilier.fr')).toBe(false);
		expect(extractEmails('<a href="mailto:contact@agence.fr">x</a> marie.durand@agence.fr gestion&#64;agence.fr', 'Agence')).toEqual([
			'contact@agence.fr',
			'gestion@agence.fr'
		]);
	});

	it('French business phone numbers, normalised (including JSON-LD and +33 (0) format)', () => {
		expect(formatFrenchPhone('+33 (0)2 40 11 22 33')).toBe('02 40 11 22 33');
		expect(formatFrenchPhone('00 00 00 00 00')).toBeNull();
		expect(extractPhones('<script type="application/ld+json">{"telephone":"+33 2 40 00 00 00"}</script> Tél. 02 40 11 22 33')).toEqual([
			'02 40 00 00 00',
			'02 40 11 22 33'
		]);
		expect(extractPhones('SIRET 123 456 789 00012')).toEqual([]);
	});

	it('robots.txt is honoured', () => {
		expect(robotsAllows('User-agent: *\nDisallow: /contact', '/contact')).toBe(false);
		expect(robotsAllows('User-agent: *\nDisallow: /admin', '/contact')).toBe(true);
		expect(robotsAllows('User-agent: Googlebot\nDisallow: /', '/')).toBe(true);
	});

	it('contact links include contact, mentions-legales and city branch links', () => {
		expect(contactLinks('<a href="/nous-contacter">Contact</a><a href="/mentions-legales">Mentions légales</a><a href="https://autre.fr/contact">x</a>', 'https://agence.fr/')).toEqual([
			'https://agence.fr/nous-contacter',
			'https://agence.fr/mentions-legales'
		]);
		const b = { siret: '30935834900095', name: 'CABINET THIERRY', brand: null, address: '12 RUE DE LA FOSSE', postcode: '44000', city: 'NANTES', lat: null, lng: null };
		expect(branchMatch('Agence de Nantes, 12 rue de la Fosse 44000 Nantes', b)).toBe('matched');
		expect(branchMatch('SIRET 309 358 349 00095', b)).toBe('matched');
		expect(branchMatch('Agences : 75008 Paris, 69002 Lyon', b)).toBe('ambiguous');
	});

	it('generates clean domain candidates and avoids generic single-word SCI domains', () => {
		const syndic = { siret: '30935834900095', name: 'CABINET THIERRY', brand: null, address: null, postcode: '44000', city: 'NANTES', lat: null, lng: null };
		expect(candidateDomains(syndic)).toContain('www.thierry-immobilier.fr');
		const sci = { siret: '11111111100011', name: 'SCI LEGRAND', brand: null, address: null, postcode: '44000', city: 'NANTES', lat: null, lng: null };
		expect(candidateDomains(sci)).not.toContain('www.legrand.fr');
	});

	it('manual contacts persist and appear in batch contact summaries', () => {
		freshDb();
		const b = newBusiness();
		saveManualContact(b, '30935834900095', { channel: 'phone', value: '0240477851' });
		saveManualContact(b, '30935834900095', { channel: 'email', value: 'syndic@thierry-immobilier.fr' });
		const map = contactSummaryBySirets(b, ['30935834900095']);
		const sum = map.get('30935834900095');
		expect(sum?.phone).toBe('02 40 47 78 51');
		expect(sum?.email).toBe('syndic@thierry-immobilier.fr');
		expect(sum?.verified).toBe(true);
	});
});
