import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { characterCount } from '../character-count.tiny.ts';
import { TOKEN_KINDS, type ColourRun, type TokenKind } from '../highlight/colour-run.ts';
import { parseLineText, type LineText } from '../line-text.tiny.ts';
import { linePieces, markedLine, type LinePiece } from './line-pieces.ts';

function run(start: number, length: number, kind: TokenKind): ColourRun {
	return { start: characterCount(start), length: characterCount(length), kind };
}

/** Runs in order and not overlapping, within a line of `length` characters. */
function runsWithin(length: number): fc.Arbitrary<readonly ColourRun[]> {
	return fc
		.array(fc.tuple(fc.nat({ max: length }), fc.constantFrom(...TOKEN_KINDS)), { maxLength: 6 })
		.map((cuts) => {
			const edges = [...new Set(cuts.map(([at]) => at))].sort((a, b) => a - b);
			const runs: ColourRun[] = [];
			for (let i = 0; i + 1 < edges.length; i += 2) {
				const start = edges[i] ?? 0;
				const end = edges[i + 1] ?? start;
				const kind = cuts[i]?.[1] ?? 'keyword';
				if (end > start) runs.push(run(start, end - start, kind));
			}
			return runs;
		});
}

function text(value: string): LineText {
	const parsed = parseLineText(value);
	if (!parsed.ok) throw new Error(value);
	return parsed.value;
}

/** The line again, from its pieces. */
function joined(pieces: readonly LinePiece[]): string {
	return pieces
		.map((p) => {
			switch (p.kind) {
				case 'text':
				case 'trailing':
					return p.text;
				case 'tab':
					return '\t';
				case 'escape':
					return p.character;
			}
		})
		.join('');
}

describe('a line in pieces', () => {
	it('keeps plain text, markup included, as text', () => {
		expect(linePieces(text('<b>not bold</b> &amp;'), true)).toEqual([
			{ kind: 'text', text: '<b>not bold</b> &amp;' }
		]);
	});

	it('marks tabs, white space at the end of a changed line, and a carriage return', () => {
		expect(linePieces(text('\tif (x)  \r'), true)).toEqual([
			{ kind: 'tab' },
			{ kind: 'text', text: 'if (x)' },
			{ kind: 'trailing', text: '  ' },
			{ kind: 'escape', shown: '\\r', character: '\r' }
		]);
		// A context line's tabs and trailing white space are left alone.
		expect(linePieces(text('\ta  '), false)).toEqual([{ kind: 'text', text: '\ta  ' }]);
	});

	it('shows what cannot be seen, or turns text round, by its code', () => {
		expect(linePieces(text('a\u0007b‮c​d﻿'), false)).toEqual([
			{ kind: 'text', text: 'a' },
			{ kind: 'escape', shown: '\\x07', character: '\u0007' },
			{ kind: 'text', text: 'b' },
			{ kind: 'escape', shown: '\\u202E', character: '‮' },
			{ kind: 'text', text: 'c' },
			{ kind: 'escape', shown: '\\u200B', character: '​' },
			{ kind: 'text', text: 'd' },
			{ kind: 'escape', shown: '\\uFEFF', character: '﻿' }
		]);
	});

	it('shows a byte that is not UTF-8 as \\xHH, as a path shows it', () => {
		expect(linePieces(text('caf\udce9'), true)).toEqual([
			{ kind: 'text', text: 'caf' },
			{ kind: 'escape', shown: '\\xE9', character: '\udce9' }
		]);
	});

	it('loses nothing: the pieces make the line again', () => {
		fc.assert(
			fc.property(
				fc.string({ unit: 'binary' }).map((s) => s.replaceAll('\n', '')),
				fc.boolean(),
				(line, trailing) => {
					expect(joined(linePieces(text(line), trailing))).toBe(line);
				}
			)
		);
	});

	it('colours text by its runs, leaving the rest plain', () => {
		expect(
			linePieces(text('const x = "a"; // b'), true, [
				run(0, 5, 'keyword'),
				run(10, 3, 'string'),
				run(15, 4, 'comment')
			])
		).toEqual([
			{ kind: 'text', text: 'const', colour: 'keyword' },
			{ kind: 'text', text: ' x = ' },
			{ kind: 'text', text: '"a"', colour: 'string' },
			{ kind: 'text', text: '; ' },
			{ kind: 'text', text: '// b', colour: 'comment' }
		]);
	});

	it('draws tabs, trailing white space and escapes as they are, over any colour', () => {
		expect(linePieces(text('\tx​y  \r'), true, [run(0, 7, 'string')])).toEqual([
			{ kind: 'tab' },
			{ kind: 'text', text: 'x', colour: 'string' },
			{ kind: 'escape', shown: '\\u200B', character: '\u200B' },
			{ kind: 'text', text: 'y', colour: 'string' },
			{ kind: 'trailing', text: '  ' },
			{ kind: 'escape', shown: '\\r', character: '\r' }
		]);
	});

	it('loses nothing and moves no mark when coloured', () => {
		fc.assert(
			fc.property(
				fc
					.string({ unit: 'binary', maxLength: 40 })
					.map((s) => s.replaceAll('\n', ''))
					.chain((line) => fc.tuple(fc.constant(line), runsWithin(line.length), fc.boolean())),
				([line, runs, changed]) => {
					const colouredPieces = linePieces(text(line), changed, runs);
					expect(joined(colouredPieces)).toBe(line);
					const marks = (pieces: readonly LinePiece[]) => pieces.filter((p) => p.kind !== 'text');
					expect(marks(colouredPieces)).toEqual(marks(linePieces(text(line), changed)));
				}
			)
		);
	});
});

