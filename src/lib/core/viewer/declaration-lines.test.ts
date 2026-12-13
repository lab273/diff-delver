/**
 * How the Declarations changed panel is laid out (`declaration-lines.ts`):
 * a group's rows in the order they are read, files in the group's order and
 * line by line within each, gathered by file under its name; rows next to
 * each other that a container holds under one muted line for it, shown again
 * where the container is met again; rows next to each other in one file with
 * the same state one run; and a long panel folded to its first rows with the
 * count of the rest.
 */
import { describe, expect, it } from 'vitest';
import {
	FIRST_ROWS,
	inReadingOrder,
	MOST_ROWS_SHOWN,
	panelLines,
	rowLimit,
	runsOf,
	type PanelRow,
	type PlacedRow
} from './declaration-lines.ts';

const cart = { kind: 'class', name: 'Cart' } as const;
const order = { kind: 'class', name: 'Order' } as const;

let numbers = 0;
function row(
	name: string,
	at: number,
	containers: PanelRow['containers'] = [],
	state: PanelRow['state']['kind'] = 'added'
): PanelRow {
	numbers += 1;
	return { kind: 'function', name, number: numbers, order: at, state: { kind: state }, containers };
}

/** Each line as text: a file's name, a muted container, or a row, indented by its depth, with its file. */
function said(rows: readonly PlacedRow<PanelRow, string>[], limit?: number) {
	const { lines, more } = panelLines(rows, limit);
	return {
		lines: lines.map((line) => {
			const indent = '  '.repeat(line.depth);
			switch (line.kind) {
				case 'file':
					return `[${line.path}]${line.first ? ' first' : ''}`;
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

	it('gathers a file listed twice where it is first', () => {
		const placed = inReadingOrder([
			{ path: 'A.kt', rows: [row('a2', 9)] },
			{ path: 'B.kt', rows: [row('b', 1)] },
			{ path: 'A.kt', rows: [row('a1', 2)] }
		]);
		expect(placed.map((p) => `${p.path} ${p.row.name}`)).toEqual(['A.kt a1', 'A.kt a2', 'B.kt b']);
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
				{
					path: 'Cart.kt',
					row: { ...cart, number: 99, order: 3, state: { kind: 'added' }, containers: [] }
				},
				{ path: 'Cart.kt', row: row('add', 4, [cart]) }
			])
		).toEqual({
			lines: [
				'[Cart.kt] first',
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
			'[Cart.kt] first',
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
		).toEqual(['[A.kt] first', '(Cart) A.kt', '  a A.kt', '[B.kt]', '(Cart) B.kt', '  b B.kt']);
	});

	it('names each file once, where its rows start', () => {
		expect(
			said([
				{ path: 'A.kt', row: row('a', 1) },
				{ path: 'A.kt', row: row('b', 2) },
				{ path: 'B.kt', row: row('c', 1) }
			]).lines
		).toEqual(['[A.kt] first', 'a A.kt', 'b A.kt', '[B.kt]', 'c B.kt']);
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
		expect(lines).toHaveLength(FIRST_ROWS + 1);
		expect(more).toBe(13 - FIRST_ROWS);
	});
});

describe('the runs of Declarations changed', () => {
	/** Each row's name with where it is in its run: `[` its first, `]` its last. */
	function runs(
		rows: readonly PlacedRow<PanelRow, string>[],
		limit?: number,
		endsAfter?: (name: string) => boolean
	): string[] {
		const { lines } = panelLines(rows, limit);
		const places = runsOf(lines, endsAfter && ((line) => endsAfter(line.row.name)));
		return lines.flatMap((line, at) => {
			const place = places[at];
			if (line.kind !== 'row') {
				expect(place).toBeUndefined();
				return [];
			}
			if (place === undefined) throw new Error('a row with no place in a run');
			return [`${place.first ? '[' : ''}${line.row.name}${place.last ? ']' : ''}`];
		});
	}

	const placed = (path: string, r: PanelRow) => ({ path, row: r });

	it('takes rows next to each other with the same state as one run', () => {
		expect(
			runs([
				placed('A.kt', row('a', 1)),
				placed('A.kt', row('b', 2)),
				placed('A.kt', row('c', 3)),
				placed('A.kt', row('d', 4, [], 'removed')),
				placed('A.kt', row('e', 5))
			])
		).toEqual(['[a', 'b', 'c]', '[d]', '[e]']);
	});

	it('makes a single row a run of its own', () => {
		expect(runs([placed('A.kt', row('a', 1, [], 'changed'))])).toEqual(['[a]']);
	});

	it('takes renamed rows, and moved rows, as runs, whatever each was from', () => {
		expect(
			runs([
				placed('A.kt', row('a', 1, [], 'renamed')),
				placed('A.kt', row('b', 2, [], 'renamed')),
				placed('A.kt', row('c', 3, [], 'moved')),
				placed('A.kt', row('d', 4, [], 'moved'))
			])
		).toEqual(['[a', 'b]', '[c', 'd]']);
	});

	it('ends a run at another file', () => {
		expect(
			runs([placed('A.kt', row('a', 1)), placed('A.kt', row('b', 2)), placed('B.kt', row('c', 1))])
		).toEqual(['[a', 'b]', '[c]']);
	});

	it('ends a run at a container’s line, and at a row that is a container', () => {
		const cartRow: PanelRow = {
			...cart,
			number: 99,
			order: 3,
			state: { kind: 'added' },
			containers: []
		};
		expect(
			runs([
				placed('A.kt', row('a', 1)),
				placed('A.kt', row('b', 2, [cart])),
				placed('A.kt', row('c', 3, [cart])),
				placed('A.kt', cartRow),
				placed('A.kt', row('d', 4, [cart]))
			])
		).toEqual(['[a]', '[b', 'c]', '[Cart]', '[d]']);
	});

	it('ends a run after a row the page draws something under', () => {
		expect(
			runs(
				[placed('A.kt', row('a', 1)), placed('A.kt', row('b', 2)), placed('A.kt', row('c', 3))],
				undefined,
				(name) => name === 'a'
			)
		).toEqual(['[a]', '[b', 'c]']);
	});

	it('works out runs on the rows shown', () => {
		const rows = Array.from({ length: 13 }, (_, i) => placed('A.kt', row(`f${String(i)}`, i)));
		const shown = runs(rows, FIRST_ROWS);
		expect(shown).toHaveLength(FIRST_ROWS);
		expect(shown.at(-1)).toBe(`f${String(FIRST_ROWS - 1)}]`);
	});
});
