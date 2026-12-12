/**
 * Choosing among a line's names (`names-on-line.ts`): the one under the
 * pointer, the nearest to a tap, and each once for a menu.
 */
import { textColumnOf } from './text-column.tiny.ts';
import { describe, expect, it } from 'vitest';
import { parseCodeName } from './code-name.tiny.ts';
import { nameAt, namesOnce, nearestName, type NameOnLine } from './names-on-line.ts';

function on(name: string, column: number): NameOnLine {
	const parsed = parseCodeName(name);
	if (!parsed.ok) throw new Error(name);
	return { name: parsed.value, column: textColumnOf(column) };
}

// `return receipt(cart, max(cart.count(), 1))`
const LINE = [on('receipt', 9), on('cart', 17), on('max', 23), on('cart', 27), on('count', 32)];

describe('a line’s names', () => {
	it('finds the name written across a column, and none between names', () => {
		expect(nameAt(LINE, 9)).toEqual(on('receipt', 9));
		expect(nameAt(LINE, 15)).toEqual(on('receipt', 9));
		expect(nameAt(LINE, 16)).toBeUndefined();
		expect(nameAt(LINE, 25)).toEqual(on('max', 23));
		expect(nameAt([], 3)).toBeUndefined();
	});

	it('takes the nearest name to a tap, the first of two as near', () => {
		expect(nearestName(LINE, 0)).toEqual(on('receipt', 9));
		expect(nearestName(LINE, 21)).toEqual(on('cart', 17));
		expect(nearestName(LINE, 22)).toEqual(on('max', 23));
		expect(nearestName(LINE, 80)).toEqual(on('count', 32));
		expect(nearestName([on('a', 0), on('b', 2)], 1)).toEqual(on('a', 0));
		expect(nearestName([], 3)).toBeUndefined();
	});

	it('lists each name once, where it is first written', () => {
		expect(namesOnce(LINE)).toEqual([
			on('receipt', 9),
			on('cart', 17),
			on('max', 23),
			on('count', 32)
		]);
	});
});
