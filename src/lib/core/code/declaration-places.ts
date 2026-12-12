/**
 * Where Declarations changed lists each row (DESIGN 8.7): in each group of
 * the view that holds any of the lines that decide it (`touched`), so a
 * declaration whose changed lines are split between sections is listed in
 * each, with the others named so the page can link to them, as a file's part
 * names the groups its other lines are in (DESIGN 4.3). Ignored lines list
 * nothing. Each listing has the place of the row's first change in the group
 * among its file's lines as a diff shows them (`order`), so the page lists a
 * group's rows in the order they are read, by file and then line by line.
 */
import type { Diff, DiffFile } from '../diff/diff.ts';
import { hunksOf } from '../diff/file-diff.ts';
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
	/**
	 * Where its first change in this group is among its file's lines, as the
	 * diff shows them one under another: a removed line before the added ones
	 * that replace it.
	 */
	readonly order: number;
	/** The other groups that list it, in the order of its lines. */
	readonly others: readonly GroupKey[];
}

/** The rows one file's part in one group lists. */
export interface PartDeclarations {
	readonly group: GroupKey;
	readonly path: RepoPath;
	readonly rows: readonly PlacedDeclaration[];
}

/** A group that lists a row, with the row's first changed line in it and where its first change is. */
interface Listing {
	readonly key: GroupKey;
	readonly at: { readonly side: Side; readonly line: LineNumber };
	order: number;
}

/** Where each changed line of a file is among its lines as the diff shows them, by side. */
type LineOrder = (side: Side, line: number) => number;

/** A file's changed lines' places, in the order of its hunks; a line not changed comes last. */
function lineOrderOf(file: DiffFile): LineOrder {
	const old = new Map<number, number>();
	const now = new Map<number, number>();
	let at = 0;
	for (const hunk of hunksOf(file.file)) {
		for (const line of hunk.lines) {
			if (line.kind === 'deleted') old.set(line.old, at);
			else if (line.kind === 'added') now.set(line.new, at);
			at += 1;
		}
	}
	return (side, line) => (side === 'old' ? old : now).get(line) ?? Number.MAX_SAFE_INTEGER;
}

/** The groups whose lines are among `lines`, in the order found, each with its first line there. */
function groupsOf(
	lines: RangeSet,
	map: RangeMap<Assignment>,
	side: Side,
	view: ViewKind,
	orderOf: LineOrder,
	into: Map<GroupKeyId, Listing>
): void {
	for (const segment of map.within(lines)) {
		const key = groupOf(view, segment.value);
		if (key.kind === 'ignored') continue;
		const id = groupKeyId(key);
		const order = orderOf(side, segment.first);
		const listed = into.get(id);
		if (listed === undefined) {
			into.set(id, { key, at: { side, line: lineNumberOf(segment.first) }, order });
		} else listed.order = Math.min(listed.order, order);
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
		const orderOf = lineOrderOf(file);
		for (const [number, { touched, ...row }] of rows.entries()) {
			const groups = new Map<GroupKeyId, Listing>();
			// The added lines first: a row goes to where its declaration is now.
			groupsOf(touched.new, assignment.new, 'new', view, orderOf, groups);
			groupsOf(touched.old, assignment.old, 'old', view, orderOf, groups);
			for (const [id, { key: group, at, order }] of groups) {
				const key = `${id}\u0000${path}`;
				let part = parts.get(key);
				if (part === undefined) {
					part = { group, path, rows: [] };
					parts.set(key, part);
				}
				const others = [...groups].flatMap(([other, g]) => (other === id ? [] : [g.key]));
				part.rows.push({ number, row, at, order, others });
			}
		}
	}
	return [...parts.values()];
}
