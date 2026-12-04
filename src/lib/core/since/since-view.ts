/**
 * The changes since a review as a view of the Delve (DESIGN 6.5), pure: where
 * the view starts, as the page's address writes it and in words; which of the
 * current version's changes the comparison shows, so the frame, the progress
 * and the ticks count only those (`sinceUnits`); and one part's lines in the
 * view, the comparison's lines with each change's place in the current
 * version's sections, so a part draws them as it draws its own
 * (`sincePartBlocks`).
 */
import type { Diff, DiffFile } from '../diff/diff.ts';
import type { FileDiff } from '../diff/file-diff.ts';
import {
	fileSlices,
	inReadingOrder,
	PATH_ORDER,
	placeId,
	type Place,
	type StepsOf,
	type ViewKind
} from '../diff/slices.ts';
import type { AssignmentState } from '../diff/state.ts';
import {
	fileUnitInSet,
	fileUnitsOf,
	linesInSet,
	type FileUnitSet,
	type UnitSet
} from '../diff/unit-set.ts';
import { RangeSet } from '../range-set.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import type { SectionId } from '../section-id.tiny.ts';
import { parseReviewNumber, type ReviewNumber } from '../review-number.tiny.ts';
import { parseRevisionNumber } from '../revision-number.tiny.ts';
import type { LineHome, PartBlock, ShownLine } from '../viewer/part-lines.ts';
import type { SinceFile, SinceStart, SourceMovement } from './since-files.ts';
import type { Revision } from '../revision.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import type { SinceBlock, SinceLine } from './since-lines.ts';

/** Where the changes since start, as the page's address writes it: `review-1`, `version-2`. */
export function sinceStartText(start: SinceStart): string {
	switch (start.kind) {
		case 'review':
			return `review-${String(start.review)}`;
		case 'version':
			return `version-${String(start.version)}`;
	}
}

/** Reads `review-1` or `version-2` back; undefined for anything else. */
export function readSinceStartText(text: string): SinceStart | undefined {
	const found = /^(review|version)-([1-9][0-9]{0,8})$/.exec(text);
	if (found === null) return undefined;
	const number = Number(found[2]);
	if (found[1] === 'review') {
		const review = parseReviewNumber(number);
		return review.ok ? { kind: 'review', review: review.value } : undefined;
	}
	const version = parseRevisionNumber(number);
	return version.ok ? { kind: 'version', version: version.value } : undefined;
}

/** Whether two starts are the same; undefined, the whole diff, is one too. */
export function sameSinceStart(a: SinceStart | undefined, b: SinceStart | undefined): boolean {
	if (a === undefined || b === undefined) return a === b;
	return sinceStartText(a) === sinceStartText(b);
}

/** Where the changes since start, in words: "review 1", "version 2". */
export function describeSinceStart(start: SinceStart): string {
	switch (start.kind) {
		case 'review':
			return `review ${String(start.review)}`;
		case 'version':
			return `version ${String(start.version)}`;
	}
}

/**
 * Whether the file itself changed since, not only its lines: it was added or
 * deleted, renamed, its mode or kind changed, or it has no lines to compare,
 * as a binary file or a submodule has. Its file-level change, if the current
 * version has one, is then among the changes since.
 */
export function fileChangedSince(change: FileDiff): boolean {
	const { old, new: now } = change;
	return (
		change.content.kind !== 'text' ||
		old === undefined ||
		now === undefined ||
		old.path !== now.path ||
		old.mode !== now.mode
	);
}

/** A file of the comparison with the lines it draws. */
export interface SinceFileLines {
	readonly file: SinceFile;
	readonly blocks: readonly SinceBlock[];
}

/** What deciding which lines of a file are put back needs of it (`isPutBackLine`). */
export type PutBackFacts = Pick<SinceFile, 'kind' | 'putBack'>;

/**
 * The current version's changes that the comparison shows: each changed line
 * that is one (its `unit`), and the change to a file itself when the file
 * changed as a file since (`fileChangedSince`). Keyed by the files' paths in
 * the current version's diff; a file put back as it was has none.
 */
