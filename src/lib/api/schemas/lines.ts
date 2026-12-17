/**
 * A diff's code: one part's lines, lines of a file, images and Markdown
 * files, and the file reader.
 */
import { z } from 'zod';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseGroupText } from '#lib/core/viewer/group-text.ts';
import { parseOrderStep } from '#lib/core/order-step.tiny.ts';
import { parseLineNumber } from '#lib/core/line-number.tiny.ts';
import { IMAGE_FORMATS, NOT_IMAGE_KINDS } from '#lib/core/image/image-format.ts';
import { parseLineText } from '#lib/core/line-text.tiny.ts';
import { LANGUAGES } from '#lib/core/highlight/language.ts';
import { FILE_QUERY_LENGTH, FILE_PAGE_LINES } from '#lib/core/viewer/file-reader.ts';
import {
	inQuery,
	frameStamp,
	ViewSchema,
	parsed,
	escapedPath,
	lineNumber,
	pixelCount,
	byteSize,
	sinceStartText,
	message,
	lineCount
} from './fields.ts';
import { GroupKeySchema, orderStep, PlaceSchema } from './places.ts';

/** GET /api/diffs/:id/part: which part, of the version the page shows. */
export const PartQuerySchema = z.object({
	version: inQuery(parseRevisionNumber),
	assignments: frameStamp,
	view: ViewSchema,
	/** The group as `groupKeyId` writes it: `uncategorised`, `section:auth`. */
	group: parsed(z.string(), parseGroupText),
	path: escapedPath,
	/** The part's step in its section's reading order; left out for a part after the steps. */
	step: inQuery(parseOrderStep).optional()
});
export type PartQuery = z.output<typeof PartQuerySchema>;

/** GET /api/diffs/:id/lines: which lines of which side of a file, of the version the page shows. */
export const LinesQuerySchema = z
	.object({
		version: inQuery(parseRevisionNumber),
		side: z.enum(['old', 'new']),
		path: escapedPath,
		first: inQuery(parseLineNumber),
		last: inQuery(parseLineNumber)
	})
	.refine((q) => q.first <= q.last, 'the first line comes after the last');
export type LinesQuery = z.output<typeof LinesQuerySchema>;

export const LineSpanSchema = z.object({ first: lineNumber, last: lineNumber });

/** An image's width and height in pixels, from its header. */
const DimensionsSchema = z.object({ width: pixelCount, height: pixelCount });

/**
 * One side of a file shown as an image: a picture, with its format, its size
 * and, when its header says them, its width and height, so the page can give
 * it its place before it loads; one too large to show, with the same; or a side that is no picture (a file
 * that is not an image, or a link), with its size when it has one.
 */
const ImageSideSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('unavailable-vector'), problem: z.string(), size: byteSize }),
	z.object({
		kind: z.literal('image'),
		drawable: z.literal(true).optional(),
		format: z.enum(IMAGE_FORMATS),
		size: byteSize,
		dimensions: DimensionsSchema.nullable()
	}),
	z.object({
		kind: z.literal('too-large'),
		format: z.enum(IMAGE_FORMATS),
		size: byteSize,
		dimensions: DimensionsSchema.nullable()
	}),
	z.object({ kind: z.literal('other'), what: z.enum(NOT_IMAGE_KINDS), size: byteSize })
]);
export type ImageSideView = z.output<typeof ImageSideSchema>;
export type PartImageView = NonNullable<z.output<typeof PartLinesSchema>['image']>;

/** What a query that names a file of the changes since without saying which says. */
export const APART_NEEDS_COMPARE =
	'a file shown apart is one of the changes since: give compare too';

/** GET /api/diffs/:id/image: one side of an image of the version the page shows, by its path in the diff. */
export const ImageQuerySchema = z
	.object({
		version: inQuery(parseRevisionNumber),
		side: z.enum(['old', 'new']),
		path: escapedPath,
		/**
		 * In the changes since a review or a version (DESIGN 6.5), the old side is
		 * the file's earlier picture, as it was then.
		 */
		compare: sinceStartText.optional(),
		/**
		 * With `compare`: `path` is a file's path in the changes since, as for one
		 * they show apart that the diff may not have, and both sides are read from them.
		 */
		apart: z.literal('1').optional(),
		/**
		 * `path` is a path in that side's tree, not the diff's, as for a picture
		 * a Markdown file shows (DESIGN 8.4); never with `compare`.
		 */
		tree: z.literal('1').optional()
	})
	.refine((q) => q.apart === undefined || q.compare !== undefined, APART_NEEDS_COMPARE)
	.refine(
		(q) => q.tree === undefined || q.compare === undefined,
		'a picture of the tree is read from the version shown, never with compare'
	);
export type ImageQuery = z.output<typeof ImageQuerySchema>;

/** Where a changed line of a part belongs: here (and whether it is new), or in another group. */
const LineHomeSchema = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('here'),
		fresh: z.boolean(),
		/** In the changes since a review: a line that is no change of this version, put back as it was or other. */
		nothingToTick: z.enum(['put-back', 'other']).optional()
	}),
	z.object({ kind: z.literal('elsewhere'), group: GroupKeySchema, step: orderStep.nullable() })
]);

export const lineText = parsed(z.string(), parseLineText);

/**
 * GET /api/diffs/:id/markdown?version=N&path=P: both sides of a changed file
 * of the version the page shows, whole, as text, with the lines the diff
 * changes on each, for drawing a Markdown file rendered (DESIGN 8.4).
 */
