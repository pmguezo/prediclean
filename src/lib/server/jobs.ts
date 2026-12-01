// In-process background work (single Node process): drains the route queue
// so interactive requests never wait on a long list of provider calls.
import { drainQueue } from './geo/travel.ts';

let started = false;

export function startBackgroundJobs() {
	if (started || process.env.JOBS === 'off') return;
	started = true;
	let busy = false;
	const tick = async () => {
		if (busy) return;
		busy = true;
		try {
			await drainQueue(8);
		} catch (e) {
			console.error('[jobs] route queue', (e as Error).message);
		} finally {
			busy = false;
		}
	};
	const t = setInterval(tick, 4000);
	t.unref?.();
}
