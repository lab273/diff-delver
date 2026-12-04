/**
 * Carrying the agent's notes to a new version (DESIGN 5, 6.2). A note is the
 * agent's reading of particular change lines, so it goes to the next version
 * only when that code is untouched there, by the rule a reviewed mark keeps
 * by (`carry-over.ts`): every change line shown from its first line to its
 * last, on either side, is the same change line in the new diff, nothing
 * within `MARK_DISTANCE` of any of them changed, and no other change line is
 * shown between them now. A note on code that was edited, or that has edits
 * beside it or within it, as when the author fixed what it pointed at, stays
 * on the version it was written on and is not drawn on the new one.
 *
 * A carried note keeps its label, words, when it was written and its state:
 * one the reviewer dismissed stays dismissed, and one they promoted stays
 * promoted (its comment is in the draft already), so the agent writing the
 * same note again on the new version adds nothing.
 *
 * Work is in proportion to the files' change lines and, for each note, to the
 * change lines shown from its first line to its last.
 */
import type { Diff, DiffFile, SideLines } from '../diff/diff.ts';
import type { DiffLine } from '../diff/file-diff.ts';
import type { UnitSet } from '../diff/unit-set.ts';
import { parseLineRange } from '../line-range.ts';
import { RangeSet } from '../range-set.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import type { AgentNote } from '../review/agent-note.ts';
import type { CommentAnchor } from '../review/draft-comment.ts';
import type { Side } from '../side.tiny.ts';
import { carryLikeMarks, type CarryOverInput } from './carry-over.ts';

/** A note of the previous version and its lines in the new one. */
export interface CarriedNote {
	readonly note: AgentNote;
	readonly anchor: CommentAnchor;
}

/** A file's change lines in the order they are shown, and where each is in that order. */
interface Shown {
	readonly lines: readonly DiffLine[];
	readonly at: Record<Side, ReadonlyMap<number, number>>;
}

/** The change lines of a diff's files as they are shown, each file read once and only when asked. */
class ShownLines {
	readonly #diff: Diff;
	readonly #files = new Map<DiffFile, Shown>();

	constructor(diff: Diff) {
		this.#diff = diff;
	}

	/**
	 * The change lines shown from line `first` to line `last` of a file, both
	 * change lines on `side`, on both sides; undefined when either is not one.
	 */
	between(path: RepoPath, side: Side, first: number, last: number): SideLines | undefined {
		const file = this.#diff.byPath.get(path);
		if (file === undefined) return undefined;
		const shown = this.#shown(file);
		const from = shown.at[side].get(first);
		const to = shown.at[side].get(last);
		if (from === undefined || to === undefined || to < from) return undefined;
		const old: number[] = [];
		const now: number[] = [];
		for (const line of shown.lines.slice(from, to + 1)) {
			if (line.kind === 'deleted') old.push(line.old);
			else if (line.kind === 'added') now.push(line.new);
		}
		return { old: RangeSet.fromNumbers(old), new: RangeSet.fromNumbers(now) };
	}

	/** The change lines of a file a note is on, on its side, from its first line to its last. */
	ofNote(note: AgentNote): RangeSet | undefined {
		const file = this.#diff.byPath.get(note.anchor.path);
		if (file === undefined) return undefined;
		const lines = file.changed[note.anchor.side].within(note.anchor.first, note.anchor.last);
		return lines.isEmpty ? undefined : lines;
	}

	#shown(file: DiffFile): Shown {
		const known = this.#files.get(file);
		if (known !== undefined) return known;
		const lines: DiffLine[] = [];
		const at = { old: new Map<number, number>(), new: new Map<number, number>() };
		for (const hunk of file.hunks.values()) {
			for (const line of hunk.lines) {
				if (line.kind === 'deleted') at.old.set(line.old, lines.length);
				else if (line.kind === 'added') at.new.set(line.new, lines.length);
				else continue;
				lines.push(line);
			}
		}
		const shown = { lines, at };
		this.#files.set(file, shown);
		return shown;
	}
}

/**
 * The notes of `input.previous` that are carried to `input.diff`, in the
 * order given, each with its lines there (see the top of this file).
 */
export function carryNotes(
	input: CarryOverInput,
	notes: readonly AgentNote[]
): readonly CarriedNote[] {
	const earlier = new ShownLines(input.previous.diff);
	const before = new Map<number, { note: AgentNote; lines: SideLines }>();
	for (const [at, note] of notes.entries()) {
		const own = earlier.ofNote(note);
		if (own?.min === undefined || own.max === undefined) continue;
		const lines = earlier.between(note.anchor.path, note.anchor.side, own.min, own.max);
		if (lines !== undefined) before.set(at, { note, lines });
	}
	const sets = new Map<number, UnitSet>();
	for (const [at, { note, lines }] of before) {
		sets.set(at, { files: new Map([[note.anchor.path, { ...lines, file: false }]]) });
	}
	const after = carryLikeMarks(input, sets);
	const later = new ShownLines(input.diff);
	const carried: CarriedNote[] = [];
	for (const [at, { note, lines }] of before) {
		const files = [...(after.get(at)?.files ?? [])];
		const [only] = files;
		if (files.length !== 1 || only === undefined) continue;
		const [path, units] = only;
		const side = note.anchor.side;
		const first = units[side].min;
		const last = units[side].max;
		// Every change line from its first to its last carried, and nothing else between them now.
		if (first === undefined || last === undefined || units.file) continue;
		if (units.old.size !== lines.old.size || units.new.size !== lines.new.size) continue;
		const now = later.between(path, side, first, last);
		if (now === undefined || !now.old.equals(units.old) || !now.new.equals(units.new)) continue;
		const range = parseLineRange(side, first, last);
		if (!range.ok) continue;
		carried.push({ note, anchor: { path, ...range.value } });
	}
	return carried;
}
