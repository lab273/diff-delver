/** The colours of lines by language, and of a Markdown file's fenced code blocks. */
import { z } from 'zod';
import { readSpans } from '#lib/core/viewer/line-spans.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseCharacterCount } from '#lib/core/character-count.tiny.ts';
import { TOKEN_KINDS } from '#lib/core/highlight/colour-run.ts';
import { parsed, inQuery, escapedPath, sinceStartText, lineNumber } from './fields.ts';
import { APART_NEEDS_COMPARE } from './lines.ts';

/** Runs of lines as an address writes them: `1-20,40-60` (`line-spans.ts`). */
const spansInQuery = parsed(z.string(), readSpans);

/**
 * GET /api/diffs/:id/colours?version=N&path=P&old=1-20&new=1-3,9: the colours
 * of lines of each side of a file, of the version the page shows (DESIGN 8.3).
 */
export const ColoursQuerySchema = z
	.object({
		version: inQuery(parseRevisionNumber),
		path: escapedPath,
		old: spansInQuery.default([]),
		new: spansInQuery.default([]),
		exact: z.literal('1').optional(),
		/** In the changes since (DESIGN 6.5): the old side is the file's earlier code, from then. */
		compare: sinceStartText.optional(),
		/**
		 * With `compare`: `path` is a file's path in the changes since, as for one
		 * they show apart that the diff may not have, and both sides are read from them.
		 */
		apart: z.literal('1').optional()
	})
	.refine((q) => q.apart === undefined || q.compare !== undefined, APART_NEEDS_COMPARE);
export type ColoursQuery = z.output<typeof ColoursQuerySchema>;

const characters = parsed(z.number(), parseCharacterCount);

/** Runs of colour over a text: where each starts, how long it is and its kind. */
export const ColourRunsSchema = z.array(
	z.object({ start: characters, length: characters, kind: z.enum(TOKEN_KINDS) })
);

const SideColoursSchema = z
	.discriminatedUnion('kind', [
		z.object({
			kind: z.literal('coloured'),
			/** The lines asked for that have any colour, each with its runs: start, length and kind. */
			lines: z.array(
				z.object({
					number: lineNumber,
					runs: ColourRunsSchema
				})
			)
		}),
		/** Shown plain, and why: a language diff delver does not colour, too large, minified, binary, or failed. */
		z.object({
			kind: z.literal('plain'),
			reason: z.enum(['language', 'large', 'minified', 'binary', 'failed'])
		})
	])
	.nullable();
export type SideColoursView = z.output<typeof SideColoursSchema>;

export const ColoursSchema = z.object({ old: SideColoursSchema, new: SideColoursSchema });
export type ColoursView = z.output<typeof ColoursSchema>;

/**
 * GET /api/diffs/:id/markdown/colours?version=N&path=P: the colours of the
 * fenced code blocks of each side of a changed Markdown file, of the version
 * the page shows, by the language each fence names (DESIGN 8.4), each by its
 * number in the side; a block not listed is drawn plain. A side the file
 * lacks, or that is not drawn rendered, is null. Asked as `MarkdownQuerySchema`.
 */
const FenceColoursSchema = z
	.array(
		z.object({
			fence: z.number().int().nonnegative(),
			colours: SideColoursSchema.unwrap()
		})
	)
	.nullable();
export type FenceColoursView = z.output<typeof FenceColoursSchema>;

export const MarkdownColoursSchema = z.object({ old: FenceColoursSchema, new: FenceColoursSchema });
export type MarkdownColoursView = z.output<typeof MarkdownColoursSchema>;
