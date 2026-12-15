import { describe, expect, it } from 'vitest';
import { DEFAULT_NEW_TOOLS, parseEnabledTools, TOOL_IDS, toolForPath } from './tools.ts';

describe('modular toolkit (tools.ts)', () => {
	it('null/undefined keeps all tools enabled for legacy and demo workspaces', () => {
		expect(parseEnabledTools(null)).toEqual(TOOL_IDS);
		expect(parseEnabledTools(undefined)).toEqual(TOOL_IDS);
	});

	it('parses valid tool subsets and falls back safely on empty/invalid arrays', () => {
		expect(parseEnabledTools(JSON.stringify(['tournee', 'prospection']))).toEqual(['tournee', 'prospection']);
		expect(parseEnabledTools(JSON.stringify(['tournee', 'invalid', 'tournee']))).toEqual(['tournee']);
		expect(parseEnabledTools('[]')).toEqual(DEFAULT_NEW_TOOLS);
		expect(parseEnabledTools('not-json')).toEqual(TOOL_IDS);
	});

	it('maps routes to the owning tool using longest prefix (scenarios vs suivi)', () => {
		expect(toolForPath('/app/tournee')).toBe('tournee');
		expect(toolForPath('/app/carte')).toBe('prospection');
		expect(toolForPath('/app/simuler')).toBe('devis');
		expect(toolForPath('/app/pilotage')).toBe('suivi');
		expect(toolForPath('/app/pilotage/tresorerie')).toBe('suivi');
		expect(toolForPath('/app/pilotage/scenarios')).toBe('scenarios');
		expect(toolForPath('/app')).toBeNull();
		expect(toolForPath('/app/reglages')).toBeNull();
	});
});
