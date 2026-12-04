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
 *
 * A thread on the old side is on code the change removed, and what a reply
 * to it is about is whether the change still removes it. So it is drawn
 * against what now stands at its place in the head of the version shown
 * (`threadChangeNow`): its lines as they were in the base of the version
 * last spoken to, against that head, through the version shown's own diff
 * when the bases do not differ in its file (`nowThroughVersionDiff`), and
 * otherwise git's diff from that base to that head, with how many of its
 * lines the version keeps as they were, changes and still removes
 * (`LinesNow`). Only when the base itself changed under its lines, and the
 * version is not seen to stop removing any of them, is it drawn base against
 * base, as a new-side thread is drawn head against head, with why: the
 * version still removes them, the main branch removed them, or neither could
 * be told (`oldSideDrawnAgainst`, `BeforeTheChange`).
 */
import type { Diff } from '../diff/diff.ts';
import type { DiffLine } from '../diff/file-diff.ts';
import { lineCountOf, type LineCount } from '../line-count.tiny.ts';
import { lineNumberOf } from '../line-number.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import type { RevisionNumber } from '../revision-number.tiny.ts';
import type { Side } from '../side.tiny.ts';
import { countOf, formatCount } from '../viewer/words.ts';
import type { TreeChanges } from '../update/line-map.ts';
import { editsOf, reanchor, removedLines } from '../update/reanchor.ts';
import { hiddenLines, linesBefore, type LineSpan } from '../viewer/part-lines.ts';
import type { CommentAnchor } from './draft-comment.ts';

/** How many unchanged lines either side of a thread's lines are drawn with them. */
export const THREAD_CHANGE_CONTEXT = 3;

export type ThreadChangeBlock =
	/** Unchanged lines of the thread not drawn: the same lines on both sides. */
	| { readonly kind: 'hidden'; readonly old: LineSpan; readonly new: LineSpan }
	/** Lines git changed, with the unchanged lines around them. */
	| { readonly kind: 'lines'; readonly lines: readonly DiffLine[] };

/**
 * What became of an old-side thread's lines in the head of the version
 * shown: how many are there as they were, how many git replaced with other
 * lines, and how many it removes with nothing in their place.
 */
export interface LinesNow {
	readonly kept: LineCount;
	readonly changed: LineCount;
	readonly removed: LineCount;
}

/**
 * Why an old-side thread is drawn as the code before the change, base
 * against base: the version shown still removes at least one of its lines
 * and stops removing none (`still-removed`), the main branch removed every
 * one of them (`removed-on-main`), or neither could be told, as when the
 * earlier version's diff cannot be read (`unconfirmed`).
 */
export type BeforeTheChange = 'still-removed' | 'removed-on-main' | 'unconfirmed';

/** What an old-side thread's change is drawn against. */
export type DrawnAgainst =
	{ readonly kind: 'now' } | { readonly kind: 'before'; readonly why: BeforeTheChange };

export type ThreadChange =
	/** Its lines against the same side's tree of the version shown. */
	| { readonly kind: 'changed'; readonly blocks: readonly ThreadChangeBlock[] }
	/** An old-side thread's lines, in the earlier version's base against the shown one's. */
	| {
			readonly kind: 'before';
			readonly blocks: readonly ThreadChangeBlock[];
			readonly why: BeforeTheChange;
	  }
	/** An old-side thread's lines against what stands at their place in the head of the version shown. */
	| {
			readonly kind: 'now';
			readonly blocks: readonly ThreadChangeBlock[];
			readonly lines: LinesNow;
	  }
	/** An old-side thread's lines, every one there in the head of the version shown as it was. */
	| { readonly kind: 'kept' }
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

/**
 * What an old-side thread's change is drawn against, from git's diff between
 * the two versions' bases alone: what stands at its place now when the bases
 * left its lines as they were, and the code before the change when the main
 * branch removed every one of them. Undefined when the bases changed its
 * lines otherwise, and the two versions' diffs must tell
 * (`drawnAgainstByDiffs`); so the earlier one is read only then.
 */
export function drawnAgainstByBases(
	earlier: CommentAnchor,
	bases: TreeChanges
): DrawnAgainst | undefined {
	const moved = reanchor(earlier, bases);
	if (moved.kind === 'lines' && !moved.edited) return { kind: 'now' };
	if (moved.kind === 'gone' && bases.kind === 'diff') {
		return { kind: 'before', why: 'removed-on-main' };
	}
	return undefined;
}

