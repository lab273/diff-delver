/**
 * Telling the reader's own moving of the page from the page's: a wheel, a
 * touch, a key or a press of the pointer, as on the scroll bar, is the reader's.
 * The page's own scrolling, `scrollIntoView`, `scrollTo` and the frames of a
 * move easing into place (`page-mover.ts`), fires only `scroll` events, which
 * are not listened for, so it is never taken for the reader's. A click on a
 * line, which puts the keyboard there, starts with a press of the pointer, so
 * it is the reader's too.
 */

/**
 * How soon a scroll must start after the reader's input to be theirs; once it
 * has, it is theirs until it ends (`scrollend`), as a wheel's or a flick's
 * goes on for a while. A scroll that starts later is the page's.
 */
export const SCROLL_STARTS_WITHIN_MS = 500;

/** Keys the browser scrolls the page with, when nothing on the page takes them. */
const SCROLLING_KEYS = new Set(['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End', ' ']);

/** Fields that keep every key typed in them: all but those pressed or chosen. */
const TEXT_FIELDS =
	'textarea, select, [contenteditable], input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"])';

/**
 * What a key was pressed in, as far as it keeps keys for itself: the page, a
 * field typed in, a control Space presses (a button, a tick box), or a choice
 * of one of several, whose arrows choose.
 */
export type KeyHolder = 'page' | 'field' | 'pressed' | 'choice';

/** What a key pressed on `target` was pressed in. */
export function keyHolderOf(target: EventTarget | null): KeyHolder {
	if (!(target instanceof Element)) return 'page';
	if (target.closest(TEXT_FIELDS) !== null) return 'field';
	if (target.closest('input[type="radio"]') !== null) return 'choice';
	if (target.closest('button, input, summary') !== null) return 'pressed';
	return 'page';
}

/**
 * Whether a key the reader pressed in `holder` may scroll the page: one the
 * browser scrolls with that what it was pressed in does not keep. Space on a
 * file's tick box ticks it, so a scroll that comes after is the page's. (The
 * page may still take a key for itself, which the event says once its
 * listeners have run.)
 */
export function keyMayScroll(key: string, holder: KeyHolder): boolean {
	if (!SCROLLING_KEYS.has(key)) return false;
	switch (holder) {
		case 'page':
			return true;
		case 'field':
			return false;
		case 'pressed':
			return key !== ' ';
		case 'choice':
			return key === 'PageDown' || key === 'PageUp' || key === 'Home' || key === 'End';
	}
}

/** The events by which a reader moves the page themselves. */
export const READER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/**
 * Calls `moved` once, the first time the reader moves the page by their own
 * input on `target` (the window), leaving out input `counts` says is no moving
 * away; the function returned stops listening.
 */
export function whenReaderMoves(
	target: EventTarget,
	moved: () => void,
	counts: (input: Event) => boolean = () => true
): () => void {
	const options = { capture: true, passive: true } as const;
	const stop = (): void => {
		for (const type of READER_INPUT) target.removeEventListener(type, heard, options);
	};
	const heard = (input: Event): void => {
		if (!counts(input)) return;
		stop();
		moved();
	};
	for (const type of READER_INPUT) target.addEventListener(type, heard, options);
	return stop;
}

/**
 * What a press keeps doing for itself, never taken for the reader saying
 * where they are: a control, a comment or note under a line, a form.
 */
export const OWN_CONTROLS =
	'button, a, input, textarea, select, label, summary, [contenteditable], [role="button"], form, tr.under';

/** A press of the pointer, as a click on the page reports it. */
export interface Press {
	readonly button: number;
	/** The click's count: 1 for one click, 2 for the second of a double click; 0 for a key's. */
	readonly detail: number;
	readonly shiftKey: boolean;
	readonly altKey: boolean;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
}

/**
 * Whether a click only says where the reader is looking, so the keyboard may
 * follow it: one plain click of the main button, with no text selected when it
 * was pressed nor when it ended. A drag that selects text, a double or triple
 * click selecting words, a click that puts a selection away, and a click with
 * Shift, which extends one, are left to the browser.
 */
export function isPlainClick(
	press: Press,
	selectedAtPress: boolean,
	selectedNow: boolean
): boolean {
	return (
		press.button === 0 &&
		press.detail === 1 &&
		!press.shiftKey &&
		!press.altKey &&
		!press.ctrlKey &&
		!press.metaKey &&
		!selectedAtPress &&
		!selectedNow
	);
}

/** Whether the page holds a selection of text, not just a caret. */
export function textSelected(): boolean {
	const selection = window.getSelection();
	return selection !== null && !selection.isCollapsed && selection.toString() !== '';
}

/** The control a press was on, within `boundary`, if it was on one. */
export function ownControlAt(target: EventTarget | null, boundary: Element): Element | undefined {
	const control = target instanceof Element ? target.closest(OWN_CONTROLS) : null;
	return control !== null && boundary.contains(control) ? control : undefined;
}
