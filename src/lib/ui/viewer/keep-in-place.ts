/**
 * Keeping something the page moved to in its place while the diff settles:
 * parts come near the screen and are laid out, and their lines come, which
 * moves everything below. A part scrolled to the top and a match scrolled to
 * the middle are both kept so (`+page.svelte`'s `keepAtTop` and `showMatch`).
 *
 * It is put back whenever what is watched changes size and once a frame,
 * until two frames in a row pass with no change of size, nothing moved and
 * nothing still coming; or the reader moves on by their own input
 * (`reader-input.ts`), which the page's own scrolling never makes; or the
 * caller stops keeping it; or the signal fires, as when the page is left.
 * The reader's input and the signal end it at once, not on the next frame,
 * which a hidden tab never gets. The bound only ends the keeping if something
 * never comes.
 */

import { whenReaderMoves } from './reader-input.ts';

/**
 * What on the page is still coming, for keeping a place: anything busy but
 * the placeholder of Declarations changed, which may take as long as reading
 * the code does and is not waited for.
 */
export const BUSY_NOT_DECLARATIONS = '[aria-busy="true"]:not([data-declarations])';

/** How many frames, at most, something is kept in its place. */
export const SETTLE_FRAMES_AT_MOST = 300;

/** How many still frames in a row the diff must pass to count as settled. */
const STILL_FRAMES = 2;

/** Why the keeping ended. */
export type KeptUntil = 'settled' | 'reader' | 'stopped' | 'bound';

export interface KeepInPlace {
	/** Whether the caller still keeps it there; checked each frame and on each change of size. */
	readonly keeping: () => boolean;
	/** Puts it back in its place; whether that moved the page. */
	readonly place: () => boolean;
	/** Whether something the page waits for is still to come, so it has not settled. */
	readonly waiting: () => boolean;
	/** Calls its argument whenever what is watched changes size; gives the function that stops. */
	readonly onResize: (resized: () => void) => () => void;
	/** Where the reader's input is heard: the window. */
	readonly input: EventTarget;
	/** The next frame. */
	readonly nextFrame: () => Promise<void>;
	/** Ends the keeping at once when it fires. */
	readonly signal?: AbortSignal;
	readonly framesAtMost?: number;
}

/** Keeps something in its place while the diff settles, as above; ends with why it stopped. */
export async function keepInPlace(how: KeepInPlace): Promise<KeptUntil> {
	const { signal } = how;
	if (signal?.aborted === true) return 'stopped';
	const since = { readerMoved: false, resized: false };
	const keeping = (): boolean => !since.readerMoved && signal?.aborted !== true && how.keeping();
	const stopResizes = how.onResize(() => {
		since.resized = true;
		if (keeping()) how.place();
	});
	/** Ends the wait for a frame: the reader's input and the signal end the keeping at once. */
	let wake = (): void => {};
	const woken = new Promise<void>((resolve) => {
		wake = resolve;
	});
	const stopListening = whenReaderMoves(how.input, () => {
		since.readerMoved = true;
		wake();
	});
	signal?.addEventListener('abort', wake, { once: true });
	try {
		let stillFrames = 0;
		for (let frame = 0; frame < (how.framesAtMost ?? SETTLE_FRAMES_AT_MOST); frame += 1) {
			await Promise.race([how.nextFrame(), woken]);
			if (since.readerMoved) return 'reader';
			if (!keeping()) return 'stopped';
			const waiting = how.waiting();
			const moved = how.place();
			stillFrames = since.resized || waiting || moved ? 0 : stillFrames + 1;
			if (stillFrames === STILL_FRAMES) return 'settled';
			since.resized = false;
		}
		return 'bound';
	} finally {
		signal?.removeEventListener('abort', wake);
		stopResizes();
		stopListening();
	}
}
