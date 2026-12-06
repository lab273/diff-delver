/**
 * A Markdown file's rich diff (DESIGN 8.4): the blocks of the side after the
 * change, each marked by the diff's lines, with each block the change removed
 * whole drawn where it was.
 *
 * The diff's lines say which lines of each side changed; the lines that did
 * not change are the same text on both sides, in the same order, so the n-th
 * unchanged line before is the n-th unchanged line after. That pairing places
 * a removed block after the line it followed, and finds, for a block of the
 * side before that lost some lines, the block after that it became.
 *
 * A block removed whole where a block of the same kind was added, a
 * paragraph rewritten or a heading renamed, is the block it became, which is
 * drawn marked added, and not drawn itself.
 *
 * Blank lines change nothing a reader sees, so they mark no block: a block
 * is removed when every line of it with something on it was deleted, and a
 * block is marked added when a line with something on it was added.
 */
import type { Side } from '../side.tiny.ts';
import type { MarkdownBlock } from './blocks.ts';

/** One side of the file: its lines, its blocks and which of its lines the diff changed. */
export interface MarkdownSide {
	readonly lines: readonly string[];
	readonly blocks: readonly MarkdownBlock[];
	/** A line the diff deletes, on the side before, or adds, on the side after. */
	readonly changed: (line: number) => boolean;
}

/**
 * How a block drawn is marked: not at all; with a line added; with lines of
 * it removed and none added; or removed whole, from the side before.
 */
export type BlockMark = 'none' | 'added' | 'lines-removed' | 'removed';

export interface RichBlock {
	/** The side whose lines it was written on: before, only for a block removed. */
	readonly side: Side;
	readonly block: MarkdownBlock;
	readonly mark: BlockMark;
}

function blank(side: MarkdownSide, line: number): boolean {
	return (side.lines[line - 1] ?? '').trim() === '';
}

/** The lines of a block with something on them. */
function written(side: MarkdownSide, block: MarkdownBlock): number[] {
	const lines: number[] = [];
	for (let line: number = block.first; line <= block.last; line += 1) {
		if (!blank(side, line)) lines.push(line);
	}
	return lines;
}

function unchangedLines(side: MarkdownSide): number[] {
	const lines: number[] = [];
	for (let line = 1; line <= side.lines.length; line += 1) {
		if (!side.changed(line)) lines.push(line);
	}
	return lines;
}

/** How many of the sorted numbers are below the one given. */
function countBelow(sorted: readonly number[], value: number): number {
	let low = 0;
	let high = sorted.length;
	while (low < high) {
		const middle = low + Math.floor((high - low) / 2);
		if ((sorted[middle] ?? 0) < value) low = middle + 1;
		else high = middle;
	}
	return low;
}

/** The block of the side that holds the line, if one does. */
function blockAt(blocks: readonly MarkdownBlock[], line: number): number | undefined {
	const at = blocks.findIndex((block) => block.first <= line && line <= block.last);
	return at < 0 ? undefined : at;
}

/**
 * The blocks to draw, in order, from the side before and the side after;
 * either is missing for a file added or deleted. A file added is drawn whole
 * with no marks, since all of it is new; a file deleted is drawn whole as
 * removed.
 */
export function richDiff(
	before: MarkdownSide | undefined,
	after: MarkdownSide | undefined
): readonly RichBlock[] {
	if (after === undefined) {
		return (before?.blocks ?? []).map((block) => ({ side: 'old', block, mark: 'removed' }));
	}
	if (before === undefined) {
		return after.blocks.map((block) => ({ side: 'new', block, mark: 'none' }));
	}
	const oldKept = unchangedLines(before);
	const newKept = unchangedLines(after);
	/** The line after the change that the n-th unchanged line before is, counting from 1. */
	const pairedLine = (count: number): number => (count === 0 ? 0 : (newKept[count - 1] ?? 0));

	const marks: BlockMark[] = after.blocks.map((block) =>
		written(after, block).some((line) => after.changed(line)) ? 'added' : 'none'
	);
	/** Each removed block, by the line after the change it follows (0 for the top). */
	const removed: { readonly after: number; readonly block: MarkdownBlock }[] = [];
	for (const block of before.blocks) {
		const lines = written(before, block);
		const deleted = lines.filter((line) => before.changed(line));
		if (deleted.length === 0) continue;
		if (deleted.length === lines.length) {
			removed.push({ after: pairedLine(countBelow(oldKept, block.first)), block });
			continue;
		}
		// Some of its lines are left: the block after that holds the first of them is what it became.
		const kept = lines.find((line) => !before.changed(line));
		if (kept === undefined) continue;
		const at = blockAt(after.blocks, pairedLine(countBelow(oldKept, kept) + 1));
		if (at !== undefined && marks[at] === 'none') marks[at] = 'lines-removed';
	}

	const replaced = replacements(after, marks, removed);
	const drawn: RichBlock[] = [];
	let next = 0;
	after.blocks.forEach((block, at) => {
		while (next < removed.length && (removed[next]?.after ?? 0) < block.first) {
			const gone = removed[next];
			if (gone !== undefined && !replaced.has(gone.block))
				drawn.push({ side: 'old', block: gone.block, mark: 'removed' });
			next += 1;
		}
		drawn.push({ side: 'new', block, mark: marks[at] ?? 'none' });
	});
	for (const gone of removed.slice(next)) {
		if (!replaced.has(gone.block)) drawn.push({ side: 'old', block: gone.block, mark: 'removed' });
	}
	return drawn;
}

/** What kind of block it is, to tell a block rewritten from one put in another's place. */
function kindOf(block: MarkdownBlock): string {
	const token = block.tokens[0];
	if (token === undefined) return '';
	const depth: unknown = token.type === 'heading' ? token['depth'] : undefined;
	return typeof depth === 'number' ? `heading ${String(depth)}` : token.type;
}

/**
 * The removed blocks that became added blocks of the same kind: among the
 * blocks removed after the same line, in order, each takes the next of the
 * added blocks that follow that line with nothing unchanged between them.
 */
function replacements(
	after: MarkdownSide,
	marks: readonly BlockMark[],
	removed: readonly { readonly after: number; readonly block: MarkdownBlock }[]
): ReadonlySet<MarkdownBlock> {
	const replaced = new Set<MarkdownBlock>();
	let at = 0;
	while (at < removed.length) {
		const line = removed[at]?.after ?? 0;
		const group: MarkdownBlock[] = [];
		while (at < removed.length && removed[at]?.after === line) {
			const gone = removed[at];
			if (gone !== undefined) group.push(gone.block);
			at += 1;
		}
		const candidates: MarkdownBlock[] = [];
		let end = line;
		for (const [index, block] of after.blocks.entries()) {
			if (block.first <= line) continue;
			if (marks[index] !== 'added') break;
			let onlyNew = true;
			for (let between = end + 1; between < block.first; between += 1) {
				if (!after.changed(between) && !blank(after, between)) onlyNew = false;
			}
			if (!onlyNew) break;
			candidates.push(block);
			end = block.last;
		}
		let next = 0;
		for (const block of group) {
			const candidate = candidates[next];
			if (candidate !== undefined && kindOf(candidate) === kindOf(block)) {
				replaced.add(block);
				next += 1;
			}
		}
	}
	return replaced;
}
