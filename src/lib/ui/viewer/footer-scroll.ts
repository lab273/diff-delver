/**
 * Bringing something into view inside the draft's footer (`OverallReview.svelte`),
 * whose body scrolls within itself: only that body is scrolled, never the
 * page, which keeps clear of the footer with its scroll padding and would
 * otherwise move the diff behind it.
 */
import { boxOf, elementsOf, reveal, type Revealed } from './page-reveal.ts';
import { keyHolderOf, keyMayScroll, whenReaderMoves } from './reader-input.ts';

/** The attribute that marks the footer's scrolling body. */
export const FOOTER_BODY = 'data-footer-body';

/** The top and foot, in the window's terms, of what can be seen of `body`: not what an on-screen keyboard covers. */
function seenOf(body: Element): { top: number; bottom: number } {
	const view = body.getBoundingClientRect();
	const visual = window.visualViewport;
	if (visual === null) return { top: view.top, bottom: view.bottom };
	return {
		top: Math.max(view.top, visual.offsetTop),
		bottom: Math.min(view.bottom, visual.offsetTop + visual.height)
	};
}

/**
 * Scrolls the footer's body so what is shown is in it, one element or several
 * as one, as little as it takes, its top first when it is taller than the
 * body. Outside the footer, as the page brings things into view
 * (`page-reveal.ts`), within a scroller of its own, such as the file reader's,
 * where it is in one.
 */
export function revealInFooter(shown: Revealed): void {
	const elements = elementsOf(shown).filter((element) => element.isConnected);
	const first = elements[0];
	if (first === undefined) return;
	const body = first.closest(`[${FOOTER_BODY}]`);
	if (!(body instanceof HTMLElement)) {
		reveal(elements);
		return;
	}
	const box = boxOf(elements);
	const view = seenOf(body);
	// None of the body can be seen, so no scroll of it brings anything into view.
	if (view.bottom <= view.top) return;
	if (box.bottom > view.bottom) {
		body.scrollTop += Math.min(box.bottom - view.bottom, box.top - view.top);
	} else if (box.top < view.top) {
		body.scrollTop -= view.top - box.top;
	}
}

/**
 * Whether `element` is wholly where the reader can see it: within the visual
 * viewport; in an open dialog, such as the file reader, within each box
 * around it there that clips what it holds, up to the dialog, as its own
 * scroller; elsewhere clear of the bars and the dock the page's scroll padding
 * keeps clear of; and within the footer's body when it is in it.
 */
function whollySeen(element: Element): boolean {
	const box = element.getBoundingClientRect();
	let top = 0;
	let bottom = window.innerHeight;
	const visual = window.visualViewport;
	if (visual !== null) {
		top = Math.max(top, visual.offsetTop);
		bottom = Math.min(bottom, visual.offsetTop + visual.height);
	}
	const dialog = element.closest('dialog');
	if (dialog?.open === true) {
		for (let at = element.parentElement; at !== null; at = at.parentElement) {
			if (getComputedStyle(at).overflowY !== 'visible') {
				const clip = at.getBoundingClientRect();
				top = Math.max(top, clip.top);
				bottom = Math.min(bottom, clip.bottom);
			}
			if (at === dialog) break;
		}
	} else {
		const style = getComputedStyle(document.documentElement);
		top = Math.max(top, parseFloat(style.scrollPaddingTop) || 0);
		bottom = Math.min(bottom, window.innerHeight - (parseFloat(style.scrollPaddingBottom) || 0));
	}
	const body = element.closest(`[${FOOTER_BODY}]`);
	if (body !== null) {
		const seen = seenOf(body);
		top = Math.max(top, seen.top);
		bottom = Math.min(bottom, seen.bottom);
	}
	return box.top >= top - 1 && box.bottom <= bottom + 1;
}

/**
 * An action for a box's field, such as a comment's: while the field has the
 * keyboard, each time the visual viewport grows shorter, as when a phone's
 * on-screen keyboard opens after the field took the keyboard, the box is
 * brought into view again with `revealInFooter`, the elements `shown` gives
 * as one (the start of the first where they cannot all be seen), unless they
 * are all seen already. The browser itself brings only the field into view, which can
 * leave the box's Save under the on-screen keyboard.
 *
 * It stops, until the field takes the keyboard again or is tapped or clicked,
 * when the field loses it, when the box goes, and once the reader moves the
 * page themselves (a wheel, a touch, a press, or a key that scrolls the page
 * and the field does not keep), so it never takes the page back from them. A
 * tap on the field that already has the keyboard, as a phone's reader makes to
 * bring back an on-screen keyboard they put away, starts it again: its touch
 * stopped it, and its click shows it was a tap that moved nothing.
 */
export function revealAsKeyboardOpens(
	field: HTMLElement,
	shown: () => readonly Element[]
): { update(next: () => readonly Element[]): void; destroy(): void } {
	let elements = shown;
	let stop: (() => void) | undefined;

	const start = (): void => {
		stop?.();
		const visual = window.visualViewport;
		if (visual === null) return;
		let height = visual.height;
		const resized = (): void => {
			if (!field.isConnected || document.activeElement !== field) {
				stop?.();
				return;
			}
			const shrank = visual.height < height;
			height = visual.height;
			if (!shrank) return;
			const all = elements().filter((element) => element.isConnected);
			if (all.length === 0 || all.every(whollySeen)) return;
			revealInFooter(all);
		};
		visual.addEventListener('resize', resized);
		const stopReader = whenReaderMoves(
			window,
			() => stop?.(),
			(input) =>
				!(input instanceof KeyboardEvent) || keyMayScroll(input.key, keyHolderOf(input.target))
		);
		stop = () => {
			visual.removeEventListener('resize', resized);
			stopReader();
			stop = undefined;
		};
	};
	const ended = (): void => stop?.();

	field.addEventListener('focus', start);
	field.addEventListener('click', start);
	field.addEventListener('blur', ended);
	if (document.activeElement === field) start();
	return {
		update(next) {
			elements = next;
		},
		destroy() {
			field.removeEventListener('focus', start);
			field.removeEventListener('click', start);
			field.removeEventListener('blur', ended);
			stop?.();
		}
	};
}