describe('a line with its changed words and a search marked', () => {
	const range = (start: number, length: number) => ({
		start: characterCount(start),
		length: characterCount(length)
	});

	/** The line written with [changed words] and {matches}, and what each piece is. */
	function drawn(line: string, words: number[][], marks: number[][], runs: ColourRun[] = []) {
		return markedLine(
			linePieces(text(line), true, runs),
			words.map(([start = 0, length = 0]) => range(start, length)),
			marks.map(([start = 0, length = 0]) => ({ start, length, current: false }))
		)
			.map(({ mark, words: within }) => {
				const inside = within
					.map(({ pieces, changed }) => {
						const written = joined(pieces);
						return changed ? `[${written}]` : written;
					})
					.join('');
				return mark === undefined ? inside : `{${inside}}`;
			})
			.join('');
	}

	it('marks the changed words, and a match as one mark around the words it crosses', () => {
		expect(drawn('let total = 1;', [[4, 5]], [])).toBe('let [total] = 1;');
		expect(drawn('let total = 1;', [[4, 5]], [[6, 5]])).toBe('let [to]{[tal] =} 1;');
		expect(drawn('let total = 1;', [], [[0, 3]])).toBe('{let} total = 1;');
	});

	it('keeps a word marked as one across colours, and a tab in it', () => {
		expect(drawn('a\tbc', [[0, 4]], [], [run(2, 1, 'keyword')])).toBe('[a\tbc]');
		const words = markedLine(
			linePieces(text('ab cd'), true, [run(0, 1, 'keyword')]),
			[range(0, 5)],
			[]
		);
		expect(words).toHaveLength(1);
		expect(words[0]?.words).toHaveLength(1);
	});

	it('loses nothing, whatever is marked', () => {
		fc.assert(
			fc.property(
				fc
					.string({ maxLength: 30 })
					.map((s) => s.replaceAll('\n', ''))
					.chain((line) =>
						fc.tuple(
							fc.constant(line),
							runsWithin(line.length),
							runsWithin(line.length),
							runsWithin(line.length)
						)
					),
				([line, colours, words, marks]) => {
					const runs = markedLine(
						linePieces(text(line), true, colours),
						words,
						marks.map((m) => ({ start: m.start, length: m.length, current: false }))
					);
					expect(joined(runs.flatMap((r) => r.words.flatMap((w) => w.pieces)))).toBe(line);
				}
			)
		);
	});
});
