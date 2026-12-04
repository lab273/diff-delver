/**
 * A thread's change (DESIGN 6.5): where a thread of an earlier review says
 * "Code changed since", the lines it was on in the version it was last
 * spoken to, against what is at their place in the version shown, from
 * git's diff between the two versions' trees of its side. Pure.
 *
 * Only the thread's own lines and a few around them are drawn: git's hunks
 * cut to the lines within `THREAD_CHANGE_CONTEXT` of them, and the unchanged
 * lines of the thread between and beside those hunks folded away, as a
 * part's are (`viewer/part-lines.ts`). Old numbers are the earlier tree's,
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
	| { readonly kind: 'same' }
	/** Its file is no longer text there, or is another kind of file. */
	| { readonly kind: 'not-text' }
	/** The two versions' trees cannot be compared, being in different stores. */
	| { readonly kind: 'unrelated' };

/**
 * The change to the lines `earlier`, of the earlier tree of its side, given
 * git's diff from that tree to the shown version's tree of the same side.
 */
export function threadChange(earlier: CommentAnchor, changes: TreeChanges): ThreadChange {
	if (changes.kind === 'unrelated') return { kind: 'unrelated' };
	const file = changes.files.find(
		(f) => f.old?.path === earlier.path && f.status !== 'copied' && f.status !== 'added'
	);
	if (file === undefined) return { kind: 'same' };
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
		for (const line of hunk.lines) {
			// An added line sits after the last old line before it.
			const at = line.kind === 'added' ? lastOld + 0.5 : line.old;
			if (at >= from && at <= to) {
				if (kept.length === 0) {
					keptFromOld = lastOld;
					keptFromNew = lastNew;
				}
				kept.push(line);
			}
			if (line.kind !== 'added') lastOld = line.old;
			if (line.kind !== 'deleted') lastNew = line.new;
			if (at > to) break;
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
	if (doneOld === undefined) return { kind: 'same' };
	// The thread's unchanged lines after the last drawn.
	fold(doneOld + 1, doneNew + 1, last - doneOld);
	return { kind: 'changed', blocks };
}

/** What a thread's change is headed with: "As it was in version 1, against this version". */
export function describeThreadChangeHead(from: RevisionNumber): ReviewerMessage {
	return reviewerMessage(`As it was in version ${String(from)}, against this version`);
}

/** What a thread's change says when it has no lines to draw; '' when it has some. */
export function describeNoThreadChange(
	change: ThreadChange['kind'],
	side: Side,
	from: RevisionNumber
): ReviewerMessage {
	const then = `version ${String(from)}`;
	switch (change) {
		case 'changed':
			return reviewerMessage('');
		case 'same':
			return reviewerMessage(
				side === 'old'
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
	}
}

/** Unchanged lines folded away, in words: "4 unchanged lines". */
export function describeFoldedLines(span: LineSpan): string {
	return countOf(Number(span.last) - Number(span.first) + 1, 'unchanged line', 'unchanged lines');
}
