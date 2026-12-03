// First-screen cost of the landing page on a throttled phone (slow 4G: 150 ms RTT, 1.6 Mbit/s down,
// 750 kbit/s up, CPU ×4), cold cache, no scrolling. Prints transfer size, FCP, load and an
// approximate time to interactive (end of the last long task before a 2 s quiet window).
//   node tests/e2e/v3-landing-perf.mjs <url> [runs=3]
import { chromium, devices } from 'playwright';
const [url, runsArg] = process.argv.slice(2);
const runs = Number(runsArg ?? 3);
const browser = await chromium.launch();
const results = [];
for (let i = 0; i < runs; i++) {
	const ctx = await browser.newContext({ ...devices['Pixel 5'], locale: 'fr-FR' });
	const page = await ctx.newPage();
	const cdp = await ctx.newCDPSession(page);
	await cdp.send('Network.enable');
	await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
	await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
	let bytes = 0;
	const byType = {};
	const reqs = [];
	cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; });
	cdp.on('Network.responseReceived', (e) => { reqs.push({ id: e.requestId, url: e.response.url, type: e.type }); });
	cdp.on('Network.loadingFinished', (e) => { const r = reqs.find((x) => x.id === e.requestId); if (r) byType[r.type] = (byType[r.type] ?? 0) + e.encodedDataLength; });
	await page.addInitScript(() => {
		window.__lt = [];
		new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(e.startTime + e.duration); }).observe({ type: 'longtask', buffered: true });
	});
	const t0 = Date.now();
	await page.goto(url, { waitUntil: 'load' });
	const loadWall = Date.now() - t0;
	await page.waitForTimeout(4000);
	const m = await page.evaluate(() => {
		const nav = performance.getEntriesByType('navigation')[0];
		const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null;
		const lts = window.__lt;
		const lastLt = lts.length ? Math.max(...lts) : 0;
		return { fcp, dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, tti: Math.max(fcp ?? 0, nav.domContentLoadedEventEnd, lastLt), longTasks: lts.length };
	});
	results.push({ ...m, bytes, loadWall, byType, mapTiles: reqs.filter((r) => /tile|wmts|geopf/i.test(r.url)).length, leaflet: reqs.some((r) => /leaflet/i.test(r.url)) });
	await ctx.close();
}
await browser.close();
const med = (k) => results.map((r) => r[k]).sort((a, b) => a - b)[Math.floor(results.length / 2)];
console.log(JSON.stringify({ url, runs, medianKB: Math.round(med('bytes') / 1024), fcpMs: Math.round(med('fcp')), ttiMs: Math.round(med("tti")), dclMs: Math.round(med("dcl")), longTasks: results.map((r) => r.longTasks).join("/"), loadMs: Math.round(med('load')), byTypeKB: Object.fromEntries(Object.entries(results[0].byType).map(([k, v]) => [k, Math.round(v / 1024)])), mapTiles: results[0].mapTiles, leafletLoaded: results[0].leaflet }, null, 1));
