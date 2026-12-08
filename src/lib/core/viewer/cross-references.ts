/**
 * A section's cross-references as its page lists them (DESIGN 4.3): changed
 * lines that live in another place and matter to this section, each run of
 * them named by its file, its lines and the place it is read in, under "See
 * also". A run is split where its lines' place changes, so every entry goes
 * to one place. Cross-references count towards nothing.
 */
import type { Diff } from '../diff/diff.ts';
import { describeFileUnit } from '../diff/file-unit.ts';
import { placeOfUnit, placeId, type Place, type StepsOf, type ViewKind } from '../diff/slices.ts';
import { fileAssignment, sideMap, type AssignmentState } from '../diff/state.ts';
import type { UnitSet } from '../diff/unit-set.ts';
import { lineNumberOf, type LineNumber } from '../line-number.tiny.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import type { ShownPath } from '../shown-path.tiny.ts';
import type { Side } from '../side.tiny.ts';
import type { SinceStart } from '../since/since-files.ts';
import { describeSinceStart } from '../since/since-view.ts';

/** A run of lines on one side of a file. */
export interface ReferenceLines {
	readonly side: Side;
	readonly first: LineNumber;
	readonly last: LineNumber;
}

/**
 * One entry of "See also": a file's lines, or the change to the file itself
 * with what it is ("renamed from src/old.ts", "added, binary file"), and
 * where they are read.
 */
export type CrossReference = { readonly path: RepoPath; readonly home: Place } & (
	| { readonly lines: ReferenceLines; readonly itself: undefined }
	| { readonly lines: undefined; readonly itself: ReviewerMessage }
);
/**
 * A section's cross-references in the order the diff has them: by file, the
 * change to the file itself first, then removed lines, then added ones, each
 * run split where the place its lines are read in changes, in `view`.
 */
export function crossReferencesOf(
	diff: Diff,
	state: AssignmentState,
	view: ViewKind,
	steps: StepsOf,
	references: UnitSet
): readonly CrossReference[] {
	const out: CrossReference[] = [];
	for (const file of diff.files) {
		const path = file.file.path;
		const units = references.files.get(path);
		if (units === undefined) continue;
		const assignment = fileAssignment(state, file);
		if (units.file && assignment.file !== undefined) {
			out.push({
				path,
				lines: undefined,
				itself: describeFileUnit(file.file),
				home: placeOfUnit(view, steps, assignment.file, path, 'file')
			});
		}
		for (const side of ['old', 'new'] as const) {
			const map = sideMap(assignment, side);
			for (const interval of units[side].intervals) {
				let run: { first: number; last: number; home: Place; id: string } | undefined;
				const close = (): void => {
					if (run === undefined) return;
					out.push({
						path,
						lines: { side, first: lineNumberOf(run.first), last: lineNumberOf(run.last) },
						itself: undefined,
						home: run.home
					});
				};
				for (let line = interval.first; line <= interval.last; line += 1) {
					const at = map.get(line);
					if (at === undefined) continue;
					const home = placeOfUnit(view, steps, at, path, { side, line });
					const id = placeId(home);
					if (run !== undefined && run.id === id && run.last === line - 1) {
						run.last = line;
						continue;
					}
					close();
					run = { first: line, last: line, home, id };
				}
				close();
			}
		}
	}
	return out;
}

/**
 * A cross-reference's file and lines in words, before the place it is read
 * in: "src/auth/token.ts, lines 40–52", "src/auth/token.ts, line 12",
 * "src/old.ts, removed lines 3–5", or for the change to the file itself what
 * it is (`describeFileUnit`): "src/new.ts, renamed from src/old.ts".
 */
export function describeReference(
	path: ShownPath,
	what: ReferenceLines | ReviewerMessage
): ReviewerMessage {
	if (typeof what === 'string') return reviewerMessage(`${path}, ${what}`);
	const removed = what.side === 'old' ? 'removed ' : '';
	const which =
		what.first === what.last
			? `line ${String(what.first)}`
			: `lines ${String(what.first)}–${String(what.last)}`;
	return reviewerMessage(`${path}, ${removed}${which}`);
}

/**
 * Why an entry the page does not draw is not a link, after its place: ": not
 * among the changes since review 1". Only the changes since a review leave
 * out a place.
 */
export function describeNotShown(since: SinceStart | undefined): ReviewerMessage {
	return reviewerMessage(
		since === undefined
			? ': not shown here'
			: `: not among the changes since ${describeSinceStart(since)}`
	);
}
