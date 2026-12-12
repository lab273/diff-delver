/**
 * Bringing into view what the page opened, saved or showed (DESIGN 8.2), as a
 * move the page makes on its own: through its mover (`page-mover.ts`), so the
 * bar draws in when the move goes down the page, and what is brought into view
 * clears the bar at the height it has then, the search and the dock. The
 * browser's own `scrollIntoView` keeps clear of the room the page keeps for
 * the full bar, and is no move of the page's: the bar stayed as it was, over
 * what it brought into view.
 *
 * A Delve's page gives the way it reveals (`useReveal`); anywhere else, or
 * before it has, the browser's own nearest scrolling stands in. What is in a
 * scroller of its own, such as the file reader's dialog, is brought into view
 * within it by the browser, never by moving the page behind.
 *
 * Several elements are brought into view as one, from the first's start to
 * the last's end, its start first when it is taller than the room: one move,
 * since a second would stop the first where it was.
 */

/** Where an element is brought to: as little as it takes, its start at the top, or its end at the foot. */
export type RevealBlock = 'nearest' | 'start' | 'end';

/** What is brought into view: one element, or several as one, in the order they read. */
export type Revealed = Element | readonly Element[];

export type Reveal = (shown: Revealed, block?: RevealBlock) => void;

let given: Reveal | undefined;

/** Makes `reveal` the way things are brought into view, until the function returned is called. */
export function useReveal(reveal: Reveal): () => void {
	given = reveal;
	return () => {
		if (given === reveal) given = undefined;
	};
}

/** The elements of what is brought into view, in order. */
export function elementsOf(shown: Revealed): readonly Element[] {
	return shown instanceof Element ? [shown] : shown;
}

/**
 * Whether `element` is in a scroller other than the page's: an open dialog,
 * such as the file reader, whose body scrolls within it. (The draft's footer,
 * the page's other scroller, is scrolled by `revealInFooter`. A wide code
 * column, which scrolls sideways, is not told apart by its style from one that
 * scrolls up and down, so style is not asked.)
 */
export function inScrollerOfItsOwn(element: Element): boolean {
	const dialog = element.closest('dialog');
	return dialog !== null && dialog.open;
}

/** Brings what is shown into view as the page does, or as the browser does where no page has said how or it is in a scroller of its own. */
export function reveal(shown: Revealed, block: RevealBlock = 'nearest'): void {
	const elements = elementsOf(shown).filter((element) => element.isConnected);
	const first = elements[0];
	if (first === undefined) return;
	if (given === undefined || elements.some(inScrollerOfItsOwn)) {
		// The browser's own, at once: the end first, then the start, which wins when it is too tall.
		const last = elements[elements.length - 1];
		if (last !== undefined && last !== first) last.scrollIntoView({ block: 'nearest' });
		first.scrollIntoView({ block });
	} else {
		given(elements, block);
	}
}

/** The box, in the window's terms, from the start of the first of `elements` to the end of the last. */
export function boxOf(elements: readonly Element[]): { top: number; bottom: number } {
	let top = Infinity;
	let bottom = -Infinity;
	for (const element of elements) {
		const box = element.getBoundingClientRect();
		top = Math.min(top, box.top);
		bottom = Math.max(bottom, box.bottom);
	}
	return { top, bottom };
}

/**
 * How far the window scrolls to bring a box into the room between `top` and
 * `bottom`, both in the window's terms: as little as it takes, as the browser's
 * `nearest` does, for `nearest`; its start at the top for
 * `start`; its end at the foot, or its start at the top when taller, for `end`.
 */
export function revealBy(
	box: { readonly top: number; readonly bottom: number },
	top: number,
	bottom: number,
	block: RevealBlock
): number {
	const toStart = box.top - top;
	const toEnd = box.bottom - bottom;
	const taller = box.bottom - box.top > bottom - top;
	switch (block) {
		case 'start':
			return toStart;
		case 'end':
			return taller ? toStart : toEnd;
		case 'nearest':
			// Wholly in the room, or over all of it: it stays. Else the nearer edge comes in, the
			// start of what is taller than the room when it is below.
			if ((toStart >= 0 && toEnd <= 0) || (toStart < 0 && toEnd > 0)) return 0;
			if (toStart < 0) return taller ? toEnd : toStart;
			return taller ? toStart : toEnd;
	}
}
