import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MOST_TOKENS, wordDiff, wordTokens, type WordStep } from './word-diff.ts';

/** The tokens after, from the tokens before and the steps. */
function applied(before: readonly string[], after: readonly string[], steps: readonly WordStep[]) {
	const out: string[] = [];
	for (const step of steps) {
		if (step.kind === 'same') {
			expect(before[step.old]).toBe(after[step.new]);
			out.push(before[step.old] ?? '');
		} else if (step.kind === 'added') out.push(after[step.new] ?? '');
	}
	return out;
}

/** Each step's text, marked: [-removed-] and {+added+}. */
function marked(before: string, after: string): string | undefined {
	const old = wordTokens(before);
	const now = wordTokens(after);
	const steps = wordDiff(old, now, 'prose');
	if (steps === undefined) return undefined;
	return steps
		.map((s) =>
			s.kind === 'same'
				? (now[s.new] ?? '')
				: s.kind === 'removed'
					? `[-${old[s.old] ?? ''}-]`
					: `{+${now[s.new] ?? ''}+}`
		)
		.join('')
		.replaceAll('-][-', '')
		.replaceAll('+}{+', '');
}

describe('the words a block changed', () => {
	it('cuts text into words, white space and each other character', () => {
		expect(wordTokens('Pay at the till, or online.')).toEqual([
			'Pay',
			' ',
			'at',
			' ',
			'the',
			' ',
			'till',
			',',
			' ',
			'or',
			' ',
			'online',
			'.'
		]);
		expect(wordTokens('')).toEqual([]);
	});

	it('marks the words added and removed', () => {
		expect(marked('A small shop that sells tea.', 'A small shop that sells tea and cake.')).toBe(
			'A small shop that sells tea{+ and cake+}.'
		);
		expect(marked('Pay at the till', 'Pay online')).toBe('Pay [-at the till-]{+online+}');
		expect(marked('Shop', 'Tea shop')).toBe('[-Shop-]{+Tea shop+}');
	});

	it('takes white space alone between two changes into them', () => {
		expect(marked('one two three four five six seven', 'one TWO THREE four five six seven')).toBe(
			'one [-two three-]{+TWO THREE+} four five six seven'
		);
	});

	it('gives up on a block rewritten, and on one too long', () => {
		expect(
			marked(
				'The quick brown fox jumps over the lazy dog today.',
				'A slow red cat sleeps under a busy bench tonight.'
			)
		).toBeUndefined();
		expect(
			marked('Run it.', 'Run it. The guide says more, as does the list of what it needs.')
		).toBe('Run it.{+ The guide says more, as does the list of what it needs.+}');
		expect(marked('These notes are out of date and will go.', '')).toBeUndefined();
		expect(marked('Some notes are out of date.', 'Some notes.')).toBe(
			'Some notes[- are out of date-].'
		);
		const long = Array.from({ length: MOST_TOKENS + 1 }, () => 'a');
		expect(wordDiff(long, ['a'], 'prose')).toBeUndefined();
	});

	it('gives up on a line of code that kept too little, however short', () => {
		const code = (before: string, after: string) =>
			wordDiff(wordTokens(before), wordTokens(after), 'code') === undefined ? 'whole' : 'words';
		expect(code('x = 1', 'x = 2')).toBe('words');
		expect(code('x = 1', 'y = 2')).toBe('whole');
		expect(code('}', '};')).toBe('words');
		expect(code('}', ')')).toBe('whole');
		expect(code('  ', 'a')).toBe('whole');
		// The same short lines, as prose, are always compared.
		expect(wordDiff(wordTokens('x = 1'), wordTokens('y = 2'), 'prose')).toBeDefined();
	});

	it('gives the tokens after from the tokens before', () => {
		const word = fc.constantFrom('a', 'b', 'c', 'tea', ' ', ',', '  ');
		fc.assert(
			fc.property(fc.array(word, { maxLength: 40 }), fc.array(word, { maxLength: 40 }), (a, b) => {
				const steps = wordDiff(a, b, 'prose');
				if (steps === undefined) return;
				expect(applied(a, b, steps)).toEqual(b);
				expect(steps.flatMap((s) => (s.kind === 'added' ? [] : [s.old]))).toEqual(
					a.map((_, i) => i)
				);
			})
		);
	});
});
