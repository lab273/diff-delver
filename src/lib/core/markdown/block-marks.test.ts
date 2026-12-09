import { describe, expect, it } from 'vitest';
import { lineNumberOf } from '../line-number.tiny.ts';
import { describeBlockMarks, thingsOnBlock, type OnLines } from './block-marks.ts';
import type { MarkdownBlock } from './blocks.ts';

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
