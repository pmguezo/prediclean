// Step player for the landing stories: autoplay only while visible and only without
// reduced motion; the first user interaction hands control to the visitor for good.
export class StoryPlayer {
	step = $state(0);
	playing = $state(false);
	userControlled = $state(false);
	visible = $state(false);
	readonly count: number;
	private timer: ReturnType<typeof setInterval> | null = null;
	private readonly reduced: boolean;
	private readonly interval: number;

	constructor(count: number, interval = 3800) {
		this.count = count;
		this.interval = interval;
		this.reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}
	private tick = () => {
		if (!this.visible || !this.playing) return;
		if (this.step >= this.count - 1) {
			this.playing = false;
			return;
		}
		this.step++;
	};
	/** Called by an IntersectionObserver: pause off screen, start once when first seen. */
	setVisible(v: boolean) {
		this.visible = v;
		if (v && !this.userControlled && !this.reduced && this.step === 0 && !this.playing) this.play(false);
	}
	play(byUser = true) {
		if (byUser) this.userControlled = true;
		this.playing = true;
		if (this.step >= this.count - 1) this.step = 0;
		this.stopTimer();
		this.timer = setInterval(this.tick, this.interval);
	}
	pause(byUser = true) {
		if (byUser) this.userControlled = true;
		this.playing = false;
		this.stopTimer();
	}
	/** Any click, key or touch inside the story stops automation. */
	interact() {
		if (!this.userControlled) {
			this.userControlled = true;
			this.pause(true);
		}
	}
	go(i: number) {
		this.interact();
		this.step = Math.max(0, Math.min(this.count - 1, i));
	}
	replay() {
		this.step = 0;
		this.play(true);
	}
	destroy() {
		this.stopTimer();
	}
	private stopTimer() {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}
}

/** Svelte action: report visibility of the story root to its player. */
export function observe(node: HTMLElement, player: StoryPlayer) {
	const io = new IntersectionObserver((es) => player.setVisible(es.some((e) => e.isIntersecting && e.intersectionRatio > 0.25)), { threshold: [0, 0.25, 0.6] });
	io.observe(node);
	// the first click, key press or touch inside the story hands control to the visitor
	const stop = () => player.interact();
	node.addEventListener('pointerdown', stop, { capture: true });
	node.addEventListener('keydown', stop, { capture: true });
	return {
		destroy: () => {
			io.disconnect();
			node.removeEventListener('pointerdown', stop, { capture: true });
			node.removeEventListener('keydown', stop, { capture: true });
		}
	};
}
