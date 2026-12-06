/**
 * A changed Markdown file's two sides as the page reads them for drawing it
 * rendered (DESIGN 8.4), and why it cannot be, when a side is too large or
 * not text: then its source is drawn instead.
 */
import type { MarkdownSideView, MarkdownSidesView } from '#lib/api/schemas.ts';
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
