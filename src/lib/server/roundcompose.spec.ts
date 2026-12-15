import { describe, expect, it } from 'vitest';
import { freshDb, newBusiness } from './testkit.ts';
import { composeRound, previewDraftRound } from './roundcompose.ts';
import { plannedVisits } from './round.ts';

describe('on-the-fly round composer (roundcompose.ts)', () => {
	it('previews a multi-stop draft round offline and detects route optimization savings', async () => {
		process.env.PROVIDERS_OFFLINE = '1';
		freshDb();
		const b = newBusiness();
		// Base is Nantes centre (47.2184, -1.5536). Order intentionally zig-zags far -> near -> far.
		const pv = await previewDraftRound(b, {
			date: '2026-12-15',
			stops: [
				{ key: 'far', label: 'Saint-Nazaire', address: 'Saint-Nazaire', lat: 47.2735, lng: -2.2137, durationMin: 60 },
				{ key: 'east', label: 'Carquefou', address: 'Carquefou', lat: 47.297, lng: -1.492, durationMin: 60 },
				{ key: 'west', label: 'Saint-Herblain', address: 'Saint-Herblain', lat: 47.211, lng: -1.65, durationMin: 60 }
			]
		});
		expect(pv.items.filter((i) => i.draft)).toHaveLength(3);
		expect(pv.travelMin).toBeGreaterThan(0);
		expect(pv.siteMin).toBe(180);
		expect(pv.optimizedKeys).toBeTruthy();
		expect(pv.savedTravelMin).toBeGreaterThan(0.5);
	});

	it('commits a composed weekly round atomically creating sites and contracts', async () => {
		process.env.PROVIDERS_OFFLINE = '1';
		freshDb();
		const b = newBusiness();
		const res = await composeRound(b, {
			date: '2026-12-15',
			recurrence: 'weekly',
			weekdays: [2],
			stops: [
				{ key: 'a', label: 'Résidence A', address: '10 rue de la Paix, Nantes', lat: 47.215, lng: -1.554, durationMin: 45, priceCents: 6500 },
				{ key: 'b', label: 'Résidence B', address: '20 rue Crébillon, Nantes', lat: 47.214, lng: -1.56, durationMin: 60 }
			]
		});
		expect(res.createdSites).toBe(2);
		expect(res.contractIds).toHaveLength(2);
		const visits = plannedVisits(b, '2026-12-15', '2026-12-22');
		expect(visits).toHaveLength(4); // 2 stops × 2 Tuesdays
	});
});
