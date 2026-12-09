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
 * paragraph rewritten or a heading renamed, is paired with the block it
 * became, so the page can mark the words that changed in it and leave the
 * block removed out (`diff/word-diff.ts`), or, where it cannot, draw both. Of
 * the blocks added after the same line, it takes the next of its kind, or
 * one a little further on that shares clearly more of its words. A block
 * that lost some lines, such as a list with one item reworded, is paired
 * with what it was too, so what is on the lines it lost is on it. When
 * several blocks that each lost some lines go on in one block, as two
 * paragraphs joined, or two lists, it is paired with the first and stands
 * for the others too (`joined`): each is drawn as it, never on its own.
 *
 * Blank lines change nothing a reader sees, so they mark no block: a block
 * is removed when every line of it with something on it was deleted, or
 * when none of its lines left falls in a block after, as a line kept that
 * is a link definition after the change; and a block is marked added when
 * a line with something on it was added.
 */
import type { Side } from '../side.tiny.ts';
import type { MarkdownBlock } from './blocks.ts';
import { wordTokens } from '../diff/word-diff.ts';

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
	/**
	 * For a block after, the block before that it was: one removed whole, of
	 * the same kind, that it took the place of, or one that lost lines and is
	 * drawn as this one, of the same kind when this one also gained lines.
	 */
	readonly replaces?: MarkdownBlock;
	/**
	 * For a block after, the blocks before that lost lines and whose lines
	 * left go on in it, as when two paragraphs are joined, in order, but the
	 * one in `replaces`: all of them when none is of its kind and it gained
	 * lines, and then there is no such `replaces`. None is drawn on its own,
	 * so it stands for them all. Its words are never marked while there are
	 * any, compared with none of them nor with `replaces`, so a block removed
	 * whole that it took the place of is drawn on its own beside it.
	 */
	readonly joined?: readonly MarkdownBlock[];
	/** For a block removed, the block added that took its place. */
	readonly becomes?: MarkdownBlock;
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

/** The block of the side that holds the line, if one does: the blocks are in order of their lines. */
function blockAt(blocks: readonly MarkdownBlock[], line: number): number | undefined {
	let low = 0;
	let high = blocks.length;
	while (low < high) {
		const middle = low + Math.floor((high - low) / 2);
		if ((blocks[middle]?.first ?? 0) <= line) low = middle + 1;
		else high = middle;
	}
	const block = blocks[low - 1];
	return block !== undefined && line <= block.last ? low - 1 : undefined;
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
	/** For each block after, by its index, the blocks before that lost lines and go on in it, in order. */
	const lostInto = new Map<number, MarkdownBlock[]>();
	/** Each removed block, by the line after the change it follows (0 for the top). */
	const removed: { readonly after: number; readonly block: MarkdownBlock }[] = [];
	for (const block of before.blocks) {
		const lines = written(before, block);
		const deleted = lines.filter((line) => before.changed(line));
		if (deleted.length === 0) continue;
		// Some of its lines are left: the block after that holds the first of them that is in one is
		// what it became. With none in a block after, it is drawn as removed.
		let at: number | undefined;
		for (const line of lines) {
			if (before.changed(line)) continue;
			at = blockAt(after.blocks, pairedLine(countBelow(oldKept, line) + 1));
			if (at !== undefined) break;
		}
		if (at === undefined) {
			removed.push({ after: pairedLine(countBelow(oldKept, block.first)), block });
			continue;
		}
		if (marks[at] === 'none') marks[at] = 'lines-removed';
		const into = lostInto.get(at);
		if (into === undefined) lostInto.set(at, [block]);
		else into.push(block);
	}
	/** Each block after that is a block before that lost lines, with that block. */
	const changedFrom = new Map<MarkdownBlock, MarkdownBlock>();
	/** Each block after with the other blocks before that lost lines and go on in it. */
	const joined = new Map<MarkdownBlock, readonly MarkdownBlock[]>();
	for (const [at, blocks] of lostInto) {
		const became = after.blocks[at];
		if (became === undefined) continue;
		// It is drawn as the block it became: one that only lost lines, or, as a list with an item
		// reworded, one of its kind that also gained some, whose words can be marked.
		const was = blocks.find(
			(block) => marks[at] === 'lines-removed' || kindOf(became) === kindOf(block)
		);
		if (was !== undefined) changedFrom.set(became, was);
		const others = blocks.filter((block) => block !== was);
		if (others.length > 0) joined.set(became, others);
	}

	// A block that is a block before that lost lines stands for that one; no block removed takes it.
	const replaced = replacements(after, marks, removed, new Set(changedFrom.keys()));
	const replacedBy = new Map<MarkdownBlock, MarkdownBlock>(changedFrom);
	for (const [gone, became] of replaced) replacedBy.set(became, gone);
	const drawn: RichBlock[] = [];
	let next = 0;
	after.blocks.forEach((block, at) => {
		while (next < removed.length && (removed[next]?.after ?? 0) < block.first) {
			const gone = removed[next];
			if (gone !== undefined) drawn.push(removedItem(gone.block, replaced.get(gone.block)));
			next += 1;
		}
		const replacing = replacedBy.get(block);
		const others = joined.get(block);
		drawn.push({
			side: 'new',
			block,
			mark: marks[at] ?? 'none',
			...(replacing === undefined ? {} : { replaces: replacing }),
			...(others === undefined ? {} : { joined: others })
		});
	});
	for (const gone of removed.slice(next))
		drawn.push(removedItem(gone.block, replaced.get(gone.block)));
	return drawn;
}

function removedItem(block: MarkdownBlock, becomes: MarkdownBlock | undefined): RichBlock {
	return { side: 'old', block, mark: 'removed', ...(becomes === undefined ? {} : { becomes }) };
}

