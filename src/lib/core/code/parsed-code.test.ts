/** The lines a tree's error and missing nodes are on. */
import { describe, expect, it } from 'vitest';
import { errorLinesOf, type ErrorSpan } from './parsed-code.ts';

function span(startRow: number, startColumn: number, endRow: number, endColumn: number): ErrorSpan {
	return { start: { row: startRow, column: startColumn }, end: { row: endRow, column: endColumn } };
}

describe('the lines with errors', () => {
	it('are every line a span is on, counted from 1, in order and each once', () => {
		expect(errorLinesOf([span(4, 2, 6, 3), span(0, 0, 0, 5), span(5, 0, 5, 1)], 10)).toEqual([
			1, 5, 6, 7
		]);
	});

	it('leave out the line a span ends at the start of, unless it starts there too', () => {
		expect(errorLinesOf([span(2, 3, 4, 0)], 10)).toEqual([3, 4]);
		// A missing node: no width, at the start of a line.
		expect(errorLinesOf([span(7, 0, 7, 0)], 10)).toEqual([8]);
	});

	it('put a span past the last line on the last line, and find none in an empty file', () => {
		expect(errorLinesOf([span(3, 0, 3, 0)], 3)).toEqual([3]);
		expect(errorLinesOf([span(0, 0, 0, 0)], 0)).toEqual([]);
		expect(errorLinesOf([], 5)).toEqual([]);
	});
});
