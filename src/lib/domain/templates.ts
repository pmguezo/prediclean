// Template filling shared by server and browser.
/** Fill a template; unresolved placeholders stay visible as {{key}} and are reported. */
export function fillTemplate(text: string, values: Record<string, string | null | undefined>) {
	const missing = new Set<string>();
	const out = text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, key: string) => {
		const v = values[key];
		if (v === undefined || v === null || String(v).trim() === '') {
			missing.add(key);
			return m;
		}
		return String(v);
	});
	return { text: out, missing: [...missing] };
}
