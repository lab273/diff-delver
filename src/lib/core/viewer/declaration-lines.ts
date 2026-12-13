/**
 * How the Declarations changed panel is laid out (DESIGN 8.7): a group's rows
 * in the order they are read, gathered by file. Its files come in the group's
 * reading order, each once, its rows together under its name; within a file
 * each row comes where its first change in the group is, line by line
 * (`order`, from `code/declaration-places.ts`). Rows next to each other that a
 * container holds sit under one muted line for the container, which is not
 * itself listed; a container met again further on is shown again there, and a
 * row that holds the rows after it is their container. Rows next to each
 * other in one file with the same state are one run, tagged once (`runsOf`).
 * A long panel shows its first rows and says how many more there are.
 */
import type { DefinitionKind } from '../code/tags.ts';
import type { DeclarationState } from '../code/declarations.ts';

/** Past this many rows a panel shows only its first `FIRST_ROWS`. */
export const MOST_ROWS_SHOWN = 12;
export const FIRST_ROWS = 8;

function keyOf(kind: DefinitionKind, name: string): string {
	return `${kind}\u0000${name}`;
}

/** The limit a panel of `count` rows is shown with, unfolded or not. */
export function rowLimit(count: number, unfolded: boolean): number {
	return unfolded || count <= MOST_ROWS_SHOWN ? Number.POSITIVE_INFINITY : FIRST_ROWS;
}

/** What the panel's layout reads of a row. */
export interface PanelRow {
	readonly kind: DefinitionKind;
	readonly name: string;
	/** Its place among its file's rows, the same in every group: what tells two rows apart. */
	readonly number: number;
	/** Where its first change in the group is among its file's lines. */
	readonly order: number;
	/** Its state, whose kind a run of rows shares. */
	readonly state: { readonly kind: DeclarationState['kind'] };
	readonly containers: readonly {
		readonly kind: DefinitionKind;
		readonly name: string;
	}[];
}

/** A row of the panel, with the file it is in. */
export interface PlacedRow<R, P> {
	readonly path: P;
	readonly row: R;
}

export type PanelLine<R, P> =
	| {
			/** A file's name, once, at the start of its rows; `first` for the panel's first file. */
			readonly kind: 'file';
			readonly depth: 0;
			readonly path: P;
			readonly first: boolean;
	  }
	| {
			readonly kind: 'container';
			readonly depth: number;
			readonly path: P;
			/** The row it is shown above, whose container it is, at `depth` among them. */
			readonly of: R;
	  }
	| { readonly kind: 'row'; readonly depth: number; readonly path: P; readonly row: R };

/**
 * A group's rows in the order they are read, gathered by file: `files` in
 * the group's reading order, a file listed twice taken where it is first,
 * and each file's rows by where their first change is, then as the file
 * lists them.
 */
export function inReadingOrder<R extends PanelRow, P>(
	files: readonly { readonly path: P; readonly rows: readonly R[] }[]
): readonly PlacedRow<R, P>[] {
	const byFile = new Map<P, R[]>();
	for (const { path, rows } of files) {
		const held = byFile.get(path);
		if (held === undefined) byFile.set(path, [...rows]);
		else held.push(...rows);
	}
	return [...byFile].flatMap(([path, rows]) =>
		rows.toSorted((a, b) => a.order - b.order || a.number - b.number).map((row) => ({ path, row }))
	);
}

/**
 * The lines of a panel of `rows`, in the order given, the first `limit`
 * rows only, and how many rows are left out: each file's name where its
 * rows start, then its rows under what holds them. What holds a row is the
 * same as what held the row before only in the same file.
 */
export function panelLines<R extends PanelRow, P>(
	rows: readonly PlacedRow<R, P>[],
	limit = Number.POSITIVE_INFINITY
): { readonly lines: readonly PanelLine<R, P>[]; readonly more: number } {
	const lines: PanelLine<R, P>[] = [];
	let stack: readonly string[] = [];
	let file: { readonly path: P } | undefined;
	let shown = 0;
	for (const { path, row } of rows) {
		if (shown >= limit) break;
		if (file?.path !== path) {
			lines.push({ kind: 'file', depth: 0, path, first: file === undefined });
			stack = [];
			file = { path };
		}
		const chain = row.containers.map((c) => keyOf(c.kind, c.name));
		let common = 0;
		while (common < chain.length && stack[common] === chain[common]) common += 1;
		for (let depth = common; depth < row.containers.length; depth += 1) {
			lines.push({ kind: 'container', depth, path, of: row });
		}
		lines.push({ kind: 'row', depth: row.containers.length, path, row });
		stack = [...chain, keyOf(row.kind, row.name)];
		shown += 1;
	}
	return { lines, more: rows.length - shown };
}

/** Where a row is in its run: the run's first row shows its word, and its ends are rounded. */
export interface RunPlace {
	readonly first: boolean;
	readonly last: boolean;
}

/**
 * Each line's place in its run, by the line's index, for rows alone: rows
 * next to each other in one file, under the same container, with the same
 * state are one run. A container's line or a file's ends a run, as does a row
 * that holds the rows after it, and whatever the page draws under a row
 * (`endsAfter`), such as a comment.
 */
export function runsOf<R extends PanelRow, P>(
	lines: readonly PanelLine<R, P>[],
	endsAfter: (line: Extract<PanelLine<R, P>, { kind: 'row' }>) => boolean = () => false
): readonly (RunPlace | undefined)[] {
	const joins = lines.map((line, at) => {
		const before = lines[at - 1];
		return (
			line.kind === 'row' &&
			before?.kind === 'row' &&
			before.path === line.path &&
			before.depth === line.depth &&
			before.row.state.kind === line.row.state.kind &&
			!endsAfter(before)
		);
	});
	return lines.map((line, at) =>
		line.kind === 'row' ? { first: joins[at] !== true, last: joins[at + 1] !== true } : undefined
	);
}
