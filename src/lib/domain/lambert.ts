// Lambert-93 (RGF93, EPSG:2154) → geographic coordinates (RGF93 ≈ WGS84 at metre level).
// IGN algorithms ALG0004/ALG0001 (inverse Lambert conformal conic).
const N = 0.725607765053267;
const C = 11754255.426096;
const XS = 700000;
const YS = 12655612.049876;
const LON0 = (3 * Math.PI) / 180;
const E = 0.0818191910428158;

export function lambert93ToWgs84(x: number, y: number): { lat: number; lng: number } | null {
	if (!Number.isFinite(x) || !Number.isFinite(y) || x === 0 || y === 0) return null;
	const dx = x - XS;
	const dy = y - YS;
	const R = Math.sqrt(dx * dx + dy * dy);
	const gamma = Math.atan(dx / -dy);
	const lon = LON0 + gamma / N;
	const latIso = (-1 / N) * Math.log(Math.abs(R / C));
	let phi = 2 * Math.atan(Math.exp(latIso)) - Math.PI / 2;
	for (let i = 0; i < 12; i++) {
		const s = E * Math.sin(phi);
		const next = 2 * Math.atan(Math.pow((1 + s) / (1 - s), E / 2) * Math.exp(latIso)) - Math.PI / 2;
		if (Math.abs(next - phi) < 1e-12) {
			phi = next;
			break;
		}
		phi = next;
	}
	return { lat: (phi * 180) / Math.PI, lng: (lon * 180) / Math.PI };
}
