import { describe, expect, it } from 'vitest';
import { LONGEST_LINE_TO_COLOUR } from '../highlight/limits.ts';
import { parseLineText, type LineText } from '../line-text.tiny.ts';
import {
	changedWordsIn,
	lineWordChanges,
	type LineForWords,
	type TextRange
} from './changed-words.ts';

function text(value: string): LineText {
	const parsed = parseLineText(value);
	if (!parsed.ok) throw new Error(value);
	return parsed.value;
}

/** The line written with its changed words in brackets. */
function shown(line: string, ranges: readonly TextRange[]): string {
	let out = '';
	let at = 0;
	for (const { start, length } of ranges) {
		out += `${line.slice(at, start)}[${line.slice(start, start + length)}]`;
		at = start + length;
	}
	return out + line.slice(at);
}

/** Both lines with their changed words in brackets, or undefined when they are marked whole. */
function compared(removed: string, added: string, hide = false): readonly string[] | undefined {
	const changes = lineWordChanges(text(removed), text(added), hide);
	return changes === undefined
		? undefined
		: [shown(removed, changes.removed), shown(added, changes.added)];
}

describe('the words a rewritten line changed', () => {
	it('marks the words removed and added', () => {
		expect(compared('const timeout = 30;', 'const timeout = 60;')).toEqual([
			'const timeout = [30];',
			'const timeout = [60];'
		]);
		expect(compared('if (ready) start();', 'if (ready && !busy) start();')).toEqual([
			'if (ready) start();',
			'if (ready[ && !busy]) start();'
		]);
		expect(compared('}', '};')).toEqual(['}', '}[;]']);
	});

	it('leaves lines that share too little marked whole', () => {
		expect(compared('import x from "y";', 'return 1;')).toBeUndefined();
		expect(compared('}', ')')).toBeUndefined();
		expect(compared('', 'value')).toBeUndefined();
		expect(compared('const a = first(b, c);', 'let d = second(b, e);')).toBeUndefined();
	});

	it('leaves a line too long to colour marked whole', () => {
		const long = 'a '.repeat(LONGEST_LINE_TO_COLOUR / 2);
		expect(compared(`${long}b`, `${long}c`)).toBeUndefined();
		expect(compared('x b', 'x c')).toEqual(['x [b]', 'x [c]']);
	});

	it('with white space hidden, marks no change of white space alone', () => {
		expect(compared('  call(a,b);', '\tcall(a, c);')).toEqual([
			'[  ]call(a,[b]);',
			'[\t]call(a,[ c]);'
		]);
		expect(compared('  call(a,b);', '\tcall(a, c);', true)).toEqual([
			'  call(a,[b]);',
			'\tcall(a, [c]);'
		]);
	});
});

describe('pairing lines to compare', () => {
	interface Line {
		readonly side: 'both' | 'old' | 'new';
		readonly text: string;
		readonly elsewhere?: boolean;
	}
	const view = (line: Line): LineForWords =>
		line.side === 'both'
			? { side: 'both' }
			: { side: line.side, text: text(line.text), markable: line.elsewhere !== true };

	it('pairs the removed lines of a run, in order, with its added lines, as side by side does', () => {
		const lines: Line[] = [
			{ side: 'old', text: 'one = 1' },
			{ side: 'old', text: 'two = 2' },
			{ side: 'new', text: 'one = 10' },
			{ side: 'new', text: 'two = 20' },
			{ side: 'new', text: 'three = 3' },
			{ side: 'both', text: 'same' },
			{ side: 'old', text: 'four = 4' }
		];
		const words = changedWordsIn(lines, view, false);
		const marked = lines.map((line) => {
			const found = words(line);
			return found === undefined ? undefined : `${found.kind} ${shown(line.text, found.ranges)}`;
		});
		expect(marked).toEqual([
			'removed one = [1]',
			'removed two = [2]',
			'added one = [10]',
			'added two = [20]',
			undefined,
			undefined,
			undefined
		]);
		// Compared once: the same answer each time it is asked for.
		const first = lines[0];
		if (first !== undefined) expect(words(first)).toBe(words(first));
	});

	it('marks nothing on a line another group holds, nor on the line beside it', () => {
		const lines: Line[] = [
			{ side: 'old', text: 'one = 1', elsewhere: true },
			{ side: 'new', text: 'one = 10' }
		];
		const words = changedWordsIn(lines, view, false);
		expect(lines.map(words)).toEqual([undefined, undefined]);
	});
});
