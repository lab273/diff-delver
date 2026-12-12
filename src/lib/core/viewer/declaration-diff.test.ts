/**
 * Declarations changed drawn as a diff (`declaration-diff.ts`): added and
 * removed headers as added and removed lines, a signature change or a rename
 * as its old header over its new one, lined up, with the words changed
 * marked, both side by side on one row; plain lines with both numbers; a
 * container muted; long headers shortened; one line a row on a phone but a
 * signature change whole; and the names a header uses found where they are
 * drawn.
 */
import { describe, expect, it } from 'vitest';
import {
	drawContainer,
	drawRow,
	fileLinesOf,
	FIRST_HEADER_LINES,
	MOST_HEADER_LINES,
	nameIn,
	placedNames,
	type DrawnLine,
	type DrawnRow,
	type WrittenAt
} from './declaration-diff.ts';

/** Where each line of a header is written, from `line`, the first at `column`. */
function at(header: string, line: number, column = 0): readonly WrittenAt[] {
	return header.split('\n').map((_, i) => ({ line: line + i, column: i === 0 ? column : 0 }));
}

function row(more: Partial<DrawnRow<string>> & Pick<DrawnRow<string>, 'state'>): DrawnRow<string> {
	const header = more.header ?? 'fun total(): Money';
	return {
		name: 'total',
		header,
		headerAt: at(header, 4, 4),
		headerLead: '    ',
		side: 'new',
		before: null,
		...more
	};
}

/** A line as text: its numbers, its marker, what is drawn with the changed words in [] and its own name in {}. */
function said(line: DrawnLine<string> | undefined): string {
	if (line === undefined) return '';
	const marker = { added: '+', removed: '-', plain: ' ', context: '.' }[line.kind];
	let text = '';
	for (let i = 0; i < line.shown.text.length; i += 1) {
		const starts = (r: { start: number } | undefined) => r?.start === i;
		const ends = (r: { start: number; length: number } | undefined) =>
			r !== undefined && r.start + r.length === i + 1;
		if (line.changed.some(starts)) text += '[';
		if (starts(line.own)) text += '{';
		text += line.shown.text.charAt(i);
		if (ends(line.own)) text += '}';
		if (line.changed.some(ends)) text += ']';
	}
	const old = `${String(line.old ?? '')}${line.elsewhere === undefined ? '' : `@${line.elsewhere}`}`;
	return `${old}|${String(line.new ?? '')}|${marker}${text}`;
}

