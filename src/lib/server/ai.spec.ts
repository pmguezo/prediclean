import { describe, expect, it } from 'vitest';
import { redact, APPROVED_FREE_MODELS } from './ai.ts';

describe('AI guard rails', () => {
	it('only free variants are approved', () => expect(APPROVED_FREE_MODELS.every((m) => m.endsWith(':free'))).toBe(true));
	it('redacts e-mails, phones and SIRET numbers', () => {
		const t = redact('Contact jean.dupont@exemple.fr ou 06 12 34 56 78, SIRET 12345678900012, immeuble 40 lots');
		expect(t).not.toMatch(/dupont|06 12|12345678900012/);
		expect(t).toMatch(/40 lots/);
	});
});
