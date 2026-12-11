/**
 * What reading a file's code with its grammar finds (DESIGN 8.7), as the
 * daemon's code worker sends it back (`src/lib/server/code/`): whether the
 * syntax tree has errors and on which lines, and, for a language with a pack,
 * its tags (`tags.ts`): its definitions, references, imports and package.
 */
import { lineNumberOf, type LineNumber } from '../line-number.tiny.ts';
import type { CodeTags } from './tags.ts';

export interface ParsedCode {
	/** Whether the tree has an error or a missing node anywhere. */
	readonly hasErrors: boolean;
	/** The lines an error or missing node is on, in order, each once. */
	readonly errorLines: readonly LineNumber[];
	/** What its language's tag query found; undefined when the language has no pack. */
	readonly tags: CodeTags | undefined;
}

/** A place in a file as tree-sitter gives it: a row and a column, both from 0. */
export interface Point {
	readonly row: number;
	readonly column: number;
}

/** Where an error or missing node is: from its start to its end, which is past its last character. */
export interface ErrorSpan {
	readonly start: Point;
	readonly end: Point;
}

/**
 * The lines of a file of `lineCount` lines that the error spans are on, in
 * order and each once. A span ends where the character after it starts, so one
 * that ends at the start of a line is not on that line, unless it starts
 * there too, as a missing node does. A span past the last line, as a node
 * missing at the very end, is on the last line.
 */
export function errorLinesOf(
	spans: readonly ErrorSpan[],
	lineCount: number
): readonly LineNumber[] {
	if (lineCount < 1) return [];
	const lines = new Set<number>();
	const within = (row: number): number => Math.min(Math.max(row, 0), lineCount - 1) + 1;
	for (const { start, end } of spans) {
		const last = end.row > start.row && end.column === 0 ? end.row - 1 : end.row;
		const from = within(start.row);
		const to = within(Math.max(last, start.row));
		for (let line = from; line <= to; line += 1) lines.add(line);
	}
	return [...lines].sort((a, b) => a - b).map(lineNumberOf);
}