describe('Declarations changed drawn as a diff', () => {
	it('draws an added declaration as an added line, indented as in the code, its name marked', () => {
		const drawn = drawRow(row({ state: { kind: 'added' } }), 'Cart.kt', false);
		expect(drawn.lines.map(said)).toEqual(['|4|+    fun {total}(): Money']);
		expect(drawn.pairs).toEqual([{ old: undefined, new: drawn.lines[0] }]);
	});

	it('draws a removed declaration as a removed line with its old number', () => {
		const drawn = drawRow(row({ side: 'old', state: { kind: 'removed' } }), 'Cart.kt', false);
		expect(drawn.lines.map(said)).toEqual(['4||-    fun {total}(): Money']);
		expect(drawn.pairs).toEqual([{ old: drawn.lines[0], new: undefined }]);
	});

	it('draws a signature change as its old header removed over its new one added, lined up, the words changed marked', () => {
		const header = 'fun total(discount: Discount? = null): Money';
		const drawn = drawRow(
			row({
				header,
				headerAt: at(header, 5, 4),
				state: { kind: 'signature changed', old: 'fun total(): Money' },
				before: {
					path: 'Cart.kt',
					header: 'fun total(): Money',
					headerAt: at('', 4, 4),
					headerLead: '    '
				}
			}),
			'Cart.kt',
			false
		);
		expect(drawn.lines.map(said)).toEqual([
			'4||-    fun {total}(): Money',
			'|5|+    fun {total}([discount: Discount? = null]): Money'
		]);
		expect(drawn.lines.map((line) => line.header)).toEqual(['old', 'own']);
		expect(drawn.lines[0]?.source?.side).toBe('old');
		// Side by side, the two are one row.
		expect(drawn.pairs).toEqual([{ old: drawn.lines[0], new: drawn.lines[1] }]);
	});

	it('marks a rename’s old and new names, and takes its old header from where it was', () => {
		const drawn = drawRow(
			row({
				name: 'emptied',
				header: 'fun emptied(): Cart',
				headerAt: at('', 12, 4),
				state: { kind: 'renamed', from: 'clear' },
				before: {
					path: 'Cart.kt',
					header: 'fun clear(): Cart',
					headerAt: at('', 11, 4),
					headerLead: '    '
				}
			}),
			'Cart.kt',
			false
		);
		expect(drawn.lines.map(said)).toEqual([
			'11||-    fun [{clear}](): Cart',
			'|12|+    fun [{emptied}](): Cart'
		]);
	});

	it('draws a declaration changed only in its body, or moved, as plain lines with both numbers', () => {
		const drawn = drawRow(
			row({
				state: { kind: 'changed' },
				before: {
					path: 'Cart.kt',
					header: 'fun total(): Money',
					headerAt: at('', 3, 4),
					headerLead: '    '
				}
			}),
			'Cart.kt',
			false
		);
		expect(drawn.lines.map(said)).toEqual(['3|4|     fun {total}(): Money']);
		expect(drawn.pairs).toEqual([{ old: drawn.lines[0], new: drawn.lines[0] }]);
	});

	it('gives a line only its own file’s old numbers: none for one moved from another file', () => {
		const moved = drawRow(
			row({
				state: { kind: 'moved' },
				before: {
					path: 'Util.kt',
					header: 'fun total(): Money',
					headerAt: at('', 40, 4),
					headerLead: '    '
				}
			}),
			'Cart.kt',
			false
		);
		expect(moved.lines.map(said)).toEqual(['|4|     fun {total}(): Money']);
		const renamed = drawRow(
			row({
				name: 'emptied',
				header: 'fun emptied(): Cart',
				state: { kind: 'renamed', from: 'clear' },
				before: {
					path: 'Util.kt',
					header: 'fun clear(): Cart',
					headerAt: at('', 40, 4),
					headerLead: '    '
				}
			}),
			'Cart.kt',
			false
		);
		expect(renamed.lines.map(said)).toEqual([
			'40@Util.kt||-    fun [{clear}](): Cart',
			'|4|+    fun [{emptied}](): Cart'
		]);
	});

	it('pairs a header’s old numbers line by line only where each line reads as it did, or else numbers its first line alone', () => {
		const header = 'fun total(\n    a: Int,\n): Money';
		const drawnFrom = (old: string): readonly string[] =>
			drawRow(
				row({
					header,
					headerAt: at(header, 4, 4),
					state: { kind: 'changed' },
					before: { path: 'Cart.kt', header: old, headerAt: at(old, 3, 4), headerLead: '    ' }
				}),
				'Cart.kt',
				false
			).lines.map(said);
		// The same lines, indented otherwise: each has its old number.
		expect(drawnFrom('fun total(\n        a: Int,\n    ): Money')).toEqual([
			'3|4|     fun {total}(',
			'4|5|     a: Int,',
			'5|6| ): Money'
		]);
		// Written over other lines.
		expect(drawnFrom('fun total(a: Int): Money')).toEqual([
			'3|4|     fun {total}(',
			'|5|     a: Int,',
			'|6| ): Money'
		]);
		// As many lines, but broken in other places.
		expect(drawnFrom('fun total(a:\n    Int,\n): Money')).toEqual([
			'3|4|     fun {total}(',
			'|5|     a: Int,',
			'|6| ): Money'
		]);
	});

	it('draws a header over its lines, each with its number, and shortens one past a few lines', () => {
		const header = 'fun total(\n    a: Int,\n    b: Int,\n): Money';
		expect(
			drawRow(
				row({ header, headerAt: at(header, 4), headerLead: '', state: { kind: 'added' } }),
				'C.kt',
				false
			).lines.map(said)
		).toEqual(['|4|+fun {total}(', '|5|+    a: Int,', '|6|+    b: Int,', '|7|+): Money']);
		const long = [
			'fun total(',
			...Array.from({ length: 8 }, (_, i) => `    p${String(i)}: Int,`),
			')'
		].join('\n');
		const lines = drawRow(
			row({ header: long, headerAt: at(long, 1), headerLead: '', state: { kind: 'added' } }),
			'C.kt',
			false
		).lines;
		expect(long.split('\n').length).toBeGreaterThan(MOST_HEADER_LINES);
		expect(lines).toHaveLength(FIRST_HEADER_LINES + 1);
		expect(said(lines.at(-1))).toBe('||+    …');
	});

	it('draws one line a row on a phone, its parameters shortened, but a signature change whole', () => {
		const header = 'fun total(discount: Discount? = null): Money';
		expect(
			drawRow(row({ header, state: { kind: 'added' } }), 'Cart.kt', true).lines.map(said)
		).toEqual(['|4|+    fun {total}(…): Money']);
		const multi = 'fun total(\n    discount: Discount,\n): Money';
		const signature = drawRow(
			row({
				header: multi,
				headerAt: at(multi, 5, 4),
				state: { kind: 'signature changed', old: 'fun total(): Money' },
				before: {
					path: 'Cart.kt',
					header: 'fun total(): Money',
					headerAt: at('', 4, 4),
					headerLead: '    '
				}
			}),
			'Cart.kt',
			true
		);
		expect(signature.lines.map(said)).toEqual([
			'4||-    fun {total}(): Money',
			'|5|+    fun {total}(',
			'|6|+    [discount: Discount,]',
			'|7|+): Money'
		]);
	});

	it('draws a container as one muted line with both numbers, indented as in the code', () => {
		const container = {
			name: 'Cart',
			header: 'class Cart(\n    val items: List<Item>,\n)',
			old: 3,
			new: 3,
			column: 0,
			lead: ''
		};
		expect(said(drawContainer(container, false, 'new', 'Cart.kt'))).toBe(
			'3|3|.class {Cart}( val items: List<Item>, )'
		);
		expect(
			said(drawContainer({ ...container, column: 4, lead: '    ' }, true, 'new', 'Cart.kt'))
		).toBe('3|3|.    class {Cart}(…)');
		// Indented with a tab in its file, it is indented with the tab.
		expect(
			said(drawContainer({ ...container, column: 1, lead: '\t' }, true, 'new', 'Cart.kt'))
		).toBe('3|3|.\tclass {Cart}(…)');
	});

	it('finds the names on a container’s first line, whose place alone is known, on its row’s side', () => {
		const container = {
			name: 'Cart',
			header: 'class Cart(items: List<Item>) :\n    Priced',
			old: 2,
			new: 3,
			column: 4,
			lead: '    '
		};
		const line = drawContainer(container, false, 'old', 'Cart.kt');
		expect(line.source?.side).toBe('old');
		expect(fileLinesOf(line)).toEqual([2]);
		const names = new Map([
			[
				2,
				[
					{ name: 'List', column: 22 },
					{ name: 'Item', column: 27 }
				]
			]
		]);
		expect(placedNames(line, (at) => names.get(at)).map((n) => [n.name, n.start])).toEqual([
			['List', 22],
			['Item', 27]
		]);
		// Not on its row's side, it has nothing to look names up in.
		expect(drawContainer({ ...container, old: null }, false, 'old', 'Cart.kt').source).toBe(
			undefined
		);
	});

	it('indents a header’s first line with the tabs its file has there, so it lines up with the lines after it', () => {
		const header = 'async of(\n\t\tside: Side,\n\t): Promise<X>';
		const drawn = drawRow(
			row({
				name: 'of',
				header,
				headerAt: at(header, 10, 1),
				headerLead: '\t',
				state: { kind: 'added' }
			}),
			'names.ts',
			false
		);
		expect(drawn.lines.map(said)).toEqual([
			'|10|+\tasync {of}(',
			'|11|+\t\tside: Side,',
			'|12|+\t): Promise<X>'
		]);
	});

	it('finds a name as a word of its own', () => {
		expect(nameIn('fun totals(total: Int)', 'total')).toBe(11);
		expect(nameIn('fun x()', 'total')).toBeUndefined();
	});

	it('finds the names a line uses where they are drawn, leaving out those past the header', () => {
		const header = 'fun total(\n    discount: Discount?,\n): Money';
		const [first, second, third] = drawRow(
			row({ header, headerAt: at(header, 4, 4), state: { kind: 'added' } }),
			'Cart.kt',
			false
		).lines;
		const names = new Map([
			// `compute` is on the line, past the header's end.
			[
				6,
				[
					{ name: 'Money', column: 3 },
					{ name: 'compute', column: 11 }
				]
			],
			[5, [{ name: 'Discount', column: 14 }]],
			// Not where the header has it, as when a comment was taken out before it.
			[4, [{ name: 'Wrong', column: 9 }]]
		]);
		const on = (line: number) => names.get(line);
		expect(first === undefined ? [] : placedNames(first, on)).toEqual([]);
		expect(second === undefined ? [] : placedNames(second, on)).toEqual([
			{ name: 'Discount', start: 14, line: 5, column: 14 }
		]);
		expect(third === undefined ? [] : placedNames(third, on)).toEqual([
			{ name: 'Money', start: 3, line: 6, column: 3 }
		]);
		// One line on a phone shows names of all the header's lines.
		const [one] = drawRow(
			row({ header, headerAt: at(header, 4, 4), state: { kind: 'changed' } }),
			'Cart.kt',
			true
		).lines;
		if (one === undefined) throw new Error('no line');
		expect(fileLinesOf(one)).toEqual([4, 6]);
		expect(placedNames(one, on).map((n) => n.name)).toEqual(['Money']);
	});
});
