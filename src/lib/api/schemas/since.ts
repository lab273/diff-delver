/** The changes since a finished review or an earlier version (DESIGN 6.5). */
import { type RevisionNumber, parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { type ReviewNumber, parseReviewNumber } from '#lib/core/review-number.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import { z } from 'zod';
import { parseRevision } from '#lib/core/revision.tiny.ts';
import { parseGroupText } from '#lib/core/viewer/group-text.ts';
import { parseOrderStep } from '#lib/core/order-step.tiny.ts';
import {
	inQuery,
	escapedPath,
	parsed,
	message,
	lineCount,
	version,
	reviewNumber,
	lineNumber,
	byteSize,
	frameStamp,
	ViewSchema,
	sinceStartText
} from './fields.ts';
import { lineText, LineSpanSchema, PartLinesSchema } from './lines.ts';

/** Where the changes since start, read from `review` or `from`, exactly one of which is given. */
function sinceStartOf(query: {
	readonly from?: RevisionNumber | undefined;
	readonly review?: ReviewNumber | undefined;
}): SinceStart | undefined {
	if (query.review !== undefined) return { kind: 'review', review: query.review };
	if (query.from !== undefined) return { kind: 'version', version: query.from };
	return undefined;
}

const sinceFields = {
	version: inQuery(parseRevisionNumber),
	/** The earlier version to compare with. */
	from: inQuery(parseRevisionNumber).optional(),
	/** The finished review whose version to compare with. */
	review: inQuery(parseReviewNumber).optional()
};
const ONE_START = 'give either the version or the review to compare with, and not both';

/**
 * GET /api/diffs/:id/since?version=N&review=R (or `&from=M`): the changes
 * since a finished review, or since an earlier version (DESIGN 6.5), of the
 * version the page shows, which must be the current one. Exactly one of
 * `review` and `from` is given; read as the version and where they start.
 */
export const SinceQuerySchema = z.object(sinceFields).transform((q, context) => {
	const start = q.from !== undefined && q.review !== undefined ? undefined : sinceStartOf(q);
	if (start === undefined) {
		context.addIssue({ code: 'custom', message: ONE_START });
		return z.NEVER;
	}
	return { version: q.version, start };
});

/** GET /api/diffs/:id/since/file: one file of the changes since, by its path in them. */
export const SinceFileQuerySchema = z
	.object({ ...sinceFields, path: escapedPath })
	.transform((q, context) => {
		const start = q.from !== undefined && q.review !== undefined ? undefined : sinceStartOf(q);
		if (start === undefined) {
			context.addIssue({ code: 'custom', message: ONE_START });
			return z.NEVER;
		}
		return { version: q.version, start, path: q.path };
	});

/**
 * The base the source was compared with, by its name where the Delve knows it,
 * a range's branch or a pull request's base branch ("main"); null for "a newer base".
 */
export const sinceBase = parsed(z.string(), parseRevision).nullable();

/**
 * How the source moved between the two versions: new commits on top of the
 * earlier ones (`baseMoved` when the base moved too, as when the main branch
 * was merged in), rebased, uncommitted changes on a newer commit, or only
 * changed.
 */
export const MovementSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('new-commits'), baseMoved: z.boolean() }),
	z.object({ kind: z.literal('rebased') }),
	z.object({ kind: z.literal('newer-commit') }),
	z.object({ kind: z.literal('changed') })
]);

/**
 * One file of the changes since: `path` is its path in them (its new path, or
 * its old one when it was deleted since), and `oldPath` where it was in the
 * earlier version when that differs. `kind` is `author` for the author's
 * change alone, `conflicted` when the base's change did not apply cleanly to
 * it and it is compared head to head, and `base-only` when only the base's
 * change touched it, compared head to head and listed apart to fold away.
 * `putBack` is true when the author put it back as it was on the main branch:
 * it is no change of the current version, and none of its lines can be
 * ticked. `inDiff` is its path in the current version's diff, null when the
 * diff does not have it.
 */
export const SinceFileSchema = z.object({
	path: escapedPath,
	oldPath: escapedPath.nullable(),
	kind: z.enum(['author', 'conflicted', 'base-only']),
	change: message,
	added: lineCount,
	removed: lineCount,
	putBack: z.boolean(),
	inDiff: escapedPath.nullable()
});
export type SinceFileView = z.output<typeof SinceFileSchema>;

