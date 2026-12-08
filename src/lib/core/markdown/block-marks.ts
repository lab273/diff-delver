/**
 * What a rendered block of a Markdown file says is on its lines (DESIGN 8.4):
 * the draft's comments and flags, the agent's notes, the questions for the
 * agent and the threads of earlier reviews, on the lines the block was
 * written on, so a marker beside it says what is there and goes to it.
 *
 * A block added that took a removed block's place, and was drawn with its
 * words marked, also stands for the block removed, so what is on that
 * block's lines, on the side before, is on it too, as does a block that
 * blocks before which lost lines go on in, for each of them.
 */
import type { Side } from '../side.tiny.ts';
import { inWords } from '../review/overall-review.ts';
import { countOf } from '../viewer/words.ts';
import type { MarkdownBlock } from './blocks.ts';

/** The kinds of thing a block's marker counts, in the order it says them. */
export const MARKED_KINDS = ['comment', 'flag', 'note', 'question', 'thread'] as const;
export type MarkedKind = (typeof MARKED_KINDS)[number];

/** Something on lines of one side of the file. */
export interface OnLines {
	readonly kind: MarkedKind;
	readonly side: Side;
	readonly first: number;
	readonly last: number;
}

/** A block as drawn, with the blocks before, not drawn themselves, it stands for, if any. */
export interface DrawnBlock {
	readonly side: Side;
	readonly block: MarkdownBlock;
	readonly standsFor?: readonly MarkdownBlock[] | undefined;
}

function within(block: MarkdownBlock, thing: OnLines): boolean {
	return thing.first <= block.last && thing.last >= block.first;
}

/** Whether something is on lines of a block as drawn. */
export function isOnBlock(drawn: DrawnBlock, thing: OnLines): boolean {
	if (thing.side === drawn.side && within(drawn.block, thing)) return true;
	return thing.side === 'old' && (drawn.standsFor ?? []).some((block) => within(block, thing));
}

/** The things on lines of a block as drawn, in the order of the kinds and then of their lines. */
export function thingsOnBlock<T extends OnLines>(drawn: DrawnBlock, things: readonly T[]): T[] {
	return things
		.filter((thing) => isOnBlock(drawn, thing))
		.sort(
			(a, b) =>
				MARKED_KINDS.indexOf(a.kind) - MARKED_KINDS.indexOf(b.kind) ||
				(a.side === b.side ? 0 : a.side === drawn.side ? -1 : 1) ||
				a.first - b.first
		);
}

const NAMES: Readonly<Record<MarkedKind, readonly [string, string]>> = {
	comment: ['comment', 'comments'],
	flag: ['flag', 'flags'],
	note: ['agent note', 'agent notes'],
	question: ['question for the agent', 'questions for the agent'],
	thread: ['earlier comment', 'earlier comments']
};

/** What a block's marker says: "1 comment", "2 comments and 1 flag", "1 flag, 1 agent note and 1 earlier comment". */
export function describeBlockMarks(things: readonly OnLines[]): string {
	return inWords(
		MARKED_KINDS.map((kind) => {
			const count = things.filter((thing) => thing.kind === kind).length;
			const [one, many] = NAMES[kind];
			return count === 0 ? undefined : countOf(count, one, many);
		})
	);
}
