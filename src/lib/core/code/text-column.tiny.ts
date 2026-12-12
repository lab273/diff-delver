import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/** Where on a line of a file's text something is written: from 0, in UTF-16 units. */
export type TextColumn = Tiny<number, 'TextColumn'>;

export interface InvalidTextColumn {
	readonly kind: 'InvalidTextColumn';
	readonly value: number;
}

/** Accepts a whole number from 0. */
export function parseTextColumn(value: number): Result<TextColumn, InvalidTextColumn> {
	if (!Number.isSafeInteger(value) || value < 0) {
		return err({ kind: 'InvalidTextColumn', value });
	}
	return ok(value as TextColumn);
}

/** A column known to be valid, such as one tree-sitter gave; throws otherwise. */
export function textColumnOf(value: number): TextColumn {
	const parsed = parseTextColumn(value);
	if (!parsed.ok) throw new RangeError(`Not a column: ${String(value)}`);
	return parsed.value;
}
