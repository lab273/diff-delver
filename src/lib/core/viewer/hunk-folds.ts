/**
 * What a part draws of a hunk that holds its own changes (DESIGN 4.3): its own
 * changes with up to three unchanged lines around each, as git's context, and
 * the rest of the hunk folded.
 *
 * - A run of other places' changes, at most two lines with no unchanged line
 *   between it and the part's own changes, stays in place, muted; the page
 *   names its place at the end of its first line. It is kept as the part's
 *   own are, with unchanged lines around it.
 * - A run of changes in which a fold would part the part's own removed lines
 *   from its own added lines is kept whole, other places' lines in it muted
 *   as a short run's are, so its removed and added lines are paired side by
 *   side and their changed words marked.
 * - Each other stretch of the hunk that holds another place's change, with
 *   the unchanged lines beyond those kept, is folded into one block that says
 *   where its changes are (`elsewhere`, `within` its part's hunk), as a hunk
 *   holding none of the part's changes is.
 * - A stretch of unchanged lines alone beyond those kept is hidden, as the
 *   unchanged lines between hunks are, numbered on both sides.
 * - The hunk's heading, its enclosing function, goes with the first block
 *   drawn of it, kept or folded, so it is said once whatever the hunk starts
 *   with.
 *
 * Every line of the hunk is in exactly one block, in order, so the numbering
 * of both sides runs on unchanged. A removed and an added line that change
 * only white space are drawn as one unchanged line when white space is hidden
 * only within one block: git puts a run's removed lines before its added
 * ones, so another place's pair either side of the part's own removed line
 * falls in two folds, and is drawn, when shown, as the change it is.
 */
import { placeId, type Place } from '../diff/slices.ts';
import { NO_LINE_TEXT, type LineText } from '../line-text.tiny.ts';
import type { PartBlock, ShownLine } from './part-lines.ts';

/** How many unchanged lines are kept around each of a part's own changes, as git's context. */
export const FOLD_CONTEXT = 3;

/** The most changed lines of another place drawn in place, beside the part's own. */
export const SHORT_RUN = 2;

type Hunk = Extract<PartBlock, { kind: 'hunk' }>;

function isOwn(line: ShownLine | undefined): boolean {
	return line !== undefined && line.kind !== 'context' && line.home.kind === 'here';
}

function isOther(line: ShownLine | undefined): boolean {
	return line !== undefined && line.kind !== 'context' && line.home.kind === 'elsewhere';
}

/** Which lines of a hunk are drawn: the part's own, short runs beside them, and the context around them. */
function keptLines(lines: readonly ShownLine[]): readonly boolean[] {
	const kept = lines.map(isOwn);
	for (let i = 0; i < lines.length;) {
		if (!isOther(lines[i])) {
			i += 1;
			continue;
		}
		let end = i;
		while (isOther(lines[end])) end += 1;
		const touches = isOwn(lines[i - 1]) || isOwn(lines[end]);
		if (end - i <= SHORT_RUN && touches) for (let k = i; k < end; k += 1) kept[k] = true;
		i = end;
	}
	// A run of changes whose own removed and added lines a fold would part is kept whole, so they pair.
	for (let i = 0; i < lines.length;) {
		if (lines[i]?.kind === 'context') {
			i += 1;
			continue;
		}
		let end = i;
		while (end < lines.length && lines[end]?.kind !== 'context') end += 1;
		const run = lines.slice(i, end);
		const removed = run.findIndex((l) => l.kind === 'deleted' && isOwn(l));
		const added = run.findLastIndex((l) => l.kind === 'added' && isOwn(l));
		const parted = removed >= 0 && kept.slice(i + removed, i + added).some((k) => !k);
		if (parted) for (let k = i; k < end; k += 1) kept[k] = true;
		i = end;
	}
	// Unchanged lines within FOLD_CONTEXT of a kept change, with nothing but unchanged lines between.
	const near = (from: number, step: 1 | -1): boolean[] => {
		const out = lines.map(() => false);
		let since = Number.POSITIVE_INFINITY;
		for (let i = from; i >= 0 && i < lines.length; i += step) {
			const line = lines[i];
			if (line === undefined) break;
			if (line.kind === 'context') {
				since += 1;
				out[i] = since <= FOLD_CONTEXT;
			} else {
				since = kept[i] === true ? 0 : Number.POSITIVE_INFINITY;
			}
		}
		return out;
	};
	const after = near(0, 1);
	const before = near(lines.length - 1, -1);
	return kept.map((k, i) => k || after[i] === true || before[i] === true);
}

