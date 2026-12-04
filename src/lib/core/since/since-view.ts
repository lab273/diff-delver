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
	PATH_ORDER,
	placeId,
	type Place,
	type StepsOf,
	type ViewKind
} from '../diff/slices.ts';
import type { AssignmentState } from '../diff/state.ts';
import { fileUnitsOf, linesInSet, type FileUnitSet, type UnitSet } from '../diff/unit-set.ts';
import { RangeSet } from '../range-set.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import { parseReviewNumber } from '../review-number.tiny.ts';
import { parseRevisionNumber } from '../revision-number.tiny.ts';
import type { LineHome, PartBlock, ShownLine } from '../viewer/part-lines.ts';
import type { SinceFile, SinceStart } from './since-files.ts';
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

/**
 * One part's lines in the view: the comparison's blocks of its file, each
 * changed line with its home seen from `place`, the part drawn. A line that
 * is a change of the current version is at home where that change is read: in
 * this part, or, muted, in another place. A line that is none, such as one
 * the author put back as it was, has nothing to tick, and is drawn as this
 * part's, since it is a change the author made since.
 */
export function sincePartBlocks(
	blocks: readonly SinceBlock[],
	file: DiffFile,
	place: Place,
	state: AssignmentState,
	view: ViewKind,
	fresh: UnitSet,
	steps: StepsOf = PATH_ORDER
): readonly PartBlock[] {
	const wanted = placeId(place);
	const old = new Map<number, Place>();
	const now = new Map<number, Place>();
	for (const { group, step, slice } of fileSlices(file, state, view, steps)) {
		const at: Place = { group, step };
		for (const hunk of slice.hunks) {
			for (const line of hunk.lines) {
				if (line.kind !== 'own') continue;
				if (line.line.kind === 'added') now.set(line.line.new, at);
				else old.set(line.line.old, at);
			}
		}
	}
	const freshOld = linesInSet(fresh, file.file.path, 'old');
	const freshNew = linesInSet(fresh, file.file.path, 'new');
	const homeOf = (line: Exclude<SinceLine, { kind: 'context' }>): LineHome => {
		const unit = line.unit;
		if (unit === undefined) return { kind: 'here', fresh: false };
		const at = (unit.side === 'old' ? old : now).get(unit.line);
		if (at === undefined || placeId(at) === wanted) {
			const isFresh = (unit.side === 'old' ? freshOld : freshNew).has(unit.line);
			return { kind: 'here', fresh: isFresh };
		}
		return { kind: 'elsewhere', group: at.group, step: at.step };
	};
	return blocks.map((block): PartBlock => {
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
}

/** How many changed lines of a file's blocks are no change of the current version: nothing to tick. */
export function linesWithNothingToTick(blocks: readonly SinceBlock[]): number {
	let count = 0;
	for (const block of blocks) {
		if (block.kind !== 'hunk') continue;
		for (const line of block.lines)
			if (line.kind !== 'context' && line.unit === undefined) count += 1;
	}
	return count;
}
