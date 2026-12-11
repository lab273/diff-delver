/**
 * Where Declarations changed lists each row (DESIGN 8.7): in each group of
 * the view that holds any of the lines that decide it (`touched`), so a
 * declaration whose changed lines are split between sections is listed in
 * each, with the others named so the page can link to them, as a file's part
 * names the groups its other lines are in (DESIGN 4.3). Ignored lines list
 * nothing.
 */
import type { Diff } from '../diff/diff.ts';
import { groupKeyId, groupOf, type GroupKey, type ViewKind } from '../diff/slices.ts';
import { fileAssignment, type AssignmentState } from '../diff/state.ts';
import type { GroupKeyId } from '../group-key-id.tiny.ts';
import type { RangeSet } from '../range-set.ts';
import type { RangeMap } from '../range-map.ts';
import type { Assignment } from '../diff/state.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import { lineNumberOf, type LineNumber } from '../line-number.tiny.ts';
import type { Side } from '../side.tiny.ts';
import type { DeclarationRow, DiffDeclarations } from './declarations.ts';

/** A row as one group lists it. */
export interface PlacedDeclaration {
	/** Its place among its file's rows, the same in every group, so a file's rows can be gathered. */
	readonly number: number;
	readonly row: Omit<DeclarationRow, 'touched'>;
	/** Its first changed line in this group, which the row goes to. */
	readonly at: { readonly side: Side; readonly line: LineNumber };
	/** The other groups that list it, in the order of its lines. */
	readonly others: readonly GroupKey[];
}

/** The rows one file's part in one group lists. */
export interface PartDeclarations {
	readonly group: GroupKey;
	readonly path: RepoPath;
	readonly rows: readonly PlacedDeclaration[];
}

/** A group that lists a row, with the row's first changed line in it. */
interface Listing {
	readonly key: GroupKey;
	readonly at: { readonly side: Side; readonly line: LineNumber };
}

/** The groups whose lines are among `lines`, in the order found, each with its first line there. */
function groupsOf(
	lines: RangeSet,
	map: RangeMap<Assignment>,
	side: Side,
	view: ViewKind,
	into: Map<GroupKeyId, Listing>
): void {
	for (const segment of map.within(lines)) {
		const key = groupOf(view, segment.value);
		const id = groupKeyId(key);
		if (key.kind !== 'ignored' && !into.has(id)) {
			into.set(id, { key, at: { side, line: lineNumberOf(segment.first) } });
		}
	}
}

/** Each file's rows, placed in the groups of `view` that hold their lines. */
export function placeDeclarations(
	declarations: DiffDeclarations,
	diff: Diff,
	state: AssignmentState,
	view: ViewKind
): readonly PartDeclarations[] {
	const parts = new Map<string, { group: GroupKey; path: RepoPath; rows: PlacedDeclaration[] }>();
	for (const [path, rows] of declarations) {
		const file = diff.byPath.get(path);
		if (file === undefined) continue;
		const assignment = fileAssignment(state, file);
		for (const [number, { touched, ...row }] of rows.entries()) {
			const groups = new Map<GroupKeyId, Listing>();
			// The added lines first: a row goes to where its declaration is now.
			groupsOf(touched.new, assignment.new, 'new', view, groups);
			groupsOf(touched.old, assignment.old, 'old', view, groups);
			for (const [id, { key: group, at }] of groups) {
				const key = `${id}\u0000${path}`;
				let part = parts.get(key);
				if (part === undefined) {
					part = { group, path, rows: [] };
					parts.set(key, part);
				}
				const others = [...groups].flatMap(([other, g]) => (other === id ? [] : [g.key]));
				part.rows.push({ number, row, at, others });
			}
		}
	}
	return [...parts.values()];
}
