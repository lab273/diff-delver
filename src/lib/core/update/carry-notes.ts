/**
 * Carrying the agent's notes to a new version (DESIGN 5, 6.2). A note is the
 * agent's reading of particular change lines, so it goes to the next version
 * only when that code is untouched there, by the rule a reviewed mark keeps
 * by (`carry-over.ts`): every change line of its range is the same change
 * line in the new diff, and nothing within `MARK_DISTANCE` of any of them
 * changed. A note on code that was edited, or that has edits beside it, as
 * when the author fixed what it pointed at, stays on the version it was
 * written on and is not drawn on the new one.
 *
 * A carried note keeps its label, words, when it was written and its state:
 * one the reviewer dismissed stays dismissed, and one they promoted stays
 * promoted (its comment is in the draft already), so the agent writing the
 * same note again on the new version adds nothing.
 */
import type { Diff } from '../diff/diff.ts';
import type { UnitSet } from '../diff/unit-set.ts';
import { parseLineRange } from '../line-range.ts';
import { RangeSet } from '../range-set.ts';
import type { AgentNote } from '../review/agent-note.ts';
import type { CommentAnchor } from '../review/draft-comment.ts';
import { carryLikeMarks, type CarryOverInput } from './carry-over.ts';

/** A note of the previous version and its lines in the new one. */
export interface CarriedNote {
	readonly note: AgentNote;
	readonly anchor: CommentAnchor;
}

/** The change lines of a note's range in a diff, as one file's set of units. */
function noteUnits(diff: Diff, note: AgentNote): RangeSet | undefined {
	const file = diff.byPath.get(note.anchor.path);
	if (file === undefined) return undefined;
	const lines = file.changed[note.anchor.side].intersect(
		RangeSet.of(note.anchor.first, note.anchor.last)
	);
	return lines.isEmpty ? undefined : lines;
}

/**
 * The notes of `input.previous` that are carried to `input.diff`, in the
 * order given, each with its lines there (see the top of this file).
 */
export function carryNotes(
	input: CarryOverInput,
	notes: readonly AgentNote[]
): readonly CarriedNote[] {
	const before = new Map<number, { note: AgentNote; lines: RangeSet; set: UnitSet }>();
	for (const [at, note] of notes.entries()) {
		const lines = noteUnits(input.previous.diff, note);
		if (lines === undefined) continue;
		const empty = RangeSet.fromNumbers([]);
		const units =
			note.anchor.side === 'old'
				? { old: lines, new: empty, file: false }
				: { old: empty, new: lines, file: false };
		before.set(at, { note, lines, set: { files: new Map([[note.anchor.path, units]]) } });
	}
	const after = carryLikeMarks(input, new Map([...before].map(([at, b]) => [at, b.set])));
	const carried: CarriedNote[] = [];
	for (const [at, { note, lines }] of before) {
		const files = [...(after.get(at)?.files ?? [])];
		const [only] = files;
		if (files.length !== 1 || only === undefined) continue;
		const [path, units] = only;
		const side = note.anchor.side;
		const now = units[side];
		const first = now.min;
		const last = now.max;
		// Every line of it carried, on its side, and nothing new between them.
		if (first === undefined || last === undefined || now.size !== lines.size) continue;
		if (!units[side === 'old' ? 'new' : 'old'].isEmpty || units.file) continue;
		const file = input.diff.byPath.get(path);
		if (file === undefined) continue;
		if (!file.changed[side].intersect(RangeSet.of(first, last)).equals(now)) continue;
		const range = parseLineRange(side, first, last);
		if (!range.ok) continue;
		carried.push({ note, anchor: { path, ...range.value } });
	}
	return carried;
}