/**
 * What an old-side thread's change is drawn against once the base changed
 * under its lines: what stands at its place now when the version shown no
 * longer removes a line the earlier one removed, and otherwise the code
 * before the change, saying that the version still removes them only when
 * it removes at least one, and that nothing could be told when the earlier
 * version's diff (`before`) cannot be read or no line could be checked.
 */
export function drawnAgainstByDiffs(
	earlier: CommentAnchor,
	bases: TreeChanges,
	before: Diff | undefined,
	after: Diff
): DrawnAgainst {
	if (before === undefined) return { kind: 'before', why: 'unconfirmed' };
	switch (stillRemoves(earlier, bases, before, after)) {
		case 'no':
			return { kind: 'now' };
		case 'yes':
			return { kind: 'before', why: 'still-removed' };
		case 'unconfirmed':
			return { kind: 'before', why: 'unconfirmed' };
	}
}

/** `drawnAgainstByBases`, else `drawnAgainstByDiffs`. */
export function oldSideDrawnAgainst(
	earlier: CommentAnchor,
	changes: {
		/** git's diff from the earlier version's base to the shown one's. */
		readonly bases: TreeChanges;
		/** The earlier version's diff; undefined when it cannot be read. */
		readonly before: Diff | undefined;
		/** The shown version's diff. */
		readonly after: Diff;
	}
): DrawnAgainst {
	return (
		drawnAgainstByBases(earlier, changes.bases) ??
		drawnAgainstByDiffs(earlier, changes.bases, changes.before, changes.after)
	);
}

/**
 * Whether the shown version's diff still removes each line of the thread the
 * earlier diff removed, as the base now has it: a line the bases' diff left
 * must still be removed, and one it replaced must have every line that
 * replaced it removed. A line the bases' diff removed with nothing in its
 * place, or one the earlier diff did not remove, tells nothing, so the
 * answer is `yes` only when at least one line was seen still removed.
 */
function stillRemoves(
	earlier: CommentAnchor,
	bases: TreeChanges,
	before: Diff,
	after: Diff
): 'yes' | 'no' | 'unconfirmed' {
	const removedBefore = removedLines(before, earlier.path);
	let seen = false;
	for (let line = Number(earlier.first); line <= Number(earlier.last); line += 1) {
		if (!removedBefore.has(line)) continue;
		const one = lineNumberOf(line);
		const there = reanchor({ ...earlier, first: one, last: one }, bases);
		if (there.kind === 'gone') continue;
		const removedNow = removedLines(after, there.anchor.path);
		for (let at = Number(there.anchor.first); at <= Number(there.anchor.last); at += 1) {
			if (!removedNow.has(at)) return 'no';
		}
		seen = true;
	}
	return seen ? 'yes' : 'unconfirmed';
}

/**
 * An old-side thread's lines in the earlier version's base against the shown
 * one's, given git's diff between the two (`threadChange`), drawn as the code
 * before the change, with why.
 */
export function threadChangeBefore(
	earlier: CommentAnchor,
	bases: TreeChanges,
	why: BeforeTheChange
): ThreadChange {
	const drawn = threadChange(earlier, bases);
	return drawn.kind === 'changed' ? { kind: 'before', blocks: drawn.blocks, why } : drawn;
}

/**
 * git's diff from the earlier version's base to the shown version's head,
 * for an old-side thread's file, read from the shown version's own diff: the
 * same diff whenever the two bases do not differ in that file, so no other is
 * read. Undefined when they do, or cannot be compared.
 */
export function nowThroughVersionDiff(
	earlier: CommentAnchor,
	bases: TreeChanges,
	after: Diff
): TreeChanges | undefined {
	if (bases.kind === 'unrelated') return undefined;
	const touched = bases.files.some(
		(f) => f.old?.path === earlier.path || f.new?.path === earlier.path
	);
	if (touched) return undefined;
	return {
		kind: 'diff',
		files: after.files.filter((f) => f.file.old?.path === earlier.path).map((f) => f.file)
	};
}

/**
 * An old-side thread's change against what stands at its place now: its
 * lines in the earlier version's base against the head of the version
 * shown, given git's diff between the two (`threadChange`), with what became
 * of each of its lines; `kept` when git changed none of them, or anything
 * near them.
 */
