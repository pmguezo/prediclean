import { describe, expect, it } from 'vitest';
import { redact, configuredModels } from './ai.ts';

describe('AI guard rails', () => {
	it('has a default model list', () => expect(configuredModels().length).toBeGreaterThan(0));
	it('redacts e-mails, phones and SIRET numbers', () => {
		const t = redact('Contact jean.dupont@exemple.fr ou 06 12 34 56 78, SIRET 12345678900012, immeuble 40 lots');
		expect(t).not.toMatch(/dupont|06 12|12345678900012/);
		expect(t).toMatch(/40 lots/);
	});
});
