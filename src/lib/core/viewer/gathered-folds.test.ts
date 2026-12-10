import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseLineText, type LineText } from '../line-text.tiny.ts';
import { gatheredAt, gatherFolds, type FoldableBlock } from './gathered-folds.ts';

function text(value: string): LineText {
	const parsed = parseLineText(value);
	if (!parsed.ok) throw new Error(value);
	return parsed.value;
}

type Block = FoldableBlock<string>;

/** `count` unchanged lines hidden, from line `first`. */
const hidden = (first: number, count: number): Block => ({
	kind: 'hidden',
	old: { first, last: first + count - 1 }
});

/** The part's own lines, the first block of its hunk when `heading` is given. */
const own = (heading = ''): Block => ({ kind: 'hunk', heading: text(heading) });

/** A fold of `changed` changed lines and `context` unchanged ones, of `places`. */
const fold = (
	places: readonly string[],
	changed: number,
	context: number,
	how: { readonly within?: boolean; readonly heading?: string } = {}
): Block => ({
	kind: 'elsewhere',
	heading: text(how.heading ?? ''),
	within: how.within ?? true,
	places,
	lines: [
		...Array.from({ length: changed }, () => ({ kind: 'added' as const })),
		...Array.from({ length: context }, () => ({ kind: 'context' as const }))
	]
});

const gather = (blocks: readonly Block[]) => gatherFolds(blocks, (place) => place);

describe('gathering folds next to each other into one row', () => {
	it('makes one row of what lies between two runs of the part’s own lines', () => {
		const rows = gather([
			own('f()'),
			fold(['Totals'], 3, 2),
			hidden(20, 10),
			fold(['Codes'], 2, 0, { within: false }),
			hidden(34, 6),
			own('g()')
		]);
		expect(rows).toEqual([
			{
				first: 1,
				last: 4,
				lines: 5 + 10 + 2 + 6,
				changed: 5,
				places: ['Totals', 'Codes'],
				heading: 'g()'
			}
		]);
	});

	it('makes one row of what lies above the first and below the last', () => {
		const rows = gather([
			hidden(1, 4),
			fold(['Totals'], 1, 0, { within: false }),
			hidden(6, 3),
			own('f()'),
			hidden(20, 2),
			fold(['Codes'], 2, 1, { within: false }),
			hidden(26, 30)
		]);
		expect(rows.map((r) => [r.first, r.last, r.lines, r.changed])).toEqual([
			[0, 2, 8, 1],
			[4, 6, 35, 2]
		]);
		// Below the last, no own lines follow: no function is said.
		expect(rows[1]?.heading).toBe('');
	});

	it('leaves one fold alone, and unchanged lines alone, as they are', () => {
		expect(gather([own(), fold(['Totals'], 3, 2), own()])).toEqual([]);
		expect(gather([hidden(1, 4), own(), hidden(9, 3)])).toEqual([]);
		// Folds parted by the part's own lines are rows of their own.
		expect(gather([fold(['A'], 1, 0), own(), fold(['B'], 1, 0)])).toEqual([]);
	});

	it('names each place once, in the order they come', () => {
		const rows = gather([
			own(),
			fold(['B', 'A'], 2, 0),
			hidden(10, 2),
			fold(['A', 'C'], 2, 0, { within: false }),
			fold(['B'], 1, 0, { within: false })
		]);
		expect(rows[0]?.places).toEqual(['B', 'A', 'C']);
	});

	it('says the function of the own lines below, from a fold that starts their hunk', () => {
		// The hunk of the own lines below starts with a fold, which carries its function.
		const rows = gather([
			own('f()'),
			hidden(20, 4),
			fold(['Totals'], 2, 1, { heading: 'g()' }),
			own()
		]);
		expect(rows[0]?.heading).toBe('g()');
		// The own lines below start their hunk: theirs is said.
		expect(gather([own('f()'), fold(['A'], 1, 2), hidden(20, 4), own('h()')])[0]?.heading).toBe(
			'h()'
		);
		// The own lines below are not the first of their hunk, and nothing in the row starts it.
		expect(gather([own('f()'), fold(['A'], 1, 2), hidden(20, 4), own()])[0]?.heading).toBe('');
	});

	it('finds the row that holds a block, so whatever opens a fold opens its row too', () => {
		const rows = gather([own(), fold(['A'], 1, 0), hidden(5, 3), own(), hidden(9, 2)]);
		expect(gatheredAt(rows, 1)?.first).toBe(1);
		expect(gatheredAt(rows, 2)?.first).toBe(1);
		expect(gatheredAt(rows, 3)).toBeUndefined();
		expect(gatheredAt(rows, 4)).toBeUndefined();
	});

	it('gathers every run of two or more blocks with a fold, between own lines, and nothing else', () => {
		const kinds = fc.constantFrom<'own' | 'hidden' | 'fold'>('own', 'hidden', 'fold');
		fc.assert(
			fc.property(fc.array(kinds, { maxLength: 12 }), (pattern) => {
				const blocks = pattern.map((kind, i) =>
					kind === 'own' ? own() : kind === 'hidden' ? hidden(i * 10 + 1, 2) : fold(['A'], 1, 1)
				);
				const rows = gather(blocks);
				// Rows are in order, apart, and hold no own lines.
				for (const [i, row] of rows.entries()) {
					expect(row.last).toBeGreaterThan(row.first);
					expect(row.first).toBeGreaterThan(rows[i - 1]?.last ?? -1);
					const held = pattern.slice(row.first, row.last + 1);
					expect(held).not.toContain('own');
					expect(held).toContain('fold');
					// Each is whole: own lines or the part's ends on both sides.
					expect(pattern[row.first - 1] ?? 'own').toBe('own');
					expect(pattern[row.last + 1] ?? 'own').toBe('own');
					expect(row.lines).toBe(held.length * 2);
					expect(row.changed).toBe(held.filter((k) => k === 'fold').length);
				}
				// Any fold not gathered is alone between own lines or the part's ends.
				for (const [i, kind] of pattern.entries()) {
					if (kind !== 'fold' || gatheredAt(rows, i) !== undefined) continue;
					expect(pattern[i - 1] ?? 'own').toBe('own');
					expect(pattern[i + 1] ?? 'own').toBe('own');
				}
			})
		);
	});
});
