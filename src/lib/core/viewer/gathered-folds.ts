/**
 * Folds next to each other made one row (DESIGN 4.3): what lies between two
 * runs of a part's own lines, or above its first or below its last, is at
 * most one row, which says how many lines it holds, how many of them are
 * changed and where those are shown. Opening it shows what it holds, each
 * fold and each row of unchanged lines as it would be on its own.
 *
 * - A run of blocks that are not the part's own (`hunk`) is gathered when it
 *   holds two blocks or more and at least one of them holds another place's
 *   changes (`elsewhere`). One fold alone is already one row, and unchanged
 *   lines alone stay the row of unchanged lines (8.3).
 * - Its lines are every line it holds: those hidden, numbered on one side,
 *   and each line of its folds; its changed lines are its folds' changes.
 * - Its places are its folds', each once, in the order they come.
 * - Its heading is the enclosing function of the part's own lines below it,
 *   when they start their hunk and none of their unchanged lines before
 *   their first change would be a function's heading itself, so the function
 *   said beside the lines while the row is shut is the one that encloses
 *   them. Otherwise it says none.
 *
 * It reads the blocks the page draws as they come, so the daemon's blocks,
 * and what a search reads of them, are the same whether a row is shut or
 * open: a match on a folded line opens its fold, and so the row around it.
 */
import { isFunctionLine } from '../diff/function-line.ts';
import { NO_LINE_TEXT, type LineText } from '../line-text.tiny.ts';

/** What gathering reads of a line. */
type Line = { readonly kind: 'context' | 'added' | 'deleted' };

/** What gathering reads of a part's block, as the core and the page both hold it. */
export type FoldableBlock<P, L extends Line> =
	| { readonly kind: 'hidden'; readonly old: { readonly first: number; readonly last: number } }
	| { readonly kind: 'hunk'; readonly heading: LineText; readonly lines: readonly L[] }
	| {
			readonly kind: 'elsewhere';
			readonly heading: LineText;
			readonly within: boolean;
			readonly places: readonly P[];
			readonly lines: readonly { readonly kind: 'context' | 'added' | 'deleted' }[];
	  };

/** Blocks `first` to `last` of a part, gathered into one row. */
export interface GatheredFolds<P> {
	readonly first: number;
	readonly last: number;
	/** How many lines it holds. */
	readonly lines: number;
	/** How many of them are changed, all of them another place's. */
	readonly changed: number;
	/** Where its changes are shown, each once, in the order they come. */
	readonly places: readonly P[];
	/** The enclosing function of the part's own lines below it; empty when none is said. */
	readonly heading: LineText;
}

function linesOf<P, L extends Line>(block: FoldableBlock<P, L>): number {
	switch (block.kind) {
		case 'hidden':
			return block.old.last - block.old.first + 1;
		case 'hunk':
			return 0;
		case 'elsewhere':
			return block.lines.length;
	}
}

/**
 * The enclosing function of a block of the part's own lines: its hunk's
 * heading, when the block starts its hunk and no unchanged line of it before
 * its first change would be a heading itself.
 */
function headingOf<L extends Line>(
	block: Extract<FoldableBlock<unknown, L>, { kind: 'hunk' }>,
	textOf: (line: L) => LineText
): LineText {
	if (block.heading === '') return NO_LINE_TEXT;
	for (const line of block.lines) {
		if (line.kind !== 'context') break;
		if (isFunctionLine(textOf(line))) return NO_LINE_TEXT;
	}
	return block.heading;
}

/** One run of blocks that are not the part's own, `first` to `last`, as one row. */
function gathered<P, L extends Line>(
	blocks: readonly FoldableBlock<P, L>[],
	first: number,
	last: number,
	placeKey: (place: P) => string,
	textOf: (line: L) => LineText
): GatheredFolds<P> {
	const run = blocks.slice(first, last + 1);
	const places = new Map<string, P>();
	let lines = 0;
	let changed = 0;
	for (const block of run) {
		lines += linesOf(block);
		if (block.kind !== 'elsewhere') continue;
		changed += block.lines.filter((l) => l.kind !== 'context').length;
		for (const place of block.places) {
			const key = placeKey(place);
			if (!places.has(key)) places.set(key, place);
		}
	}
	const below = blocks[last + 1];
	const heading = below?.kind === 'hunk' ? headingOf(below, textOf) : NO_LINE_TEXT;
	return { first, last, lines, changed, places: [...places.values()], heading };
}

/**
 * The rows of a part's blocks that gather folds next to each other, in order;
 * `textOf` reads a line's text, as the core or the page holds it.
 */
export function gatherFolds<P, L extends Line>(
	blocks: readonly FoldableBlock<P, L>[],
	placeKey: (place: P) => string,
	textOf: (line: L) => LineText
): readonly GatheredFolds<P>[] {
	const out: GatheredFolds<P>[] = [];
	for (let i = 0; i < blocks.length;) {
		if (blocks[i]?.kind === 'hunk') {
			i += 1;
			continue;
		}
		let end = i;
		while (end + 1 < blocks.length && blocks[end + 1]?.kind !== 'hunk') end += 1;
		const folds = blocks.slice(i, end + 1).some((b) => b.kind === 'elsewhere');
		if (end > i && folds) out.push(gathered(blocks, i, end, placeKey, textOf));
		i = end + 1;
	}
	return out;
}

/**
 * For each of a part's `count` blocks, the index in `rows` of the gathered
 * row that holds it, if any: made once, so the page draws each block in time
 * that does not grow with the number of rows.
 */
export function blockRows<P>(
	rows: readonly GatheredFolds<P>[],
	count: number
): readonly (number | undefined)[] {
	const out: (number | undefined)[] = Array.from({ length: count }, () => undefined);
	for (const [r, row] of rows.entries()) for (let b = row.first; b <= row.last; b += 1) out[b] = r;
	return out;
}
