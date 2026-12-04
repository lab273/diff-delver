/**
 * A thread's change (DESIGN 6.5): where a thread of an earlier review says
 * "Code changed since", the lines it was on in the version it was last
 * spoken to, against what is at their place in the version shown, from
 * git's diff between the two versions' trees of its side. Pure.
 *
 * Only the thread's own lines and a few around them are drawn: git's hunks
 * cut to the lines within `THREAD_CHANGE_CONTEXT` of them, and the unchanged
 * lines of the thread between and beside those hunks folded away, as a
 * part's are (`viewer/part-lines.ts`). git lists the lines it removes
 * before the lines that replace them, so a run it replaced is cut as one:
 * its removed lines within reach, and the lines that replaced them at the
 * same place in the run (`cutReplacement`). Old numbers are the earlier tree's,
 * new numbers the shown one's. Lines removed with nothing in their place,
 * as when the file was deleted, are drawn as removed.
 */
import type { DiffLine } from '../diff/file-diff.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import type { RevisionNumber } from '../revision-number.tiny.ts';
import type { Side } from '../side.tiny.ts';
import { countOf } from '../viewer/words.ts';
import type { TreeChanges } from '../update/line-map.ts';
import { hiddenLines, linesBefore, type LineSpan } from '../viewer/part-lines.ts';
import type { CommentAnchor } from './draft-comment.ts';

/** How many unchanged lines either side of a thread's lines are drawn with them. */
export const THREAD_CHANGE_CONTEXT = 3;

export type ThreadChangeBlock =
	/** Unchanged lines of the thread not drawn: the same lines on both sides. */
	| { readonly kind: 'hidden'; readonly old: LineSpan; readonly new: LineSpan }
	/** Lines git changed, with the unchanged lines around them. */
	| { readonly kind: 'lines'; readonly lines: readonly DiffLine[] };

export type ThreadChange =
	| { readonly kind: 'changed'; readonly blocks: readonly ThreadChangeBlock[] }
	/**
	 * git changed none of its lines between the two trees: they changed in
	 * between and were put back, or, on the old side, what changed is that
	 * the version shown no longer removes them.
	 */
	| { readonly kind: 'same'; readonly side: Side }
	/** Its file is no longer text there, or is another kind of file. */
	| { readonly kind: 'not-text' }
	/** The two versions' trees cannot be compared, being in different stores. */
	| { readonly kind: 'unrelated' };

/**
 * Why a thread's change has no earlier lines to draw at all: its lines were
 * already gone in the version it was last spoken to (`gone`), or that
 * version is later than the one shown (`later`), as no page should ask.
 */
export type NoEarlierLines = { readonly kind: 'gone' } | { readonly kind: 'later' };

/** What the daemon answers of a thread's change. */
export type ThreadChangeOutcome = ThreadChange | NoEarlierLines;

/**
 * The change to the lines `earlier`, of the earlier tree of its side, given
 * git's diff from that tree to the shown version's tree of the same side.
 */
export function threadChange(earlier: CommentAnchor, changes: TreeChanges): ThreadChange {
	if (changes.kind === 'unrelated') return { kind: 'unrelated' };
	const file = changes.files.find(
		(f) => f.old?.path === earlier.path && f.status !== 'copied' && f.status !== 'added'
	);
	if (file === undefined) return { kind: 'same', side: earlier.side };
	if (file.content.kind !== 'text') return { kind: 'not-text' };
	const first = Number(earlier.first);
	const last = Number(earlier.last);
	const from = first - THREAD_CHANGE_CONTEXT;
	const to = last + THREAD_CHANGE_CONTEXT;
	const blocks: ThreadChangeBlock[] = [];
	/** The last old and new line drawn or folded away so far, within the thread's reach. */
	let doneOld: number | undefined;
	let doneNew = 0;
	const fold = (oldFirst: number, newFirst: number, count: number): void => {
		const gap = hiddenLines(oldFirst, newFirst, count);
		if (gap !== undefined) blocks.push(gap);
	};
	for (const hunk of file.content.hunks) {
		let lastOld = linesBefore(hunk.old);
		let lastNew = linesBefore(hunk.new);
		const kept: DiffLine[] = [];
		let keptFromOld = 0;
		let keptFromNew = 0;
		const keep = (lines: readonly DiffLine[], beforeOld: number, beforeNew: number): void => {
			if (lines.length === 0) return;
			if (kept.length === 0) {
				keptFromOld = beforeOld;
				keptFromNew = beforeNew;
			}
			kept.push(...lines);
		};
		for (const run of runsOf(hunk.lines)) {
			if (run.kind === 'context') {
				const line = run.line;
				if (line.old > to) break;
				if (line.old >= from) keep([line], lastOld, lastNew);
				lastOld = line.old;
				lastNew = line.new;
				continue;
			}
			const { removed, added } = run;
			const cut = cutReplacement(lastOld + 1, removed.length, added.length, from, to);
			if (cut === 'past') break;
			if (cut !== undefined) {
				keep(
					[
						...removed.slice(cut.removed.from, cut.removed.to),
						...added.slice(cut.added.from, cut.added.to)
					],
					lastOld + cut.removed.from,
					lastNew + cut.added.from
				);
			}
			lastOld += removed.length;
			lastNew += added.length;
		}
		if (kept.length === 0) continue;
		// The thread's unchanged lines before these: from its first, or the last drawn.
		const gapFrom = doneOld === undefined ? first : doneOld + 1;
		const gapNewFrom = doneOld === undefined ? first + (keptFromNew - keptFromOld) : doneNew + 1;
		fold(gapFrom, gapNewFrom, keptFromOld - gapFrom + 1);
		blocks.push({ kind: 'lines', lines: kept });
		doneOld = keptFromOld;
		doneNew = keptFromNew;
		for (const line of kept) {
			if (line.kind !== 'added') doneOld = line.old;
			if (line.kind !== 'deleted') doneNew = line.new;
		}
	}
	if (doneOld === undefined) return { kind: 'same', side: earlier.side };
	// The thread's unchanged lines after the last drawn.
	fold(doneOld + 1, doneNew + 1, last - doneOld);
	return { kind: 'changed', blocks };
}

