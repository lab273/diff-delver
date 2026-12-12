/**
 * How the Declarations changed block is laid out (DESIGN 8.7): each file's
 * rows in the order of its lines, each under what holds it, with a container
 * that is not itself listed shown once, muted, for context, and a file's name
 * before its rows when the block lists more than one file. A long block
 * shows its first rows and says how many more there are.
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
