/**
 * How the Declarations changed block is laid out (`declaration-lines.ts`):
 * a container not listed shown once for context above what it holds, a
 * file's name only when the block has more than one, and a long block
 * folded to its first rows with the count of the rest.
 */
import { describe, expect, it } from 'vitest';
import {
	blockLines,
	FIRST_ROWS,
	MOST_ROWS_SHOWN,
	rowLimit,
	type LaidRow
} from './declaration-lines.ts';

const cart = { kind: 'class', name: 'Cart', header: 'class Cart' } as const;

function row(name: string, containers: LaidRow['containers'] = []): LaidRow {
	return { kind: 'function', name, header: `fun ${name}()`, containers };
}

/** Each line as text: a file, a muted container, or a row, indented by its depth. */
function said(files: Parameters<typeof blockLines<LaidRow, string>>[0], limit?: number) {
	const { lines, more } = blockLines(files, limit);
	return {
		lines: lines.map((line) => {
			switch (line.kind) {
				case 'file':
					return `[${line.path}]`;
				case 'context':
					return `${'  '.repeat(line.depth)}(${line.header})`;
				case 'row':
					return `${'  '.repeat(line.depth)}${line.row.header}`;
			}
		}),
		more
	};
}

describe('the lines of Declarations changed', () => {
	it('shows a container once, above what it holds, and a row that is a container holds its own', () => {
		expect(
			said([
				{
					path: 'Cart.kt',
					rows: [
						row('total', [cart]),
						row('count', [cart]),
						{ ...cart, containers: [] },
						row('add', [cart])
					]
				}
			])
		).toEqual({
			lines: ['(class Cart)', '  fun total()', '  fun count()', 'class Cart', '  fun add()'],
			more: 0
		});
	});

	it('names each file only when there is more than one', () => {
		expect(
			said([
				{ path: 'A.kt', rows: [row('a')] },
				{ path: 'B.kt', rows: [] }
			]).lines
		).toEqual(['fun a()']);
		expect(
			said([
				{ path: 'A.kt', rows: [row('a')] },
				{ path: 'B.kt', rows: [row('b')] }
			]).lines
		).toEqual(['[A.kt]', 'fun a()', '[B.kt]', 'fun b()']);
	});

	it('folds a long block to its first rows, and says how many more', () => {
		expect(rowLimit(MOST_ROWS_SHOWN, false)).toBe(Number.POSITIVE_INFINITY);
		expect(rowLimit(MOST_ROWS_SHOWN + 1, false)).toBe(FIRST_ROWS);
		expect(rowLimit(MOST_ROWS_SHOWN + 1, true)).toBe(Number.POSITIVE_INFINITY);
		const rows = Array.from({ length: 13 }, (_, i) => row(`f${String(i)}`));
		const { lines, more } = said([{ path: 'A.kt', rows }], FIRST_ROWS);
		expect(lines).toHaveLength(FIRST_ROWS);
		expect(more).toBe(5);
	});
});
