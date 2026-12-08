/**
 * The arithmetic of keeping the reader's place on a Delve's page, without the
 * page: where a scroll may go, and where a part is put back once its lines
 * have come.
 */

/**
 * The window's scroll that is `to`, as far as the page goes: never above its
 * top, nor past where its end meets the window's foot.
 */
export function scrollWithin(to: number, pageHeight: number, windowHeight: number): number {
	return Math.max(0, Math.min(to, pageHeight - windowHeight));
}

/**
 * How far down the window a part is put back, once its lines have come, that
 * was `top` pixels down it before: the same offset, unless the part would
 * then be wholly above the screen; a large part (`showLarge`), or one shorter
 * now, keeps its end in reach.
 */
export function restoredOffset(
	top: number,
	height: number,
	windowHeight: number,
	showLarge: boolean
): number {
	const exact = !showLarge && height + top > 0;
	return exact ? top : Math.max(top, Math.min(0, windowHeight - height));
}

/**
 * Why the page cannot go back to a place in the file `name`: the filters hide
 * every part of it (`inDiff`), or the diff no longer has it.
 */
export function cannotReturnWords(name: string, inDiff: boolean): string {
	return inDiff
		? `The filters hide ${name}. Show everything to return to it.`
		: `${name} is no longer in this diff. Bookmark another spot to replace it.`;
}
