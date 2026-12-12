/**
 * Whether a Delve's bar is full or compact (DESIGN 8.2). It is full at the top
 * of the page and whenever the reader scrolls up, and draws in to one line once
 * the reader scrolls down past it. A move the page makes on its own draws it in
 * when it goes down the page and leaves it as it is otherwise; the page's other
 * scrolling, such as keeping the reader's place, changes nothing.
 *
 * The reader's scrolling is told from the page's by what came before it
 * (`reader-input.ts` has the same rule): a wheel, a touch, a press on the
 * scroll bar, or a key that scrolls and that the page did not take for itself.
 * A scroll that starts just after such input is the reader's until it ends
 * (`scrollend`), as a wheel's or a flick's goes on for a while; a scroll the
 * page makes later, as when it keeps the reader's place, is the page's. A
 * touch that ends in a click was a tap, which scrolls nothing itself, so a
 * scroll after it is the page's, however soon, as when the page brings into
 * view a box the tap opened: the browser clicks only for a touch that did not
 * scroll. While a finger is on the screen, its drag is the reader's, even
 * after a fling it stopped has ended.
 *
 * `tests/browser/delve-bar.spec.ts` checks it in the browser.
 */

import { InputMoment, keyHolderOf, keyMayScroll } from './reader-input.ts';

/** Who moved the page: the reader, the page on its own, or the page keeping the reader's place. */
export type Mover = 'reader' | 'page' | 'kept';

/**
 * Whether the bar is compact after the page scrolled from `from` to `to`:
 * `past` is where the reader has scrolled past the full bar.
 */
export function compactAfter(
	compact: boolean,
	from: number,
	to: number,
	past: number,
	by: Mover
): boolean {
	if (to < past) return false;
	if (by === 'kept') return compact;
	if (to > from) return true;
	if (by === 'reader' && to < from) return false;
	return compact;
}

export class BarFold {
	compact = $state(false);
	/** Where the reader has scrolled past the full bar: its height, which the bar keeps here. */
	past = 0;
	/** Whether a move the page makes on its own is easing: its frames change nothing. */
	readonly #pageMoving: () => boolean;
	/** Told at once when a move the page makes changes the bar, before the move goes anywhere. */
	#changed: (() => void) | undefined;

	constructor(pageMoving: () => boolean) {
		this.#pageMoving = pageMoving;
	}

	/** Opens the bar out, as when the keyboard is in it. */
	open(): void {
		this.compact = false;
	}

	/**
	 * A move the page makes on its own, from `from` to `to`, as it starts. When
	 * it changes the bar, the bar is measured at once, so where the move goes is
	 * worked out against what stays at the top once it has.
	 */
	pageMoves(from: number, to: number): void {
		const compact = compactAfter(this.compact, from, to, this.past, 'page');
		if (compact === this.compact) return;
		this.compact = compact;
		this.#changed?.();
	}

