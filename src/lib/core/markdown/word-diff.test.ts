import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lineNumberOf } from '../line-number.tiny.ts';
import { describeBlockMarks, thingsOnBlock, type OnLines } from './block-marks.ts';
import type { MarkdownBlock } from './blocks.ts';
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
	const steps = wordDiff(old, now);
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
		expect(wordDiff(long, ['a'])).toBeUndefined();
	});

	it('gives the tokens after from the tokens before', () => {
		const word = fc.constantFrom('a', 'b', 'c', 'tea', ' ', ',', '  ');
		fc.assert(
			fc.property(fc.array(word, { maxLength: 40 }), fc.array(word, { maxLength: 40 }), (a, b) => {
				const steps = wordDiff(a, b);
				if (steps === undefined) return;
				expect(applied(a, b, steps)).toEqual(b);
				expect(steps.flatMap((s) => (s.kind === 'added' ? [] : [s.old]))).toEqual(
					a.map((_, i) => i)
				);
			})
		);
	});
});

describe('what is on a block', () => {
	const block = (first: number, last: number): MarkdownBlock => ({
		first: lineNumberOf(first),
		last: lineNumberOf(last),
		tokens: []
	});
	const things: OnLines[] = [
		{ kind: 'note', side: 'new', first: 3, last: 3 },
		{ kind: 'comment', side: 'new', first: 4, last: 6 },
		{ kind: 'flag', side: 'old', first: 2, last: 2 },
		{ kind: 'comment', side: 'new', first: 9, last: 9 }
	];

	it('finds what is on its lines, and on the lines of the block it stands for', () => {
		expect(thingsOnBlock({ side: 'new', block: block(3, 5) }, things).map((t) => t.kind)).toEqual([
			'comment',
			'note'
		]);
		expect(
			thingsOnBlock({ side: 'new', block: block(3, 5), standsFor: [block(2, 2)] }, things).map(
				(t) => t.kind
			)
		).toEqual(['comment', 'flag', 'note']);
		expect(thingsOnBlock({ side: 'old', block: block(3, 5) }, things)).toEqual([]);
	});

	it('finds what was on the lines a block lost, when it stands for what it was', () => {
		// A list that lost its item on line 2, now lines 1 to 2 after.
		const lost: OnLines[] = [{ kind: 'thread', side: 'old', first: 2, last: 2 }];
		expect(thingsOnBlock({ side: 'new', block: block(1, 2) }, lost)).toEqual([]);
		expect(
			thingsOnBlock({ side: 'new', block: block(1, 2), standsFor: [block(1, 3)] }, lost).map(
				(t) => t.kind
			)
		).toEqual(['thread']);
	});

	it('finds what was on the lines of every block before it stands for', () => {
		// Two paragraphs joined: lines 1 to 2 and 4 to 5 before, each losing a line, now lines 1 to 2.
		const lost: OnLines[] = [
			{ kind: 'flag', side: 'old', first: 2, last: 2 },
			{ kind: 'note', side: 'old', first: 4, last: 4 }
		];
		expect(
			thingsOnBlock(
				{ side: 'new', block: block(1, 2), standsFor: [block(1, 2), block(4, 5)] },
				lost
			).map((t) => t.kind)
		).toEqual(['flag', 'note']);
		expect(
			thingsOnBlock({ side: 'new', block: block(1, 2), standsFor: [block(1, 2)] }, lost).map(
				(t) => t.kind
			)
		).toEqual(['flag']);
	});

	it('says what is there', () => {
		expect(describeBlockMarks(things.slice(1, 2))).toBe('1 comment');
		expect(describeBlockMarks(things)).toBe('2 comments, 1 flag and 1 agent note');
		expect(
			describeBlockMarks([
				{ kind: 'question', side: 'new', first: 1, last: 1 },
				{ kind: 'thread', side: 'new', first: 1, last: 1 },
				{ kind: 'thread', side: 'new', first: 1, last: 1 }
			])
		).toBe('1 question for the agent and 2 earlier comments');
	});
});
