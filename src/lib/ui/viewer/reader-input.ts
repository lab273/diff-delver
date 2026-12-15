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
 * How soon a scroll must start after the reader's input to be theirs, unless
 * the page has not yet drawn `SCROLL_STARTS_WITHIN_FRAMES` frames since; once
 * it has started, it is theirs until it ends (`scrollend`), as a wheel's or a
 * flick's goes on for a while. A scroll that starts later is the page's.
 */
export const SCROLL_STARTS_WITHIN_MS = 500;

/**
 * How many frames the page draws after the reader's input within which a
 * scroll that starts is theirs, however long those frames take. A key's scroll
 * starts a frame or two after the key; a machine too busy to draw a frame for
 * half a second would otherwise let the time pass first, and the reader's own
 * Page Up be taken for the page's (tests/browser/reading-line.spec.ts). On a
 * machine that draws in time, the frames pass well within the time, so this
 * changes nothing there.
 */
export const SCROLL_STARTS_WITHIN_FRAMES = 6;

/**
 * The longest the frames may take, by the clock, and still leave a scroll the
 * reader's: a hidden tab draws no frames at all, and an input that scrolled
 * nothing would otherwise make the page's own first scroll, long after, theirs.
 */
export const SCROLL_STARTS_AT_MOST_MS = SCROLL_STARTS_WITHIN_MS * 10;

/** What `InputMoment` reads of the window: its clock and its frames. */
export interface FrameClock {
	readonly performance: { now(): number };
	requestAnimationFrame(callback: () => void): unknown;
}

/** When the reader gave input that may start a scroll: the time, and how many frames the page has drawn since. */
export class InputMoment {
	readonly #win: FrameClock;
	readonly #at: number;
	#frames = 0;

	constructor(win: FrameClock) {
		this.#win = win;
		this.#at = win.performance.now();
		// A frame's scroll events come before its animation frame callbacks, so a scroll in the
		// frame that counts the last of them is still within them.
		const count = (): void => {
			this.#frames += 1;
			if (this.#frames < SCROLL_STARTS_WITHIN_FRAMES) win.requestAnimationFrame(count);
		};
		win.requestAnimationFrame(count);
	}

	/** Whether a scroll that starts now starts soon enough after the input to be the reader's. */
	scrollIsSoon(): boolean {
		const elapsed = this.#win.performance.now() - this.#at;
		return (
			elapsed < SCROLL_STARTS_WITHIN_MS ||
			(this.#frames < SCROLL_STARTS_WITHIN_FRAMES && elapsed < SCROLL_STARTS_AT_MOST_MS)
		);
	}
}

/** Keys the browser scrolls the page with, when nothing on the page takes them. */
const SCROLLING_KEYS = new Set(['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End', ' ']);

/**
 * What a key was pressed in, as far as it keeps keys for itself, as Chromium
 * keeps them (tests/browser/key-holder.spec.ts):
 * - `page`: nothing that keeps a key, such as a link;
 * - `field`: a field that keeps every key, a text area, a list to choose from
 *   or anything editable (at a text area's or an editable element's very top
 *   or foot, a key with nowhere further to go there goes on to the page, which
 *   is not told apart);
 * - `line`: a field typed in on one line, which passes Page Up and Page Down on;
 * - `pressed`: a control Space presses, a button, a tick box, or a file's or
 *   colour's, which opens its chooser;
 * - `choice`: a choice of one of several, a radio button, or a date's or a
 *   time's, whose arrows choose and whose Space is its own;
 * - `slider`: a range, whose arrows, Page Up and Down, Home and End move it,
 *   while Space goes on to the page.
 */
export type KeyHolder = 'page' | 'field' | 'line' | 'pressed' | 'choice' | 'slider';

/** The keys of `SCROLLING_KEYS` each holder keeps for itself. */
const KEPT: Readonly<Record<KeyHolder, ReadonlySet<string>>> = {
	page: new Set(),
	field: SCROLLING_KEYS,
	line: new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', ' ']),
	pressed: new Set([' ']),
	choice: new Set(['ArrowDown', 'ArrowUp', ' ']),
	slider: new Set(['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End'])
};

/** What each type of input is, by its `type` as the browser reads it; any other is typed in on one line. */
const INPUT_HOLDERS: ReadonlyMap<string, KeyHolder> = new Map<string, KeyHolder>([
	['checkbox', 'pressed'],
	['button', 'pressed'],
	['submit', 'pressed'],
	['reset', 'pressed'],
	['image', 'pressed'],
	['file', 'pressed'],
	['color', 'pressed'],
	['radio', 'choice'],
	['date', 'choice'],
	['time', 'choice'],
	['datetime-local', 'choice'],
	['month', 'choice'],
	['week', 'choice'],
	['range', 'slider']
]);

/**
 * What a key pressed on `target`, the element the keyboard is in, was pressed
 * in. Only that element keeps the key, never one it is in: Space on something
 * focusable inside a button presses nothing and scrolls the page.
 */
export function keyHolderOf(target: EventTarget | null): KeyHolder {
	if (!(target instanceof HTMLElement)) return 'page';
	// On macOS, Chromium lets Home, End and the page keys scroll the
	// page outside a scrollable editor or list. Like a radio button, a
	// single-line field there keeps only the arrows and Space.
	if (navigator.platform.startsWith('Mac')) {
		if (target instanceof HTMLInputElement) return INPUT_HOLDERS.get(target.type) ?? 'choice';
		if (target instanceof HTMLSelectElement && !target.multiple && target.size <= 1)
			return 'choice';
		if (
			(target.isContentEditable || target instanceof HTMLTextAreaElement) &&
			target.scrollHeight <= target.clientHeight
		)
			return 'choice';
	}
	if (target.isContentEditable) return 'field';
	if (target instanceof HTMLInputElement) return INPUT_HOLDERS.get(target.type) ?? 'line';
	if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return 'field';
	if (target instanceof HTMLButtonElement || target.localName === 'summary') return 'pressed';
	return 'page';
}

/**
 * Whether a key the reader pressed in `holder` may scroll the page: one the
 * browser scrolls with that what it was pressed in does not keep, or Tab,
 * with Shift or without, wherever it is pressed, since the browser scrolls
 * to what it moves the keyboard to. Space on a file's tick box ticks it, so
 * a scroll that comes after is the page's. (The page may still take a key
 * for itself, which the event says once its listeners have run.)
 */
export function keyMayScroll(key: string, holder: KeyHolder): boolean {
	return key === 'Tab' || (SCROLLING_KEYS.has(key) && !KEPT[holder].has(key));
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
