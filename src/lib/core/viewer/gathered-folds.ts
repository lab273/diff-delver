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
 *   when they start their hunk or a fold in it started it, so the function
 *   is said beside the lines it encloses while the row is shut.
 *
 * It reads the blocks the page draws as they come, so the daemon's blocks,
 * and what a search reads of them, are the same whether a row is shut or
 * open: a match on a folded line opens its fold, and so the row around it.
 */
import { NO_LINE_TEXT, type LineText } from '../line-text.tiny.ts';

/** What gathering reads of a part's block, as the core and the page both hold it. */
export type FoldableBlock<P> =
	| { readonly kind: 'hidden'; readonly old: { readonly first: number; readonly last: number } }
	| { readonly kind: 'hunk'; readonly heading: LineText }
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

function linesOf<P>(block: FoldableBlock<P>): number {
	switch (block.kind) {
		case 'hidden':
			return block.old.last - block.old.first + 1;
		case 'hunk':
			return 0;
		case 'elsewhere':
			return block.lines.length;
	}
}

/** One run of blocks that are not the part's own, `first` to `last`, as one row. */
function gathered<P>(
	blocks: readonly FoldableBlock<P>[],
	first: number,
	last: number,
	placeKey: (place: P) => string
): GatheredFolds<P> {
	const run = blocks.slice(first, last + 1);
	const places = new Map<string, P>();
	let lines = 0;
	let changed = 0;
	let foldHeading: LineText = NO_LINE_TEXT;
	for (const block of run) {
		lines += linesOf(block);
		if (block.kind !== 'elsewhere') continue;
		changed += block.lines.filter((l) => l.kind !== 'context').length;
		for (const place of block.places) {
			const key = placeKey(place);
			if (!places.has(key)) places.set(key, place);
		}
		// Only the first block of a hunk of the part's own says its function, and only a
		// fold within one, so the last such is of the hunk of the own lines below.
		if (block.within && block.heading !== '') foldHeading = block.heading;
	}
	const below = blocks[last + 1];
	const heading = below?.kind === 'hunk' && below.heading !== '' ? below.heading : foldHeading;
	return { first, last, lines, changed, places: [...places.values()], heading };
}

/** The rows of a part's blocks that gather folds next to each other, in order. */
export function gatherFolds<P>(
	blocks: readonly FoldableBlock<P>[],
	placeKey: (place: P) => string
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
		if (end > i && folds) out.push(gathered(blocks, i, end, placeKey));
		i = end + 1;
	}
	return out;
}

/** The gathered row that holds block `index`, if any. */
export function gatheredAt<P>(
	rows: readonly GatheredFolds<P>[],
	index: number
): GatheredFolds<P> | undefined {
	return rows.find((row) => row.first <= index && index <= row.last);
}
