import { describe, expect, it } from 'vitest';
import { branchMatch, contactLinks, extractEmails, extractPhones, isGenericEmail, robotsAllows } from './contacts.ts';

describe('contact extraction keeps only generic business contacts', () => {
	it('generic mailboxes yes, personal addresses never', () => {
		expect(isGenericEmail('contact@cabinet-agence-test.fr')).toBe(true);
		expect(isGenericEmail('accueil.nantes@agence-test.fr')).toBe(true);
		expect(isGenericEmail('cisn@cisn.fr', 'CISN Gestion')).toBe(true);
		expect(isGenericEmail('jean.dupont@agence-test.fr')).toBe(false);
		expect(isGenericEmail('jdupont@agence-test.fr', 'Cabinet Martin')).toBe(false);
		expect(extractEmails('<a href="mailto:contact@agence.fr">x</a> marie.durand@agence.fr gestion&#64;agence.fr', 'Agence')).toEqual(['contact@agence.fr', 'gestion@agence.fr']);
	});
	it('French business phone numbers, normalised', () => {
		expect(extractPhones('<a href="tel:+33240000000">appeler</a> Tél. 02 40 11 22 33')).toEqual(['02 40 00 00 00', '02 40 11 22 33']);
		expect(extractPhones('SIRET 123 456 789 00012')).toEqual([]);
	});
	it('robots.txt is honoured', () => {
		expect(robotsAllows('User-agent: *\nDisallow: /contact', '/contact')).toBe(false);
		expect(robotsAllows('User-agent: *\nDisallow: /admin', '/contact')).toBe(true);
		expect(robotsAllows('User-agent: Googlebot\nDisallow: /', '/')).toBe(true);
	});
	it('contact links and branch matching', () => {
		expect(contactLinks('<a href="/nous-contacter">Contact</a><a href="https://autre.fr/contact">x</a>', 'https://agence.fr/')).toEqual(['https://agence.fr/nous-contacter']);
		const b = { siret: '1', name: 'X', brand: null, address: '12 RUE DE LA FOSSE', postcode: '44000', city: 'NANTES', lat: null, lng: null };
		expect(branchMatch('Agence de Nantes, 12 rue de la Fosse 44000 Nantes', b)).toBe('matched');
		expect(branchMatch('Agences : 75008 Paris, 69002 Lyon', b)).toBe('ambiguous');
	});
});