export function threadChangeNow(earlier: CommentAnchor, changes: TreeChanges): ThreadChange {
	const drawn = threadChange(earlier, changes);
	switch (drawn.kind) {
		case 'same':
			return { kind: 'kept' };
		case 'changed':
			return { kind: 'now', blocks: drawn.blocks, lines: linesNow(earlier, changes) };
		case 'now':
		case 'before':
		case 'kept':
		case 'not-text':
		case 'unrelated':
			return drawn;
	}
}

/** What became of each of the thread's lines in git's diff from its tree to the head shown. */
function linesNow(earlier: CommentAnchor, changes: TreeChanges): LinesNow {
	const file =
		changes.kind === 'diff'
			? changes.files.find(
					(f) => f.old?.path === earlier.path && f.status !== 'copied' && f.status !== 'added'
				)
			: undefined;
	const edits = file === undefined ? [] : editsOf(file);
	let kept = 0;
	let changed = 0;
	let removed = 0;
	let next = 0;
	for (let line = Number(earlier.first); line <= Number(earlier.last); line += 1) {
		for (let e = edits[next]; e !== undefined && e.oldStart + e.oldCount <= line; e = edits[next]) {
			next += 1;
		}
		const holding = edits[next];
		if (holding === undefined || holding.oldCount === 0 || holding.oldStart > line) kept += 1;
		else if (holding.newCount > 0) changed += 1;
		else removed += 1;
	}
	return { kept: lineCountOf(kept), changed: lineCountOf(changed), removed: lineCountOf(removed) };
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

/**
 * What a thread's change is headed with, short, as its table's name: "As it
 * was in version 1, against this version"; for one on the old side drawn
 * against what stands at its place now, that; and for one drawn as the code
 * before the change, that, with why under it (`describeBeforeTheChange`).
 */
export function describeThreadChangeHead(
	from: RevisionNumber,
	drawn: 'changed' | 'now' | 'before'
): ReviewerMessage {
	const then = `version ${String(from)}`;
	switch (drawn) {
		case 'changed':
			return reviewerMessage(`As it was in ${then}, against this version`);
		case 'now':
			return reviewerMessage(`As it was in ${then}, against what this version has in its place`);
		case 'before':
			return reviewerMessage(`Before the change, in ${then} and now`);
	}
}

/**
 * Why an old-side thread is drawn as the code before the change, under its
 * heading; '' when nothing could be told, so nothing is claimed.
 */
export function describeBeforeTheChange(why: BeforeTheChange): ReviewerMessage {
	switch (why) {
		case 'still-removed':
			return reviewerMessage('This version still removes these lines.');
		case 'removed-on-main':
			return reviewerMessage('The main branch has since removed these lines.');
		case 'unconfirmed':
			return reviewerMessage('');
	}
}

/**
 * What became of an old-side thread's lines in the version shown, under its
 * drawing: "In this version: 1 line no longer removed, 2 still removed.", or,
 * when every one is still removed, "In this version: 3 lines still removed,
 * as in version 1." Lines git replaced are "changed or removed", since git
 * may replace several lines with fewer.
 */
export function describeLinesNow(lines: LinesNow, from: RevisionNumber): ReviewerMessage {
	if (lines.kept === 0 && lines.changed === 0) {
		return reviewerMessage(
			`In this version: ${countOf(lines.removed, 'line', 'lines')} still removed, as in version ${String(from)}.`
		);
	}
	const parts: string[] = [];
	const counted = (count: number, words: string): void => {
		if (count === 0) return;
		parts.push(
			parts.length === 0
				? `${countOf(count, 'line', 'lines')} ${words}`
				: `${formatCount(count)} ${words}`
		);
	};
	counted(lines.kept, 'no longer removed');
	counted(lines.changed, 'changed or removed');
	counted(lines.removed, 'still removed');
	return reviewerMessage(`In this version: ${parts.join(', ')}.`);
}

/** What a thread's change says when it has no lines to draw; '' when it has some. */
export function describeNoThreadChange(
	change:
		| { readonly kind: 'changed' | 'now' | 'before' }
		| Exclude<ThreadChangeOutcome, { kind: 'changed' | 'now' | 'before' }>,
	from: RevisionNumber,
	shown: RevisionNumber
): ReviewerMessage {
	const then = `version ${String(from)}`;
	switch (change.kind) {
		case 'changed':
		case 'now':
		case 'before':
			return reviewerMessage('');
		case 'kept':
			return reviewerMessage(
				'This version no longer removes these lines. They read as they did before the change.'
			);
		case 'same':
			return reviewerMessage(
				change.side === 'old'
					? `Its lines read as they did in ${then}, before the change.`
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