export function sinceUnits(files: readonly SinceFileLines[], current: Diff): UnitSet {
	const out = new Map<RepoPath, FileUnitSet>();
	for (const { file, blocks } of files) {
		if (file.inDiff === undefined) continue;
		const inDiff = current.byPath.get(file.inDiff);
		if (inDiff === undefined) continue;
		const old: number[] = [];
		const now: number[] = [];
		for (const block of blocks) {
			if (block.kind !== 'hunk') continue;
			for (const line of block.lines) {
				if (line.kind === 'context' || line.unit === undefined) continue;
				(line.unit.side === 'old' ? old : now).push(line.unit.line);
			}
		}
		const units = fileUnitsOf(
			RangeSet.fromNumbers(old),
			RangeSet.fromNumbers(now),
			inDiff.hasFileUnit && fileChangedSince(file.change)
		);
		if (units === undefined) continue;
		const before = out.get(file.inDiff);
		out.set(
			file.inDiff,
			before === undefined
				? units
				: {
						old: before.old.union(units.old),
						new: before.new.union(units.new),
						file: before.file || units.file
					}
		);
	}
	return { files: out };
}

/** One part's lines in the view, with how many of them have nothing to tick. */
export interface SincePart {
	readonly blocks: readonly PartBlock[];
	/**
	 * How many of the part's added lines the author put back as they were on
	 * the main branch (`isPutBackLine`), each marked "=", with nothing to
	 * tick. Counted only in the part that draws them.
	 */
	readonly nothingToTick: number;
}

/**
 * One part's lines in the view: the comparison's blocks of its file, each
 * changed line with its home seen from `place`, the part drawn. A line that
 * is a change of the current version is at home where that change is read: in
 * this part, or, muted, in another place. A line that is none, the author's
 * earlier code or a line put back as it was, is drawn as one part's, the
 * first the view shows of the file (`within`, the changes since), and as at
 * home there in every other part, so it is drawn and counted once; an added
 * one put back as it was (`isPutBackLine`) is marked as such. In a file the
 * rebase made git compare head to head, an added line that is no change is
 * the main branch's, brought in by the rebase: drawn as the part's, with no
 * mark, as the author's earlier code is.
 */
export function sincePartBlocks(
	since: { readonly file: PutBackFacts; readonly blocks: readonly SinceBlock[] },
	file: DiffFile,
	place: Place,
	state: AssignmentState,
	view: ViewKind,
	fresh: UnitSet,
	within: UnitSet,
	sections: readonly SectionId[],
	steps: StepsOf = PATH_ORDER
): SincePart {
	const wanted = placeId(place);
	const path = file.file.path;
	const withinOld = linesInSet(within, path, 'old');
	const withinNew = linesInSet(within, path, 'new');
	const old = new Map<number, Place>();
	const now = new Map<number, Place>();
	const shownPlaces: Place[] = [];
	for (const { group, step, slice } of fileSlices(file, state, view, steps)) {
		const at: Place = { group, step };
		let shown = slice.fileUnit !== undefined && fileUnitInSet(within, path);
		for (const hunk of slice.hunks) {
			for (const line of hunk.lines) {
				if (line.kind !== 'own') continue;
				if (line.line.kind === 'added') {
					now.set(line.line.new, at);
					shown ||= withinNew.has(line.line.new);
				} else {
					old.set(line.line.old, at);
					shown ||= withinOld.has(line.line.old);
				}
			}
		}
		if (shown) shownPlaces.push(at);
	}
	// The first in reading order of the parts the view shows, as `fileParts` orders them.
	const [first] = inReadingOrder(
		shownPlaces.toSorted(
			(a, b) => (a.step ?? Number.MAX_SAFE_INTEGER) - (b.step ?? Number.MAX_SAFE_INTEGER)
		),
		(p) => p.group,
		sections
	);
	const unticked: LineHome =
		first === undefined || placeId(first) === wanted
			? { kind: 'here', fresh: false }
			: { kind: 'elsewhere', group: first.group, step: first.step };
	const freshOld = linesInSet(fresh, path, 'old');
	const freshNew = linesInSet(fresh, path, 'new');
	let nothingToTick = 0;
	const homeOf = (line: Exclude<SinceLine, { kind: 'context' }>): LineHome => {
		const unit = line.unit;
		if (unit === undefined) {
			if (unticked.kind !== 'here') return unticked;
			// The author's earlier code, or the main branch's lines in a file compared head to head: no mark.
			if (!isPutBackLine(since.file, line)) {
				return { kind: 'here', fresh: false, nothingToTick: 'other' };
			}
			nothingToTick += 1;
			return { kind: 'here', fresh: false, nothingToTick: 'put-back' };
		}
		const at = (unit.side === 'old' ? old : now).get(unit.line);
		if (at === undefined || placeId(at) === wanted) {
			const isFresh = (unit.side === 'old' ? freshOld : freshNew).has(unit.line);
			return { kind: 'here', fresh: isFresh };
		}
		return { kind: 'elsewhere', group: at.group, step: at.step };
	};
	const drawn = since.blocks.map((block): PartBlock => {
		if (block.kind === 'hidden') return block;
		return {
			kind: 'hunk',
			id: block.id,
			heading: block.heading,
			lines: block.lines.map((line): ShownLine => {
				switch (line.kind) {
					case 'context':
						return line;
					case 'added':
						return { kind: 'added', line: line.line, home: homeOf(line) };
					case 'deleted':
						return { kind: 'deleted', line: line.line, home: homeOf(line) };
				}
			})
		};
	});
	return { blocks: drawn, nothingToTick };
}