	/** Tells `changed` when a move the page makes changes the bar, until the function returned is called. */
	onChange(changed: () => void): () => void {
		this.#changed = changed;
		return () => {
			if (this.#changed === changed) this.#changed = undefined;
		};
	}

	/** Follows the window's scrolling until the function returned is called. */
	watch(win: Window): () => void {
		let last = win.scrollY;
		/** The reader's input that may start a scroll, and when; a touch, until a click shows it was a tap; a key, until the page is known not to take it, and where the window was. */
		let asked:
			| { readonly at: InputMoment; readonly touch?: true }
			| { readonly at: InputMoment; readonly key: KeyboardEvent; readonly y: number }
			| undefined;
		/** Whether the reader's own scroll is under way: until it ends, every frame of it is theirs. */
		let theirs = false;
		let held = false;
		/** Whether a finger is on the screen, which a fling's end, while a new touch is down, does not change. */
		let touching = false;
		const options = { capture: true, passive: true } as const;
		const ask = (): void => {
			asked = { at: new InputMoment(win) };
		};
		// A touch's end goes to what it began on, even once that is taken off the page, where the
		// window no longer hears it; so it is heard there too.
		let touchedAt: GlobalEventHandlers[] = [];
		const touched = (event: TouchEvent): void => {
			touching = true;
			held = true;
			asked = { at: new InputMoment(win), touch: true };
			const target = event.target;
			if (
				(target instanceof HTMLElement || target instanceof SVGElement) &&
				!touchedAt.includes(target)
			) {
				const heard: GlobalEventHandlers = target;
				touchedAt = [...touchedAt, heard];
				heard.addEventListener('touchend', lifted, options);
				heard.addEventListener('touchcancel', lifted, options);
			}
		};
		const forgetTargets = (): void => {
			for (const target of touchedAt) {
				target.removeEventListener('touchend', lifted, options);
				target.removeEventListener('touchcancel', lifted, options);
			}
			touchedAt = [];
		};
		const tapped = (): void => {
			if (asked !== undefined && 'touch' in asked) asked = undefined;
		};
		const pressed = (event: PointerEvent): void => {
			// A press on the scroll bar lands on the root element, outside its client area.
			const root = win.document.documentElement;
			if (event.target === root && event.clientX >= root.clientWidth) {
				held = true;
				ask();
			}
		};
		// A touch's pointer is cancelled as soon as its drag starts to pan the page, with the finger
		// still down, so only the touch's own end lets go of it.
		const released = (event: PointerEvent): void => {
			if (event.pointerType !== 'touch') held = false;
		};
		const lifted = (event: TouchEvent): void => {
			if (event.touches.length > 0) return;
			touching = false;
			held = false;
			forgetTargets();
		};
		// A touch whose end never comes, as when what it began on is taken off the page, is let go
		// of once the page is left.
		const left = (): void => {
			touching = false;
			held = false;
			forgetTargets();
		};
		const hidden = (): void => {
			if (win.document.visibilityState === 'hidden') left();
		};
		const keyed = (event: KeyboardEvent): void => {
			if (keyMayScroll(event.key, keyHolderOf(event.target)))
				asked = { at: new InputMoment(win), key: event, y: win.scrollY };
			// A key that scrolls nothing comes after the one before: a scroll that follows is not
			// that key's, as when Tab reached a button already on the screen and Enter pressed it.
			// What the earlier key did is settled first: a Tab whose scroll has moved the window,
			// with its event still to come in the same frame, was the reader's.
			else if (asked !== undefined && 'key' in asked) {
				if (win.scrollY !== asked.y && !asked.key.defaultPrevented && asked.at.scrollIsSoon()) {
					theirs = true;
				}
				asked = undefined;
			}
		};
		const scrolled = (): void => {
			const y = win.scrollY;
			// A move's frames: where it goes was weighed as it started.
			if (this.#pageMoving()) {
				theirs = false;
				last = y;
				return;
			}
			// Whether the page took the key is known only once its own listeners have run. A key's
			// scroll follows it, so a scroll that has not moved the window since the key is the page's,
			// made just before, its event come after: the key waits for the scroll it starts. (A wheel's
			// or a touch's scroll may come before their events, which the compositor does not wait for.)
			if (asked !== undefined && !('key' in asked && y === asked.y)) {
				const taken = 'key' in asked && asked.key.defaultPrevented;
				if (!taken && asked.at.scrollIsSoon()) theirs = true;
				asked = undefined;
			}
			const by = theirs || held ? 'reader' : 'kept';
			this.compact = compactAfter(this.compact, last, y, this.past, by);
			last = y;
		};
		// A drag of the scroll bar may end with no pointerup, so the scroll's end lets go too. A
		// finger still down holds on: a touch that stops a fling sees the fling's end, and then the
		// browser cancels its pointer as its drag starts to pan, and that drag is the reader's still.
		const ended = (): void => {
			theirs = false;
			held = touching;
		};
		win.addEventListener('wheel', ask, options);
		win.addEventListener('touchstart', touched, options);
		win.addEventListener('touchend', lifted, options);
		win.addEventListener('touchcancel', lifted, options);
		win.addEventListener('pointerdown', pressed, options);
		win.addEventListener('pointerup', released, options);
		win.addEventListener('pointercancel', released, options);
		win.addEventListener('keydown', keyed, options);
		win.addEventListener('click', tapped, options);
		win.addEventListener('scroll', scrolled, { passive: true });
		win.addEventListener('scrollend', ended, { passive: true });
		win.addEventListener('blur', left);
		win.addEventListener('pagehide', left);
		win.document.addEventListener('visibilitychange', hidden);
		return () => {
			win.removeEventListener('wheel', ask, options);
			win.removeEventListener('touchstart', touched, options);
			win.removeEventListener('touchend', lifted, options);
			win.removeEventListener('touchcancel', lifted, options);
			win.removeEventListener('pointerdown', pressed, options);
			win.removeEventListener('pointerup', released, options);
			win.removeEventListener('pointercancel', released, options);
			win.removeEventListener('keydown', keyed, options);
			win.removeEventListener('click', tapped, options);
			win.removeEventListener('scroll', scrolled);
			win.removeEventListener('scrollend', ended);
			win.removeEventListener('blur', left);
			win.removeEventListener('pagehide', left);
			win.document.removeEventListener('visibilitychange', hidden);
			forgetTargets();
		};
	}
}