/** The changes since: the two versions, the review, how the source moved, and the files in path order. */
export const ChangesSinceSchema = z.object({
	version,
	from: version,
	review: reviewNumber.nullable(),
	movement: MovementSchema,
	/** The base's name where the Delve knows it ("main"); null for "a newer base". */
	base: sinceBase,
	/** How the source moved, in words for a sentence: "rebased onto main, then changed". */
	movementWords: message,
	files: z.array(SinceFileSchema)
});
export type ChangesSinceView = z.output<typeof ChangesSinceSchema>;

/**
 * A change of the current version's diff, in the file `inDiff` names: a line
 * on one side. Ticking a line of the changes since is ticking this change.
 */
const CurrentUnitSchema = z.object({ side: z.enum(['old', 'new']), line: lineNumber });

/**
 * A line of one file of the changes since, as a part's (`ShownLineSchema`):
 * `old` numbers are the earlier code's (after a rebase, with the base's change
 * applied), `new` numbers the current head's. A changed line has `unit`, the
 * current version's change it is, or null when it is none, as for a line the
 * author put back as it was, or a line only the earlier code had.
 */
const SinceLineSchema = z.discriminatedUnion('kind', [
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
		unit: CurrentUnitSchema.nullable()
	}),
	z.object({
		kind: z.literal('added'),
		new: lineNumber,
		text: lineText,
		noNewlineAtEnd: z.boolean(),
		unit: CurrentUnitSchema.nullable()
	})
]);
export type SinceLineView = z.output<typeof SinceLineSchema>;

/**
 * GET /api/diffs/:id/since/file: one file of the changes since, as it draws:
 * its hunks and the unchanged lines between them folded away, as a part's
 * blocks; a page opens those from the current version, by the `lines` route.
 * A binary file or a submodule has no blocks.
 */
export const SinceFileLinesSchema = z.object({
	file: SinceFileSchema,
	blocks: z.array(
		z.discriminatedUnion('kind', [
			z.object({ kind: z.literal('hidden'), old: LineSpanSchema, new: LineSpanSchema }),
			z.object({ kind: z.literal('hunk'), heading: lineText, lines: z.array(SinceLineSchema) })
		])
	),
	/** As a part's: the file is too large for its unchanged lines to be opened. */
	tooLarge: z.object({ size: byteSize, limit: byteSize }).nullable(),
	/** As a part's: a binary file's sizes and an image's sides, its earlier side as it was then. */
	sizes: PartLinesSchema.shape.sizes,
	image: PartLinesSchema.shape.image
});
export type SinceFileLines = z.output<typeof SinceFileLinesSchema>;

/**
 * GET /api/diffs/:id/since/part: one part's lines in the changes since a
 * review (DESIGN 6.5), of the current version, which the page shows.
 */
export const SincePartQuerySchema = z.object({
	version: inQuery(parseRevisionNumber),
	assignments: frameStamp,
	view: ViewSchema,
	compare: sinceStartText,
	group: parsed(z.string(), parseGroupText),
	path: escapedPath,
	step: inQuery(parseOrderStep).optional()
});
export type SincePartQuery = z.output<typeof SincePartQuerySchema>;

/**
 * One part's lines in the changes since, as a part's (`PartLinesSchema`):
 * the file as it was against as it is now, each change at home where the
 * current version reads it. A line that is no change of the current version,
 * such as one put back as it was, is drawn as the part's own;
 * `nothingToTick` counts them, since they have nothing to tick.
 */
export const SincePartLinesSchema = z.object({
	blocks: PartLinesSchema.shape.blocks,
	/** As a part's: a binary file's sizes and an image's sides, its earlier side as it was then. */
	sizes: PartLinesSchema.shape.sizes,
	image: PartLinesSchema.shape.image,
	tooLarge: z.object({ size: byteSize, limit: byteSize }).nullable(),
	language: PartLinesSchema.shape.language,
	nothingToTick: z.number().int().min(0)
});
export type SincePartLines = z.output<typeof SincePartLinesSchema>;
