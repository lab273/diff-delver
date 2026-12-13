/**
 * Moving the page to a place, eased (DESIGN 8.1): a short, quiet scroll so
 * the reader sees where they went, and a jump when they prefer reduced motion.
 * Every move the page makes on its own goes through one `PageMover`, so a new
 * move takes over from one under way and only one runs at a time.
 *
 * Where a move goes is worked out again every frame, from the layout as it is
 * then: the page grows while parts above the destination fetch their lines,
 * and the move follows. Each frame covers its share of what is left, not of
 * the whole way, so a scroll the page makes meanwhile to keep the reader's
 * place (`window.scrollBy`) never throws it off. The reader's own input (a
 * wheel, a touch, a key, a press, `reader-input.ts`) stops it where it is, but
 * for a move that brings something into view, which a key that cannot scroll
 * the page puts there at once (`stillKeysFinish`); the frames it scrolls fire
 * only `scroll` events, never taken for the reader's.
 *
 * Whoever is told of a move as it starts (the bar's fold) is told again
 * whenever where it goes changes: while it eases, and when the page carries
 * it on at once after it has arrived (`follow`), as the page grows under it.
 * A move begun on a page still too short to reach its place is told where it
 * ends up, not only where it could go at first.
 *
 * `tests/browser/page-easing.spec.ts` checks it without reduced motion.
 */
import { keyHolderOf, keyMayScroll, whenReaderMoves } from './reader-input.ts';

/** How long a move takes, in milliseconds: brief, so it never holds the reader up. */
export const EASE_MS = 240;

/** Moves fewer pixels than this are made at once. */
const TOO_SHORT_TO_EASE = 2;

/** Whether the person prefers reduced motion, when moves jump. */
export function prefersReducedMotion(): boolean {
	return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** How far along a move is, from 0 to 1, for how much of its time has passed: quick, then settling. */
export function easeOut(time: number): number {
	const left = 1 - Math.min(1, Math.max(0, time));
	return 1 - left * left * left;
}

/** Where the window's scroll is to be, worked out now; undefined when where it was going is gone. */
export type ScrollTarget = () => number | undefined;

/** A move under way, or made. */
export interface Move {
	/** Whether it is still easing: until then its frames place the page, not anyone else's. */
	readonly running: boolean;
	/** Ends when the move has arrived or was stopped. */
	readonly done: Promise<void>;
}

/** How a move takes the reader's input. */
export interface MoveOptions {
	/**
	 * Whether a key that cannot scroll the page, such as one typed into what the
	 * move brings into view, puts the page where the move goes at once, rather
	 * than stopping it where it is: for a move that brings something into view,
	 * which a reader typing straight after would otherwise leave half seen.
	 */
	readonly stillKeysFinish?: boolean;
}

interface Run extends Move {
	running: boolean;
	/** Where the window's scroll was as the move started. */
	readonly from: number;
	stop(): void;
	/** Puts the page where the move is going, at once, and ends it. */
	finish(): void;
}

export class PageMover {
	#run: Run | undefined;
	/** Told of each move as it starts, from where the window is to where it goes; it may change the layout at once. */
	readonly #starts: (from: number, to: number) => void;

	constructor(starts: (from: number, to: number) => void = () => {}) {
		this.#starts = starts;
	}

	/** Whether a move is easing now. */
	get moving(): boolean {
		return this.#run?.running === true;
	}

	/**
	 * Where the window's scroll was as the move easing now started, or undefined
	 * when none is: where the reader was when they asked for it, as against
	 * wherever its frames have got to.
	 */
	get movingFrom(): number | undefined {
		return this.#run?.running === true ? this.#run.from : undefined;
	}

	/**
	 * Moves the window's scroll to `target`, eased, or at once with reduced motion.
	 */
	move(target: ScrollTarget, options: MoveOptions = {}): Move {
		this.#run?.stop();
		const from = window.scrollY;
		const first = target();
		if (first === undefined) return { running: false, done: Promise.resolve() };
		// What it is told may change what stays at the top, as drawing the bar in does: where the
		// move goes is worked out again against that.
		this.#starts(window.scrollY, first);
		const to = target() ?? first;
		/** Where the move was last said to go. */
		let told = to;
		if (prefersReducedMotion() || Math.abs(to - window.scrollY) < TOO_SHORT_TO_EASE) {
			window.scrollTo(0, to);
			return { running: false, done: Promise.resolve() };
		}
		let end = (): void => {};
		const done = new Promise<void>((resolve) => {
			end = resolve;
		});
		let frame = 0;
		let start: number | undefined;
		let covered = 0;
		const run: Run = {
			running: true,
			from,
			done,
			stop: () => {
				if (!run.running) return;
				run.running = false;
				cancelAnimationFrame(frame);
				stopListening();
				if (this.#run === run) this.#run = undefined;
				end();
			},
			finish: () => {
				const there = target();
				run.stop();
				if (there !== undefined) window.scrollTo(0, there);
			}
		};
		const still = (input: Event): boolean =>
			options.stillKeysFinish === true &&
			input instanceof KeyboardEvent &&
			!keyMayScroll(input.key, keyHolderOf(input.target));
		const stopReader = whenReaderMoves(
			window,
			() => {
				run.stop();
			},
			(input) => !still(input)
		);
		const keyed = (input: Event): void => {
			if (still(input)) run.finish();
		};
		window.addEventListener('keydown', keyed, { capture: true, passive: true });
		const stopListening = (): void => {
			stopReader();
			window.removeEventListener('keydown', keyed, { capture: true });
		};
		const step = (now: number): void => {
			start ??= now;
			let there = target();
			if (there === undefined) {
				run.stop();
				return;
			}
			// The page grew or shrank under the move: where it goes now is told, as at its start.
			if (there !== told) {
				this.#starts(window.scrollY, there);
				there = target() ?? there;
				told = there;
			}
			const along = easeOut((now - start) / EASE_MS);
			if (along >= 1) {
				window.scrollTo(0, there);
				run.stop();
				return;
			}
			// This frame's share of what is left, so the page's own scrolling meanwhile is kept.
			const share = (along - covered) / (1 - covered);
			covered = along;
			window.scrollTo(0, window.scrollY + (there - window.scrollY) * share);
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		this.#run = run;
		return run;
	}

	/**
	 * Carries on, at once, a move the page made and that has arrived, when where
	 * it goes has changed since, as when the page grew above its place while
	 * parts fetched their lines: told as a move is, so a move that only now goes
	 * down past the bar draws it in. Keeping the reader's place is not a move
	 * and does not come here. A move easing meanwhile, which follows its own
	 * target, is left to arrive.
	 */
	follow(target: ScrollTarget): void {
		if (this.moving) return;
		const first = target();
		if (first === undefined || first === window.scrollY) return;
		this.#starts(window.scrollY, first);
		const to = target() ?? first;
		if (to !== window.scrollY) window.scrollTo(0, to);
	}

	/**
	 * Ends a move under way where it was going, at once: before the page measures
	 * where the reader is, so it measures where they are going.
	 */
	settle(): void {
		this.#run?.finish();
	}

	/** Stops a move under way where it is. */
	stop(): void {
		this.#run?.stop();
	}
}
