import { describe, expect, it } from 'vitest';
import { characterCount } from '../character-count.tiny.ts';
import type { ColourRun, TokenKind } from '../highlight/colour-run.ts';
import { oneLineFrom, shortParametersFrom } from './declaration-words.ts';
import { headerColours, headerPieces, piecesAround, type ColouredLine } from './header-colours.ts';

/** A line whose runs are given as the words they colour, each the first of its kind not yet coloured. */
function line(text: string, ...coloured: readonly [string, TokenKind][]): ColouredLine {
	const runs: ColourRun[] = [];
	let at = 0;
	for (const [word, kind] of coloured) {
		const start = text.indexOf(word, at);
		if (start < 0) throw new Error(`${word} is not in ${text}`);
		runs.push({ start: characterCount(start), length: characterCount(word.length), kind });
		at = start + word.length;
	}
	return { text, runs };
}

/** The pieces drawn, each its text and kind, a changed one marked with `*`. */
function drawn(pieces: ReturnType<typeof headerPieces>): readonly string[] {
	return pieces.map(
		(p) => `${p.changed ? '*' : ''}${p.text}${p.kind === undefined ? '' : `:${p.kind}`}`
	);
}

describe('headerColours', () => {
	it('takes the colours of the lines a header lies over', () => {
		const header = 'export function total(items: number[]): number';
		const runs = headerColours(header, [
			line(
				`${header} {`,
				['export', 'keyword'],
				['function', 'keyword'],
				['total', 'function'],
				['items', 'parameter']
			)
		]);
		expect(drawn(headerPieces(oneLineFrom(header), runs))).toEqual([
			'export:keyword',
			' ',
			'function:keyword',
			' ',
			'total:function',
			'(',
			'items:parameter',
			': number[]): number'
		]);
	});

	it('lays a header joined from several lines over each of them, past a comment taken out', () => {
		const header = 'fun total(\n    items: List<Int>,\n    rate: Double,\n): Int';
		const runs = headerColours(header, [
			line('fun total(', ['fun', 'keyword'], ['total', 'function']),
			line(
				'    items: List<Int>, // what is summed',
				['items', 'parameter'],
				['// what is summed', 'comment']
			),
			line(
				'    /* the rate */ rate: Double,',
				['/* the rate */', 'comment'],
				['rate', 'parameter']
			),
			line('): Int {')
		]);
		expect(drawn(headerPieces(oneLineFrom(header), runs))).toEqual([
			'fun:keyword',
			' ',
			'total:function',
			'( ',
			'items:parameter',
			': List<Int>, ',
			'rate:parameter',
			': Double, ): Int'
		]);
	});

	it('finds a word cut by a comment taken out from inside it, character by character', () => {
		const header = 'int total()';
		const runs = headerColours(header, [
			line(
				'int tot/* sum */al()',
				['int', 'keyword'],
				['tot', 'function'],
				['/* sum */', 'comment'],
				['al', 'function']
			)
		]);
		expect(drawn(headerPieces(oneLineFrom(header), runs))).toEqual([
			'int:keyword',
			' ',
			'total:function',
			'()'
		]);
	});

	it('never takes a comment that says the same words for the code', () => {
		const header = 'val rate';
		const runs = headerColours(header, [
			line(
				'/* val rate */ val rate = 1',
				['/* val rate */', 'comment'],
				['val', 'keyword'],
				['rate', 'constant']
			)
		]);
		expect(drawn(headerPieces(oneLineFrom(header), runs))).toEqual([
			'val:keyword',
			' ',
			'rate:constant'
		]);
	});

	it('leaves the rest plain where a piece is not next in the code, as a declarator after another', () => {
		const header = 'int b';
		const runs = headerColours(header, [
			line('int a = 1, b = 2;', ['int', 'keyword'], ['1', 'constant'], ['2', 'constant'])
		]);
		expect(drawn(headerPieces(oneLineFrom(header), runs))).toEqual(['int:keyword', ' b']);
	});

	it('is plain without lines or colours', () => {
		expect(headerColours('fun f()', [])).toEqual([]);
		expect(drawn(headerPieces(oneLineFrom('fun f()'), undefined))).toEqual(['fun f()']);
	});
});

describe('headerPieces', () => {
	it('finds a late parameter without reading every preceding colour run', () => {
		let reads = 0;
		const runs = Array.from({ length: 2048 }, (_, i): ColourRun => ({
			get start() {
				reads += 1;
				return characterCount(i * 4);
			},
			length: characterCount(3),
			kind: 'parameter'
		}));
		const shown = { text: ' qty:', from: [8187, 8188, 8189, 8190, 8191] };
		expect(drawn(headerPieces(shown, runs))).toEqual([' ', 'qty:parameter', ':']);
		expect(reads).toBeLessThan(200);
	});

	it('colours a header shortened to (…), each piece its own colour, and the dots none', () => {
		const header = 'fun total(\n    items: List<Int>,\n): Int';
		const runs = headerColours(header, [
			line('fun total(', ['fun', 'keyword'], ['total', 'function']),
			line('    items: List<Int>,', ['items', 'parameter']),
			line('): Int {')
		]);
		expect(drawn(headerPieces(shortParametersFrom(header, 'total'), runs))).toEqual([
			'fun:keyword',
			' ',
			'total:function',
			'(…): Int'
		]);
	});

	it('marks the words a change changed over the colours', () => {
		const header = 'fun total(items: List<Int>): Int';
		const runs = headerColours(header, [
			line(`${header} {`, ['fun', 'keyword'], ['total', 'function'], ['items', 'parameter'])
		]);
		const shown = oneLineFrom(header);
		const start = shown.text.indexOf('items');
		expect(
			drawn(
				headerPieces(shown, runs, [{ start: characterCount(start), length: characterCount(5) }])
			)
		).toEqual(['fun:keyword', ' ', 'total:function', '(', '*items:parameter', ': List<Int>): Int']);
	});
});

describe('piecesAround', () => {
	it('cuts pieces where a name starts and ends', () => {
		const pieces = [
			{ text: 'fun ', kind: 'keyword' as const, changed: false },
			{ text: 'total(): ', kind: undefined, changed: false },
			{ text: 'Money', kind: undefined, changed: true }
		];
		const cut = piecesAround(pieces, 4, 9);
		expect(cut.before.map((p) => p.text)).toEqual(['fun ']);
		expect(cut.within.map((p) => p.text)).toEqual(['total']);
		expect(cut.after).toEqual([
			{ text: '(): ', kind: undefined, changed: false },
			{ text: 'Money', kind: undefined, changed: true }
		]);
	});
});
