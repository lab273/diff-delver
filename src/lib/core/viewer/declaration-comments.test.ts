/**
 * Commenting on a row of Declarations changed (`declaration-comments.ts`):
 * the side and lines a row's comment is on, which comments are drawn under
 * the row, and the words over its box.
 */
import { describe, expect, it } from 'vitest';
import { lineNumberOf } from '../line-number.tiny.ts';
import type { Side } from '../side.tiny.ts';
import {
	commentSide,
	headerLines,
	LONGEST_SHOWN_HEADER,
	onHeaderLines,
	onTheLinesOf,
	shortHeader,
	type CommentedRow
} from './declaration-comments.ts';

function row(kind: string, side: Side, lines: readonly number[], header = 'fun total(): Money') {
	return {
		state: { kind },
		name: 'total',
		header,
		headerAt: lines.map((line) => ({ line: lineNumberOf(line) })),
		side
	} satisfies CommentedRow;
}

const at = (side: Side, first: number, last: number) => ({
	side,
	first: lineNumberOf(first),
	last: lineNumberOf(last)
});

describe('the side and lines of a row’s comment', () => {
	it('is the head for a declaration the change keeps, adds, renames or moves', () => {
		for (const kind of ['added', 'changed', 'signature changed', 'renamed', 'moved']) {
			expect(commentSide({ state: { kind } })).toBe('new');
			expect(headerLines(row(kind, 'new', [4]))).toEqual(at('new', 4, 4));
		}
	});

	it('is the base for a removed declaration', () => {
		expect(commentSide({ state: { kind: 'removed' } })).toBe('old');
		expect(headerLines(row('removed', 'old', [11]))).toEqual(at('old', 11, 11));
	});

	it('runs from the header’s first line to its last', () => {
		expect(headerLines(row('changed', 'new', [7, 8, 9]))).toEqual(at('new', 7, 9));
	});

	it('is none where the header is on the other side, so no comment goes on the wrong lines', () => {
		expect(headerLines(row('removed', 'new', [4]))).toBeUndefined();
		expect(headerLines(row('added', 'old', [4]))).toBeUndefined();
		expect(headerLines(row('changed', 'new', []))).toBeUndefined();
	});
});

describe('which comments are drawn under a row', () => {
	const lines = at('new', 7, 9);

	it('are those on exactly its header’s lines, on its side', () => {
		expect(onHeaderLines(at('new', 7, 9), lines)).toBe(true);
	});

	it('are not those on more, fewer or other lines, or the other side', () => {
		expect(onHeaderLines(at('new', 7, 10), lines)).toBe(false);
		expect(onHeaderLines(at('new', 8, 9), lines)).toBe(false);
		expect(onHeaderLines(at('new', 7, 7), lines)).toBe(false);
		expect(onHeaderLines(at('old', 7, 9), lines)).toBe(false);
	});
});

describe('the words over a row’s comment', () => {
	it('name the header on one line, its parameters shortened', () => {
		expect(
			onTheLinesOf({
				name: 'total',
				header: 'fun total(\n    discount: Discount? = null\n): Money'
			})
		).toBe('On the lines of fun total(…): Money');
	});

	it('cut a long header short', () => {
		const header = `class Cart : ${'Shopping'.repeat(20)}`;
		const shown = shortHeader({ name: 'Cart', header });
		expect(shown).toHaveLength(LONGEST_SHOWN_HEADER);
		expect(shown.endsWith('…')).toBe(true);
	});
});
