/**
 * How the Declarations changed block is laid out (DESIGN 8.7): each file's
 * rows in the order of its lines, each under what holds it, with a container
 * that is not itself listed shown once, muted, for context, and a file's name
 * before its rows when the block lists more than one file. A long block
 * shows its first rows and says how many more there are.
 *
 * The panel apart from the code lists a group's rows in the order they are
 * read instead, not gathered by file (`inReadingOrder`, `panelLines`): its
 * files in the group's reading order, and within a file each row where its
 * first change in the group is, line by line (`order`, from
 * `code/declaration-places.ts`). Rows next to each other that a container
 * holds sit under one muted line for it; a container met again further on is
 * shown again there.
 */
import type { DefinitionKind } from '../code/tags.ts';

/** What the layout reads of a row. */
export interface LaidRow {
	readonly kind: DefinitionKind;
	readonly name: string;
	readonly header: string;
	readonly containers: readonly {
		readonly kind: DefinitionKind;
		readonly name: string;
		readonly header: string;
	}[];
}

export type BlockLine<R, P> =
	| { readonly kind: 'file'; readonly path: P }
	| {
			readonly kind: 'context';
			readonly depth: number;
			readonly header: string;
			readonly name: string;
			/** The row it is shown above, whose container it is, at `depth` among them. */
			readonly of: R;
	  }
	| { readonly kind: 'row'; readonly depth: number; readonly row: R };

/** Past this many rows a block shows only its first `FIRST_ROWS`. */
export const MOST_ROWS_SHOWN = 12;
export const FIRST_ROWS = 8;

function keyOf(kind: DefinitionKind, name: string): string {
	return `${kind}\u0000${name}`;
}

/**
 * The lines of a block of `files`' rows, the first `limit` rows only, and
 * how many rows are left out.
 */
export function blockLines<R extends LaidRow, P>(
	files: readonly { readonly path: P; readonly rows: readonly R[] }[],
	limit = Number.POSITIVE_INFINITY
): { readonly lines: readonly BlockLine<R, P>[]; readonly more: number } {
	const lines: BlockLine<R, P>[] = [];
	const named = files.filter((f) => f.rows.length > 0).length > 1;
	let shown = 0;
	let total = 0;
	for (const file of files) {
		if (file.rows.length === 0) continue;
		total += file.rows.length;
		if (shown >= limit) continue;
		if (named) lines.push({ kind: 'file', path: file.path });
		let stack: readonly string[] = [];
		for (const row of file.rows) {
			if (shown >= limit) break;
			const chain = row.containers.map((c) => keyOf(c.kind, c.name));
			let common = 0;
			while (common < chain.length && stack[common] === chain[common]) common += 1;
			for (let depth = common; depth < row.containers.length; depth += 1) {
				const holder = row.containers[depth];
				if (holder !== undefined) {
					lines.push({
						kind: 'context',
						depth,
						header: holder.header,
						name: holder.name,
						of: row
					});
				}
			}
			lines.push({ kind: 'row', depth: row.containers.length, row });
			stack = [...chain, keyOf(row.kind, row.name)];
			shown += 1;
		}
	}
	return { lines, more: total - shown };
}

/** The limit a block of `count` rows is shown with, folded or not. */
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
			readonly kind: 'container';
			readonly depth: number;
			readonly path: P;
			/** The row it is shown above, whose container it is, at `depth` among them. */
			readonly of: R;
	  }
	| { readonly kind: 'row'; readonly depth: number; readonly path: P; readonly row: R };

/**
 * A group's rows in the order they are read: `files` in the group's reading
 * order, and each file's rows by where their first change is, then as the
 * file lists them.
 */
export function inReadingOrder<R extends PanelRow, P>(
	files: readonly { readonly path: P; readonly rows: readonly R[] }[]
): readonly PlacedRow<R, P>[] {
	return files.flatMap(({ path, rows }) =>
		rows.toSorted((a, b) => a.order - b.order || a.number - b.number).map((row) => ({ path, row }))
	);
}

/**
 * The lines of a panel of `rows`, in the order given, the first `limit`
 * rows only, and how many rows are left out. What holds a row is the same
 * as what held the row before only in the same file.
 */
export function panelLines<R extends PanelRow, P>(
	rows: readonly PlacedRow<R, P>[],
	limit = Number.POSITIVE_INFINITY
): { readonly lines: readonly PanelLine<R, P>[]; readonly more: number } {
	const lines: PanelLine<R, P>[] = [];
	let stack: readonly string[] = [];
	let file: P | undefined;
	let shown = 0;
	for (const { path, row } of rows) {
		if (shown >= limit) break;
		if (file !== path) stack = [];
		file = path;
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