/**
 * How many added lines of a file's blocks the author put back as they were on
 * the main branch (`isPutBackLine`), with nothing to tick. The author's
 * earlier code, on the old side, is not counted: it is no line of this
 * version, as in every second round; nor are the main branch's lines in a
 * file compared head to head.
 */
export function linesWithNothingToTick(since: {
	readonly file: PutBackFacts;
	readonly blocks: readonly SinceBlock[];
}): number {
	let count = 0;
	for (const block of since.blocks) {
		if (block.kind !== 'hunk') continue;
		for (const line of block.lines) if (isPutBackLine(since.file, line)) count += 1;
	}
	return count;
}

/** What the view needs to know of a file of the comparison to show it apart. */
export interface FileApart<Path> {
	readonly kind: SinceFile['kind'];
	/** Its path in the current version's diff; null or undefined when that diff does not have it. */
	readonly inDiff: Path | null | undefined;
	readonly putBack: boolean;
	/** Its lines added since. */
	readonly added: number;
}

/**
 * The files of the comparison the view shows apart, after the sections
 * (DESIGN 6.5), given the paths the current version's diff has a part for in
 * the view (`shown`): the author's that no part holds, with nothing of this
 * version to tick (`untickable`), and those only the base changed
 * (`baseOnly`). A file the author put back as it was is one; so is a file
 * whose only change since is a line put back, or the author's own earlier
 * code taken out, while its other changes are as they were, since then none
 * of its changes since is one of the current version (`sinceUnits`) and the
 * view has no part of it.
 */
export function filesApart<F extends FileApart<unknown>>(
	files: readonly F[],
	shown: (path: NonNullable<F['inDiff']>) => boolean
): { readonly untickable: readonly F[]; readonly baseOnly: readonly F[] } {
	return {
		untickable: files.filter(
			(f) =>
				f.kind !== 'base-only' && (f.inDiff === null || f.inDiff === undefined || !shown(f.inDiff))
		),
		baseOnly: files.filter((f) => f.kind === 'base-only')
	};
}

/** What a part, or a file shown apart, compared head to head says of itself. */
export const HEAD_TO_HEAD_NOTE: ReviewerMessage = reviewerMessage(
	'Compared as it was and is: the rebase changed lines close to the author’s.'
);

/**
 * What a file shown apart with nothing to tick says of itself: put back as it
 * was; for a file compared head to head because the rebase changed lines
 * close to the author's, that, as a part says it, since its lines changed
 * since are the rebase's and none is put back; for a file still in the
 * current version's diff, that the lines it adds since are put back as they
 * were, each marked "=" where its lines are drawn, in a part's words
 * (`nothingToTickNote`); or, when it adds none, that nothing of it is a
 * change of this version.
 */
export function apartNote(file: FileApart<unknown>): ReviewerMessage {
	if (file.putBack)
		return reviewerMessage('Put back as it was before these changes: nothing to tick.');
	if (file.kind === 'conflicted')
		return reviewerMessage(`${HEAD_TO_HEAD_NOTE} None of it is a change of this version to tick.`);
	if (file.added === 0) return reviewerMessage('No change of this version to tick.');
	return nothingToTickNote(file.added);
}

/**
 * Whether a line of the changes since is marked "=", put back as it was, in
 * a part or in a file shown apart: an added line that is no change of this
 * version (its `unit` none, `undefined` in core and `null` from the API), in
 * a file still in its diff that the rebase did not compare head to head,
 * whose lines that are no change are the main branch's (`apartNote`).
 */
export function isPutBackLine(
	file: PutBackFacts,
	line: { readonly kind: 'added' | 'deleted' | 'context'; readonly unit?: unknown }
): boolean {
	return (
		!file.putBack &&
		file.kind !== 'conflicted' &&
		line.kind === 'added' &&
		(line.unit === null || line.unit === undefined)
	);
}