export const MarkdownQuerySchema = z.object({
	version: inQuery(parseRevisionNumber),
	path: escapedPath
});
export type MarkdownQuery = z.output<typeof MarkdownQuerySchema>;

/** One side, by that side's own path: its lines, or why they are not given. */
const MarkdownSideSchema = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('text'),
		path: escapedPath,
		lines: z.array(lineText),
		/** The runs of lines the diff deletes, on the side before, or adds, on the side after. */
		changed: z.array(LineSpanSchema)
	}),
	z.object({ kind: z.literal('large'), path: escapedPath, size: byteSize, limit: byteSize }),
	z.object({ kind: z.literal('binary'), path: escapedPath })
]);
export type MarkdownSideView = z.output<typeof MarkdownSideSchema>;

/** A side the file does not have, as an added or a deleted file, is null. */
export const MarkdownSidesSchema = z.object({
	old: MarkdownSideSchema.nullable(),
	new: MarkdownSideSchema.nullable()
});
export type MarkdownSidesView = z.output<typeof MarkdownSidesSchema>;

const ShownLineSchema = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('context'),
		old: lineNumber,
		new: lineNumber,
		text: lineText,
		noNewlineAtEnd: z.boolean()
	}),
	z.object({
		kind: z.literal('deleted'),
		old: lineNumber,
		text: lineText,
		noNewlineAtEnd: z.boolean(),
		home: LineHomeSchema
	}),
	z.object({
		kind: z.literal('added'),
		new: lineNumber,
		text: lineText,
		noNewlineAtEnd: z.boolean(),
		home: LineHomeSchema
	})
]);
export type ShownLineView = z.output<typeof ShownLineSchema>;

/**
 * GET /api/diffs/:id/part?version=N&view=V&group=G&path=P: one part's lines,
 * of the version the page shows.
 */
export const PartLinesSchema = z.object({
	blocks: z.array(
		z.discriminatedUnion('kind', [
			/** Unchanged lines not shown, the same on both sides. */
			z.object({ kind: z.literal('hidden'), old: LineSpanSchema, new: LineSpanSchema }),
			z.object({ kind: z.literal('hunk'), heading: lineText, lines: z.array(ShownLineSchema) }),
			/**
			 * Lines folded because their changes are another place's: a hunk with
			 * none of this part's changes, or a stretch of one with some
			 * (`within`), whose unchanged lines this part's search reads. Where
			 * the changes are, and the hunk's heading when it is the first
			 * block drawn of a hunk with the part's changes (empty otherwise).
			 */
			z.object({
				kind: z.literal('elsewhere'),
				heading: lineText,
				places: z.array(PlaceSchema),
				lines: z.array(ShownLineSchema),
				within: z.boolean()
			})
		])
	),
	/** For a binary file, its size on each side it has. */
	sizes: z.object({ old: byteSize.nullable(), new: byteSize.nullable() }).nullable(),
	/**
	 * For a file one side of which is an image the page shows as a picture
	 * (DESIGN 8.4), read from `GET /api/diffs/:id/image`: each side the file
	 * has, null for a side it does not have, and whether its bytes are the same
	 * on both, as when only its name or mode changed; and, for a binary file
	 * every side of which is an image, how it changed in the words its part's
	 * header uses then ("changed, image"), in place of the frame's ("changed,
	 * binary file"), which are said before its bytes are read. Null for any
	 * other file.
	 */
	image: z
		.object({
			old: ImageSideSchema.nullable(),
			new: ImageSideSchema.nullable(),
			sameBytes: z.boolean(),
			change: message.nullable()
		})
		.nullable(),
	/**
	 * For a text file too large for diff delver to read its lines, its size and
	 * the most it reads: its unchanged lines cannot be opened. Null otherwise.
	 */
	tooLarge: z.object({ size: byteSize, limit: byteSize }).nullable(),
	/**
	 * The language its text is in (DESIGN 8.3), from its name or, for a file
	 * with no extension, its first line, so the page says when hidden changes
	 * of white space may change what a line means; null when none is known.
	 */
	language: z.enum(LANGUAGES).nullable()
});
export type PartLines = z.output<typeof PartLinesSchema>;
export type PartBlockView = PartLines['blocks'][number];

/**
 * GET /api/diffs/:id/lines?version=N&side=S&path=P&first=A&last=B: lines of a
 * file of the version the page shows, from diff delver's copy of it.
 */
export const LinesSchema = z.object({
	lines: z.array(z.object({ number: lineNumber, text: lineText })),
	/** How many lines the file has. */
	lineCount
});
export type LinesView = z.output<typeof LinesSchema>;

/** Filename matches in the pinned snapshot. */
export const FileSearchQuerySchema = z.object({
	version: inQuery(parseRevisionNumber),
	name: z.string().max(FILE_QUERY_LENGTH)
});
export const FileMatchesSchema = z.array(
	z.object({
		path: escapedPath,
		side: z.enum(['old', 'new']),
		changed: z.boolean()
	})
);
export type FileMatch = z.output<typeof FileMatchesSchema>[number];

export const FileReaderQuerySchema = LinesQuerySchema.refine(
	(q) => q.last - q.first < FILE_PAGE_LINES,
	'too many lines for one page'
);
export const FileReaderSchema = z.object({
	kind: z.enum(['text', 'symlink', 'binary', 'large', 'submodule']),
	otherPath: escapedPath.nullable(),
	diffPath: escapedPath.nullable(),
	nonUtf8: z.boolean(),
	lineCount,
	lines: z.array(z.object({ number: lineNumber, text: lineText, changed: z.boolean() }))
});
export type FileReaderView = z.output<typeof FileReaderSchema>;