/** What kind of block it is, to tell a block rewritten from one put in another's place. */
function kindOf(block: MarkdownBlock): string {
	const token = block.tokens[0];
	if (token === undefined) return '';
	const depth: unknown = token.type === 'heading' ? token['depth'] : undefined;
	return typeof depth === 'number' ? `heading ${String(depth)}` : token.type;
}

/**
 * The removed blocks that became added blocks of the same kind, each with
 * the block it became: among the blocks removed after the same line, in
 * order, each takes the likeliest of the next added blocks that follow that
 * line with nothing unchanged between them (`likeliest`). No block after is
 * taken twice, or taken before one taken already, so the pairs keep the
 * order of both sides; those in `taken` are passed over.
 */
function replacements(
	after: MarkdownSide,
	marks: readonly BlockMark[],
	removed: readonly { readonly after: number; readonly block: MarkdownBlock }[],
	taken: Set<MarkdownBlock>
): ReadonlyMap<MarkdownBlock, MarkdownBlock> {
	const replaced = new Map<MarkdownBlock, MarkdownBlock>();
	const words = new BlockWords();
	/** For each line after, by its number, the first line at or after it that is kept and not blank. */
	const nextKept = new Array<number>(after.lines.length + 2).fill(Infinity);
	for (let line = after.lines.length; line >= 1; line -= 1) {
		nextKept[line] =
			!after.changed(line) && !blank(after, line) ? line : (nextKept[line + 1] ?? Infinity);
	}
	/** The first block after the line of the group, which moves on as the groups do. */
	let first = 0;
	/** The first block after the last one taken. */
	let floor = 0;
	let at = 0;
	while (at < removed.length) {
		const line = removed[at]?.after ?? 0;
		const group: MarkdownBlock[] = [];
		while (at < removed.length && removed[at]?.after === line) {
			const gone = removed[at];
			if (gone !== undefined) group.push(gone.block);
			at += 1;
		}
		while (first < after.blocks.length && (after.blocks[first]?.first ?? 0) <= line) first += 1;
		// The added blocks after the line with nothing unchanged between, read only as far as needed.
		const candidates: MarkdownBlock[] = [];
		const indexes: number[] = [];
		// The blocks before `floor` were taken by an earlier group: this one starts past them. A block
		// is a candidate only with nothing kept between the group's line and it, inside a block it
		// passed or between blocks, so every block it reads is checked from that line.
		let scan = Math.max(first, floor);
		let open = true;
		const readTo = (count: number): void => {
			while (open && candidates.length < count && scan < after.blocks.length) {
				const block = after.blocks[scan];
				if (block === undefined || marks[scan] !== 'added') open = false;
				else {
					if ((nextKept[line + 1] ?? Infinity) < block.first) {
						open = false;
						break;
					}
					if (!taken.has(block)) {
						candidates.push(block);
						indexes.push(scan);
					}
					scan += 1;
				}
			}
		};
		let next = 0;
		for (const block of group) {
			readTo(next + LOOK_AHEAD + 1);
			const chosen = likeliest(block, candidates, next, words);
			if (chosen === undefined) continue;
			const candidate = candidates[chosen];
			if (candidate !== undefined) {
				replaced.set(block, candidate);
				taken.add(candidate);
				floor = (indexes[chosen] ?? floor) + 1;
				next = chosen + 1;
			}
		}
	}
	return replaced;
}

/** How many candidates past the next one a removed block may be paired with. */
const LOOK_AHEAD = 6;

/** The words of a block's text, each as many times as it has it, read once for each block. */
class BlockWords {
	readonly #read = new Map<MarkdownBlock, ReadonlyMap<string, number>>();

	of(block: MarkdownBlock): ReadonlyMap<string, number> {
		const known = this.#read.get(block);
		if (known !== undefined) return known;
		const words = new Map<string, number>();
		for (const token of wordTokens(block.tokens.map((t) => t.raw).join(''))) {
			if (/[\p{L}\p{N}]/u.test(token)) words.set(token, (words.get(token) ?? 0) + 1);
		}
		this.#read.set(block, words);
		return words;
	}

	/** How many words two blocks share. */
	shared(a: MarkdownBlock, b: MarkdownBlock): number {
		const theirs = this.of(b);
		let shared = 0;
		for (const [word, count] of this.of(a)) shared += Math.min(count, theirs.get(word) ?? 0);
		return shared;
	}

	/** How many words a block has. */
	count(block: MarkdownBlock): number {
		let count = 0;
		for (const n of this.of(block).values()) count += n;
		return count;
	}
}

/**
 * Which of the candidates from `from` on a removed block became, if any:
 * the next, when it is of its kind, unless one of the few after it, of its
 * kind, shares clearly more words with it, at least half of its words, as
 * a paragraph rewritten after a badge put in above it. Words any paragraph
 * has in common never take it past the next.
 */
function likeliest(
	block: MarkdownBlock,
	candidates: readonly MarkdownBlock[],
	from: number,
	words: BlockWords
): number | undefined {
	const next = candidates[from];
	const nextFits = next !== undefined && kindOf(next) === kindOf(block);
	let best = nextFits ? from : undefined;
	let most = nextFits ? words.shared(block, next) : 0;
	const enough = Math.max(1, Math.ceil(words.count(block) / 2));
	for (let at = from + 1; at < Math.min(candidates.length, from + 1 + LOOK_AHEAD); at += 1) {
		const candidate = candidates[at];
		if (candidate === undefined || kindOf(candidate) !== kindOf(block)) continue;
		const shared = words.shared(block, candidate);
		if (shared >= enough && shared > most) {
			best = at;
			most = shared;
		}
	}
	return best;
}
