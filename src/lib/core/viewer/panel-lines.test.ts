/**
 * How the Declarations changed panel is laid out (`declaration-lines.ts`):
 * a group's rows in the order they are read, files in the group's order and
 * line by line within each, not gathered by file; rows next to each other
 * that a container holds under one muted line for it, shown again where the
 * container is met again; and a long panel folded to its first rows with the
 * count of the rest.
 */
import { describe, expect, it } from 'vitest';
import {
	FIRST_ROWS,
	inReadingOrder,
	MOST_ROWS_SHOWN,
	panelLines,
	rowLimit,
	type PanelRow,
	type PlacedRow
} from './declaration-lines.ts';

const cart = { kind: 'class', name: 'Cart' } as const;
const order = { kind: 'class', name: 'Order' } as const;

let numbers = 0;
function row(name: string, at: number, containers: PanelRow['containers'] = []): PanelRow {
	numbers += 1;
	return { kind: 'function', name, number: numbers, order: at, containers };
}

/** Each line as text: a muted container, or a row, indented by its depth, with its file. */
function said(rows: readonly PlacedRow<PanelRow, string>[], limit?: number) {
	const { lines, more } = panelLines(rows, limit);
	return {
		lines: lines.map((line) => {
			const indent = '  '.repeat(line.depth);
			switch (line.kind) {
				case 'container': {
					const holder = line.of.containers[line.depth];
					return `${indent}(${holder?.name ?? ''}) ${line.path}`;
				}
				case 'row':
					return `${indent}${line.row.name} ${line.path}`;
			}
		}),
		more
	};
}

describe('the order of Declarations changed', () => {
	it('takes files in the group’s reading order, and each file’s rows line by line', () => {
		const placed = inReadingOrder([
			{ path: 'B.kt', rows: [row('late', 40), row('early', 3)] },
			{ path: 'A.kt', rows: [row('first', 1)] }
		]);
		expect(placed.map((p) => `${p.path} ${p.row.name}`)).toEqual([
			'B.kt early',
			'B.kt late',
			'A.kt first'
		]);
	});

	it('keeps a file’s own order where two rows start at the same line', () => {
		const a = row('a', 5);
		const b = row('b', 5);
		expect(inReadingOrder([{ path: 'A.kt', rows: [b, a] }]).map((p) => p.row.name)).toEqual([
			'a',
			'b'
		]);
	});
});

describe('the lines of Declarations changed', () => {
	it('shows a container once above the rows next to each other it holds, and a row that is a container holds its own', () => {
		expect(
			said([
				{ path: 'Cart.kt', row: row('total', 1, [cart]) },
				{ path: 'Cart.kt', row: row('count', 2, [cart]) },
				{ path: 'Cart.kt', row: { ...cart, number: 99, order: 3, containers: [] } },
				{ path: 'Cart.kt', row: row('add', 4, [cart]) }
			])
		).toEqual({
			lines: [
				'(Cart) Cart.kt',
				'  total Cart.kt',
				'  count Cart.kt',
				'Cart Cart.kt',
				'  add Cart.kt'
			],
			more: 0
		});
	});

	it('shows a container again where it is met again further on', () => {
		expect(
			said([
				{ path: 'Cart.kt', row: row('total', 1, [cart]) },
				{ path: 'Cart.kt', row: row('place', 2, [order]) },
				{ path: 'Cart.kt', row: row('count', 3, [cart]) }
			]).lines
		).toEqual([
			'(Cart) Cart.kt',
			'  total Cart.kt',
			'(Order) Cart.kt',
			'  place Cart.kt',
			'(Cart) Cart.kt',
			'  count Cart.kt'
		]);
	});

	it('takes a container of the same name in another file as another container', () => {
		expect(
			said([
				{ path: 'A.kt', row: row('a', 1, [cart]) },
				{ path: 'B.kt', row: row('b', 1, [cart]) }
			]).lines
		).toEqual(['(Cart) A.kt', '  a A.kt', '(Cart) B.kt', '  b B.kt']);
	});

	it('folds a long panel to its first rows, and says how many more', () => {
		expect(rowLimit(MOST_ROWS_SHOWN, false)).toBe(Number.POSITIVE_INFINITY);
		expect(rowLimit(MOST_ROWS_SHOWN + 1, false)).toBe(FIRST_ROWS);
		expect(rowLimit(MOST_ROWS_SHOWN + 1, true)).toBe(Number.POSITIVE_INFINITY);
		const rows = Array.from({ length: 13 }, (_, i) => ({
			path: 'A.kt',
			row: row(`f${String(i)}`, i)
		}));
		const { lines, more } = said(rows, FIRST_ROWS);
		expect(lines).toHaveLength(FIRST_ROWS);
		expect(more).toBe(13 - FIRST_ROWS);
	});
});