/**
 * What a part says of the lines it draws that are put back as they were, with
 * nothing to tick (`SincePart.nothingToTick`), and a file shown apart of its own.
 */
export function nothingToTickNote(count: number): ReviewerMessage {
	return reviewerMessage(
		count === 1
			? 'The line marked “=” is put back as it was before these changes, so there is nothing to tick.'
			: `The ${String(count)} lines marked “=” are put back as they were before these changes, so there is nothing to tick.`
	);
}

/** What the head of the changes since says, in one sentence (`describeSinceHead`). */
export interface SinceHeadFacts {
	readonly start: SinceStart;
	readonly movement: SourceMovement;
	/** The base's name where the Delve knows it ("main"). */
	readonly base: Revision | undefined;
	/** How the source moved, in words: "rebased onto main, then changed". */
	readonly movementWords: string;
	/** How many files the author changed since: those not changed only by the base. */
	readonly authorFiles: number;
	/** How many threads of earlier reviews say their code changed since. */
	readonly threadsChanged: number;
}

/**
 * The head of the changes since, in one sentence, in DESIGN 6.5's voice:
 * "Since your review 1: rebased onto main, then changed. 3 files changed; the
 * code of 2 of your comments changed." When only the base changed, it says
 * so plainly: "Since version 1 only main changed: nothing of the author's to
 * review."
 */
export function describeSinceHead(facts: SinceHeadFacts): ReviewerMessage {
	const since =
		facts.start.kind === 'review'
			? `your review ${String(facts.start.review)}`
			: `version ${String(facts.start.version)}`;
	if (facts.authorFiles === 0) {
		const what = onlyTheBase(facts.movement, facts.base);
		return reviewerMessage(
			what === undefined
				? `Since ${since} nothing of the author’s changed.`
				: `Since ${since} only ${what}: nothing of the author’s to review.`
		);
	}
	const files = facts.authorFiles === 1 ? '1 file' : `${String(facts.authorFiles)} files`;
	const threads =
		facts.threadsChanged === 0
			? ''
			: `; the code of ${facts.threadsChanged === 1 ? '1 of your comments' : `${String(facts.threadsChanged)} of your comments`} changed`;
	return reviewerMessage(`Since ${since}: ${facts.movementWords}. ${files} changed${threads}.`);
}

/** What a comparison says of itself, as the API gives it, for its sentence. */
export interface SinceSaid {
	readonly movement: SourceMovement;
	/** The base's name where the Delve knows it; null for "a newer base". */
	readonly base: Revision | null;
	readonly movementWords: string;
	readonly files: readonly { readonly kind: SinceFile['kind'] }[];
}

/**
 * How many of the reviewer's threads the sentence counts as having their code
 * changed since `start`: only from the latest finished review, since a
 * thread's status counts from the last thing said or done on it, which is
 * that review at the latest, and never from another start, whose comparison
 * it does not measure; none when nothing of the author's changed.
 */
export function threadsChangedSince(
	start: SinceStart,
	latestReview: ReviewNumber | null,
	said: SinceSaid,
	threads: readonly { readonly status: string }[]
): number {
	if (start.kind !== 'review' || start.review !== latestReview) return 0;
	if (!said.files.some((f) => f.kind !== 'base-only')) return 0;
	return threads.filter((t) => t.status === 'changed').length;
}

/**
 * The sentence the view's head and the line under the bar both say, so the
 * two agree: the comparison's own words and its files the author changed,
 * with, from the latest finished review, how many of the reviewer's threads
 * say their code changed since (`threadsChangedSince`).
 */
export function describeSince(
	start: SinceStart,
	latestReview: ReviewNumber | null,
	said: SinceSaid,
	threads: readonly { readonly status: string }[]
): ReviewerMessage {
	return describeSinceHead({
		start,
		movement: said.movement,
		base: said.base ?? undefined,
		movementWords: said.movementWords,
		authorFiles: said.files.filter((f) => f.kind !== 'base-only').length,
		threadsChanged: threadsChangedSince(start, latestReview, said, threads)
	});
}

/** What changed when nothing of the author's did: the base, by its name where it is known. */
function onlyTheBase(movement: SourceMovement, base: Revision | undefined): string | undefined {
	switch (movement.kind) {
		case 'rebased':
			return `${base ?? 'the base'} changed`;
		case 'new-commits':
			return movement.baseMoved ? `${base ?? 'the base'} changed` : undefined;
		case 'newer-commit':
			return 'the commit under the changes moved on';
		case 'changed':
			return undefined;
	}
}