/** A line git left as it was, or lines it removed and the lines it put in their place. */
type Run =
	| { readonly kind: 'context'; readonly line: Extract<DiffLine, { kind: 'context' }> }
	| {
			readonly kind: 'replacement';
			readonly removed: readonly Extract<DiffLine, { kind: 'deleted' }>[];
			readonly added: readonly Extract<DiffLine, { kind: 'added' }>[];
	  };

/** A hunk's lines as runs: git lists the lines it removes before the lines that replace them. */
function runsOf(lines: readonly DiffLine[]): readonly Run[] {
	const runs: Run[] = [];
	let removed: Extract<DiffLine, { kind: 'deleted' }>[] = [];
	let added: Extract<DiffLine, { kind: 'added' }>[] = [];
	const close = (): void => {
		if (removed.length > 0 || added.length > 0) runs.push({ kind: 'replacement', removed, added });
		removed = [];
		added = [];
	};
	for (const line of lines) {
		switch (line.kind) {
			case 'context':
				close();
				runs.push({ kind: 'context', line });
				break;
			case 'deleted':
				if (added.length > 0) close();
				removed.push(line);
				break;
			case 'added':
				added.push(line);
				break;
		}
	}
	close();
	return runs;
}

/** Indices from `from` up to, not including, `to`. */
interface IndexSpan {
	readonly from: number;
	readonly to: number;
}

/**
 * Which lines of a replacement are drawn, `removed` lines from old line
 * `removedFirst` replaced by `added` lines: its removed lines within reach of
 * the thread, `reachFrom` to `reachTo`, and the added lines at the same place
 * in the run, in proportion, so what replaced the thread's lines is drawn
 * with them however far the run goes on. Lines put in with nothing removed
 * sit just before old line `removedFirst`. 'past' when the run starts beyond
 * reach; undefined when it is before it.
 */
function cutReplacement(
	removedFirst: number,
	removed: number,
	added: number,
	reachFrom: number,
	reachTo: number
): { readonly removed: IndexSpan; readonly added: IndexSpan } | 'past' | undefined {
	if (removed === 0) {
		const at = removedFirst - 0.5;
		if (at > reachTo) return 'past';
		if (at < reachFrom) return undefined;
		return { removed: { from: 0, to: 0 }, added: { from: 0, to: added } };
	}
	if (removedFirst > reachTo) return 'past';
	const first = Math.max(reachFrom, removedFirst) - removedFirst;
	const last = Math.min(reachTo, removedFirst + removed - 1) - removedFirst;
	if (first > last) return undefined;
	return {
		removed: { from: first, to: last + 1 },
		added: {
			from: Math.floor((first * added) / removed),
			to: Math.ceil(((last + 1) * added) / removed)
		}
	};
}

/** What a thread's change is headed with: "As it was in version 1, against this version". */
export function describeThreadChangeHead(from: RevisionNumber): ReviewerMessage {
	return reviewerMessage(`As it was in version ${String(from)}, against this version`);
}

/** What a thread's change says when it has no lines to draw; '' when it has some. */
export function describeNoThreadChange(
	change: { readonly kind: 'changed' } | Exclude<ThreadChangeOutcome, { kind: 'changed' }>,
	from: RevisionNumber,
	shown: RevisionNumber
): ReviewerMessage {
	const then = `version ${String(from)}`;
	switch (change.kind) {
		case 'changed':
			return reviewerMessage('');
		case 'same':
			return reviewerMessage(
				change.side === 'old'
					? `Its lines read as they did in ${then}. What changed is that this version no longer removes all of them.`
					: `Its lines read as they did in ${then}: they changed in between and were put back.`
			);
		case 'not-text':
			return reviewerMessage(
				'Its file is no longer text in this version, so its lines cannot be drawn against it.'
			);
		case 'unrelated':
			return reviewerMessage(
				`Version ${String(from)} is kept apart from this one, so its lines cannot be compared with it.`
			);
		case 'gone':
			return reviewerMessage(
				`Its lines were already gone in ${then}, the last version anything was said or done on it in, so there is nothing of them to draw against this version.`
			);
		case 'later':
			return reviewerMessage(
				`It was last spoken to in ${then}, after version ${String(shown)}, which this page shows, so there is no change since to draw here.`
			);
	}
}

/** Unchanged lines folded away, in words: "4 unchanged lines". */
export function describeFoldedLines(span: LineSpan): string {
	return countOf(Number(span.last) - Number(span.first) + 1, 'unchanged line', 'unchanged lines');
}
