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
 * before it has, the browser's own nearest scrolling stands in.
 */

/** Where an element is brought to: as little as it takes, its start at the top, or its end at the foot. */
export type RevealBlock = 'nearest' | 'start' | 'end';

export type Reveal = (element: Element, block?: RevealBlock) => void;

let given: Reveal | undefined;

/** Makes `reveal` the way things are brought into view, until the function returned is called. */
export function useReveal(reveal: Reveal): () => void {
	given = reveal;
	return () => {
		if (given === reveal) given = undefined;
	};
}

/** Brings `element` into view as the page does, or as the browser does where no page has said how. */
export function reveal(element: Element, block: RevealBlock = 'nearest'): void {
	if (given === undefined) element.scrollIntoView({ block });
	else given(element, block);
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
