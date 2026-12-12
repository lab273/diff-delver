/**
 * The names a line of code uses, as the page chooses among them (DESIGN
 * 8.7): the one under the pointer, the one nearest a tap, and the line's
 * names each once, for a menu. A name's column counts from 0 in UTF-16
 * units, as the line's text does.
 */
import type { CodeName } from './code-name.tiny.ts';
import type { TextColumn } from './text-column.tiny.ts';

/** A name written on a line, where it starts. */
export interface NameOnLine {
	readonly name: CodeName;
	readonly column: TextColumn;
}

/** The name written across `column`, if one is. */
export function nameAt(names: readonly NameOnLine[], column: number): NameOnLine | undefined {
	return names.find((on) => column >= on.column && column < on.column + on.name.length);
}

/** How far `column` is from a name: 0 within it, else to its nearer end. */
function distance(on: NameOnLine, column: number): number {
	const last = on.column + on.name.length - 1;
	return column < on.column ? on.column - column : column > last ? column - last : 0;
}

/** The name nearest `column`, as a finger's tap takes it; the first of two as near. */
export function nearestName(names: readonly NameOnLine[], column: number): NameOnLine | undefined {
	let nearest: NameOnLine | undefined;
	for (const on of names) {
		if (nearest === undefined || distance(on, column) < distance(nearest, column)) nearest = on;
	}
	return nearest;
}

/** The line's names each once, where each is first written, in order. */
export function namesOnce(names: readonly NameOnLine[]): readonly NameOnLine[] {
	const seen = new Set<string>();
	return names.filter((on) => {
		if (seen.has(on.name)) return false;
		seen.add(on.name);
		return true;
	});
}