/** The places of the changes among some lines, each once, in the order they come. */
function placesOf(lines: readonly ShownLine[]): readonly Place[] {
	const places = new Map<string, Place>();
	for (const line of lines) {
		if (line.kind !== 'context' && line.home.kind === 'elsewhere') {
			const at = { group: line.home.group, step: line.home.step };
			places.set(placeId(at), at);
		}
	}
	return [...places.values()];
}

/**
 * A stretch of a hunk not kept: folded when it holds a change, with
 * `heading`, hidden when it is unchanged lines alone.
 */
function folded(hunk: Hunk, lines: readonly ShownLine[], heading: LineText): PartBlock {
	const first = lines[0];
	const last = lines.at(-1);
	if (
		first?.kind === 'context' &&
		last?.kind === 'context' &&
		lines.every((l) => l.kind === 'context')
	) {
		return {
			kind: 'hidden',
			old: { first: first.line.old, last: last.line.old },
			new: { first: first.line.new, last: last.line.new }
		};
	}
	return { kind: 'elsewhere', id: hunk.id, heading, places: placesOf(lines), lines, within: true };
}

/**
 * A hunk holding a part's own changes as the blocks the part draws of it, in
 * order. One with none, as the changes since a review can give, is folded
 * whole, as a hunk of another place's is (`within` false).
 */
export function foldHunk(hunk: Hunk): readonly PartBlock[] {
	if (!hunk.lines.some(isOwn) && hunk.lines.some(isOther)) {
		const { id, lines } = hunk;
		return [
			{
				kind: 'elsewhere',
				id,
				heading: NO_LINE_TEXT,
				places: placesOf(lines),
				lines,
				within: false
			}
		];
	}
	const kept = keptLines(hunk.lines);
	const blocks: PartBlock[] = [];
	let heading: LineText | undefined = hunk.heading;
	for (let i = 0; i < hunk.lines.length;) {
		const keep = kept[i] === true;
		let end = i;
		while (end < hunk.lines.length && (kept[end] === true) === keep) end += 1;
		const lines = hunk.lines.slice(i, end);
		// The enclosing function is said once, with the first block drawn, kept or folded.
		const block: PartBlock = keep
			? { kind: 'hunk', id: hunk.id, heading: heading ?? NO_LINE_TEXT, lines }
			: folded(hunk, lines, heading ?? NO_LINE_TEXT);
		blocks.push(block);
		if (block.kind !== 'hidden') heading = undefined;
		i = end;
	}
	return blocks;
}

/**
 * A part's blocks with each of its hunks folded (`foldHunk`), and unchanged
 * lines hidden side by side made one.
 */
export function foldHunks(blocks: readonly PartBlock[]): readonly PartBlock[] {
	const out: PartBlock[] = [];
	for (const block of blocks) {
		for (const piece of block.kind === 'hunk' ? foldHunk(block) : [block]) {
			const previous = out.at(-1);
			if (piece.kind === 'hidden' && previous?.kind === 'hidden') {
				out[out.length - 1] = {
					kind: 'hidden',
					old: { first: previous.old.first, last: piece.old.last },
					new: { first: previous.new.first, last: piece.new.last }
				};
			} else {
				out.push(piece);
			}
		}
	}
	return out;
}
