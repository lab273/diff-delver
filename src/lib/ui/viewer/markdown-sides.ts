/**
 * A changed Markdown file's two sides as the page reads them for drawing it
 * rendered (DESIGN 8.4), and why it cannot be, when a side is too large or
 * not text: then its source is drawn instead; and the colours of its fenced
 * code, by each block's number in its side.
 */
import type { MarkdownColoursView, MarkdownSideView, MarkdownSidesView } from '#lib/api/schemas.ts';
import type { FenceRun, FenceRuns } from './markdown-render.ts';
import { describeByteSize } from '#lib/core/viewer/words.ts';

/** A file's sides being read, read, or why they could not be. */
export type MarkdownRead =
	| { readonly kind: 'waiting' }
	| { readonly kind: 'failed'; readonly message: string }
	| {
			readonly kind: 'loaded';
			readonly sides: MarkdownSidesView;
			/** Why the file is not drawn rendered, its source drawn instead, if it is not. */
			readonly problem: string | undefined;
	  };

function sideProblem(side: MarkdownSideView | null, which: string): string | undefined {
	if (side === null) return undefined;
	switch (side.kind) {
		case 'text':
			return undefined;
		case 'large':
			return `This file is not drawn rendered, since ${which} it is ${describeByteSize(side.size)}, and diff delver draws Markdown of up to ${describeByteSize(side.limit)}. Its source is shown instead.`;
		case 'binary':
			return `This file is not drawn rendered, since ${which} it is not text. Its source is shown instead.`;
	}
}

/** Why a file with these sides cannot be drawn rendered, when it cannot. */
export function markdownProblem(sides: MarkdownSidesView): string | undefined {
	return sideProblem(sides.new, 'after the change') ?? sideProblem(sides.old, 'before the change');
}

/** A side's fenced code blocks' colours, by their numbers. */
export type SideFences = ReadonlyMap<number, FenceRuns>;

/** A side's colours as the page draws them: each block's runs by its lines, from 0. */
export function fencesOf(view: MarkdownColoursView['old']): SideFences {
	const fences = new Map<number, FenceRuns>();
	for (const { fence, colours } of view ?? []) {
		if (colours.kind !== 'coloured') continue;
		const lines = new Map<number, readonly FenceRun[]>();
		for (const line of colours.lines) lines.set(line.number - 1, line.runs);
		fences.set(fence, lines);
	}
	return fences;
}
