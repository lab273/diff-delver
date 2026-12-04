/**
 * What one file of the changes since a review draws (DESIGN 6.5), pure: its
 * hunks from git's diff of the file as it was against as it is now, with the
 * unchanged lines between folded away, as a part's lines are
 * (`viewer/part-lines.ts`), and for each changed line the change of the
 * current version's diff it is, if any, so a tick on it is that change's tick.
 *
 * - An added line is on the new side, the current version's head, so it is
 *   the current version's change at the same line when its diff adds that line.
 * - A deleted line is on the old side, the earlier version's code. It is the
 *   current version's change when git's diff from the current version's base
 *   to that old tree leaves the line unchanged (`TreeLineMap`), so it is a
 *   line of the base, and the current version's diff deletes that line.
 * - A line the author put back as it was on the main branch is no change of
 *   the current version: it has none, and nothing to tick.
 *
 * The old side's numbers are the old tree's: the earlier head's, or, after a
 * rebase, the earlier head's with the base's change applied. Unchanged lines
 * are the same on both sides, so a page reads those it opens from the current
 * version's head, as it does for a part.
 */
import type { DiffFile } from '../diff/diff.ts';
import type { AddedLine, ContextLine, DeletedLine, FileDiff } from '../diff/file-diff.ts';
import type { HunkId } from '../hunk-id.tiny.ts';
import type { LineCount } from '../line-count.tiny.ts';
import { lineNumberOf, type LineNumber } from '../line-number.tiny.ts';
import type { LineText } from '../line-text.tiny.ts';
import type { Side } from '../side.tiny.ts';
import type { TreeLineMap } from '../update/line-map.ts';
import { hiddenLines, linesBefore, type LineSpan } from '../viewer/part-lines.ts';

/** A change of the current version's diff, in its file: a line on one side. */
export interface CurrentUnit {
	readonly side: Side;
	readonly line: LineNumber;
}

export type SinceLine =
	| { readonly kind: 'context'; readonly line: ContextLine }
	| {
			readonly kind: 'deleted';
			readonly line: DeletedLine;
			/** The current version's change this line is; undefined when it is none. */
			readonly unit: CurrentUnit | undefined;
	  }
	| {
			readonly kind: 'added';
			readonly line: AddedLine;
			readonly unit: CurrentUnit | undefined;
	  };

export type SinceBlock =
	/** Unchanged lines not shown: the same lines on both sides. */
	| { readonly kind: 'hidden'; readonly old: LineSpan; readonly new: LineSpan }
	| {
			readonly kind: 'hunk';
			readonly id: HunkId;
			/** The text git shows after the second `@@`, usually the enclosing function. */
			readonly heading: LineText;
			readonly lines: readonly SinceLine[];
	  };

/**
 * The blocks of one file of the comparison. `change` is git's diff of it from
 * its old tree to the current head; `current` the file in the current
 * version's diff, if it is there; `oldToBase` git's diff from the current
 * version's base to the old tree, as a map of the old tree's lines; and
 * `headLineCount` how many lines the file has in the current head, for the
 * unchanged lines below its last hunk, undefined when it has no text there.
 */
export function sinceBlocks(
	change: FileDiff,
	current: DiffFile | undefined,
	oldToBase: TreeLineMap,
	headLineCount: LineCount | undefined
): readonly SinceBlock[] {
	if (change.content.kind !== 'text') return [];
	const addedHere =
		current !== undefined && change.new !== undefined && current.file.new?.path === change.new.path;
	const basePath = current?.file.old?.path;
	const unitOfAdded = (line: AddedLine): CurrentUnit | undefined =>
		addedHere && current.changed.new.has(line.new) ? { side: 'new', line: line.new } : undefined;
	const unitOfDeleted = (line: DeletedLine): CurrentUnit | undefined => {
		if (current === undefined || change.old === undefined || basePath === undefined) {
			return undefined;
		}
		const origin = oldToBase.origin(change.old.path, line.old);
		if (origin?.path !== basePath || !current.changed.old.has(origin.line)) return undefined;
		return { side: 'old', line: lineNumberOf(origin.line) };
	};
	const blocks: SinceBlock[] = [];
	const bothSides = change.old !== undefined && change.new !== undefined;
	let oldDone = 0;
	let newDone = 0;
	for (const hunk of change.content.hunks) {
		if (bothSides) {
			const gap = hiddenLines(oldDone + 1, newDone + 1, linesBefore(hunk.new) - newDone);
			if (gap !== undefined) blocks.push(gap);
		}
		oldDone = linesBefore(hunk.old) + hunk.old.length;
		newDone = linesBefore(hunk.new) + hunk.new.length;
		blocks.push({
			kind: 'hunk',
			id: hunk.id,
			heading: hunk.heading,
			lines: hunk.lines.map((line): SinceLine => {
				switch (line.kind) {
					case 'context':
						return { kind: 'context', line };
					case 'added':
						return { kind: 'added', line, unit: unitOfAdded(line) };
					case 'deleted':
						return { kind: 'deleted', line, unit: unitOfDeleted(line) };
				}
			})
		});
	}
	if (bothSides && headLineCount !== undefined) {
		const gap = hiddenLines(oldDone + 1, newDone + 1, headLineCount - newDone);
		if (gap !== undefined) blocks.push(gap);
	}
	return blocks;
}
