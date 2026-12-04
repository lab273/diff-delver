/**
 * What the page says of changes it hides because they only change white space
 * (`core/viewer/white-space.ts`): how many of a part's own changes are hidden,
 * which the part says above its lines, and the same count for a hunk drawn
 * wholly as unchanged lines, which the hunk says in their place. Changes of
 * another group, drawn muted in the part, are not this part's, so neither
 * counts them; nor, in the changes since a review, does either count a line
 * that is no change of this version (`nothingToTick`), such as one put back
 * as it was.
 */
import type { ShownLineView } from '#lib/api/schemas.ts';
import type { Quieted } from '#lib/core/viewer/white-space.ts';

/** Whether a line is drawn marked "=", put back as it was before these changes (DESIGN 6.5). */
export function isPutBackDrawn(line: ShownLineView): boolean {
	return (
		line.kind === 'added' && line.home.kind === 'here' && line.home.nothingToTick === 'put-back'
	);
}

/** Whether a line is one of the part's own changes, with something to tick. */
function ownChange(line: ShownLineView): boolean {
	return (
		line.kind !== 'context' && line.home.kind === 'here' && line.home.nothingToTick === undefined
	);
}

/** How many of a part's own changes the lines drawn show as unchanged lines. */
export function hiddenIn(drawn: readonly Quieted<ShownLineView>[]): number {
	let hidden = 0;
	for (const d of drawn) {
		if (d.kind !== 'quiet') continue;
		if (ownChange(d.removed)) hidden += 1;
		if (ownChange(d.added)) hidden += 1;
	}
	return hidden;
}

/**
 * For a hunk whose every change is hidden and at least one of them this
 * part's, how many of the part's own changes it hides, said in place of its
 * lines; undefined when the hunk is drawn as it is. A hunk with a line marked
 * "=" is always drawn, since the part says where that mark is.
 */
export function wholeHunkHidden(drawn: readonly Quieted<ShownLineView>[]): number | undefined {
	if (drawn.some((d) => d.kind === 'line' && d.line.kind !== 'context')) return undefined;
	if (drawn.some((d) => d.kind === 'quiet' && isPutBackDrawn(d.added))) return undefined;
	const hidden = hiddenIn(drawn);
	return hidden > 0 ? hidden : undefined;
}
