/**
 * Checking a diff for changes and bringing it up to date, and the changes a
 * page makes on the version it shows: ticks, summaries read, sorting and
 * deleting.
 */
import { parsePullRequestUrl } from '#lib/core/github/pull-request.ts';
import { z } from 'zod';
import {
	fileCount,
	message,
	version,
	escapedPath,
	frameStamp,
	ViewSchema,
	sinceStartText,
	unitCount
} from './fields.ts';
import { NextSourceSchema, DiffSummarySchema, UpdateViewSchema } from './delves.ts';
import { GroupKeySchema, orderStep, sectionId } from './places.ts';
import { writingToken, PartSchema, FileSchema } from './frame.ts';

/**
 * GET /api/diffs/:id/changes?seen=N: whether the diff has a newer version than
 * the one a page shows, and if not, whether its source has moved on.
 */
export const ChangeCheckSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('unchanged') }),
	/** An update is waiting; it would change this many files. `reason` says what changed. */
	z.object({ kind: z.literal('changed'), files: fileCount, reason: message }),
	/** The diff has a newer version than the page shows, made elsewhere, such as by the command. */
	z.object({ kind: z.literal('updated'), version }),
	z.object({ kind: z.literal('nothing-left'), reason: message, next: NextSourceSchema.nullable() }),
	z.object({ kind: z.literal('closed') })
]);
export type ChangeCheckResponse = z.output<typeof ChangeCheckSchema>;

/** The address is read as a GitHub identity. Nothing contacts the address supplied. */
export const LinkPullRequestSchema = z.strictObject({
	version,
	address: z.string().transform((address, context) => {
		const ref = parsePullRequestUrl(address);
		if (ref.ok) return ref.value;
		context.addIssue({
			code: 'custom',
			message: 'Paste a GitHub pull request address like https://github.com/owner/repo/pull/123.'
		});
		return z.NEVER;
	})
});
export type LinkPullRequest = z.input<typeof LinkPullRequestSchema>;

/** POST /api/diffs/:id/update: brings a diff up to date with its files. */
export const UpdateResponseSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('updated'), diff: DiffSummarySchema, update: UpdateViewSchema }),
	z.object({ kind: z.literal('unchanged'), diff: DiffSummarySchema }),
	z.object({ kind: z.literal('nothing-left'), reason: message, next: NextSourceSchema.nullable() })
]);
export type UpdateResponse = z.output<typeof UpdateResponseSchema>;

// Each request that changes a diff's sorting or marks names the version the page
// shows. When the diff has been updated since, nothing changes and the answer is
// 409 with a message saying to show the new version first, so a tick made on
// version 1 never marks what is new in version 2.

/** POST /api/diffs/:id/reviewed: marks a part of the shown version as reviewed, or not. */
export const MarkReviewedRequestSchema = z.object({
	version,
	target: z.discriminatedUnion('kind', [
		z.object({
			kind: z.literal('slice'),
			group: GroupKeySchema,
			path: escapedPath,
			/** The part's step in its section's reading order; null or left out after the steps. */
			step: orderStep.nullish(),
			sorting: frameStamp
		}),
		z.object({ kind: z.literal('file'), path: escapedPath }),
		z.object({ kind: z.literal('group'), group: GroupKeySchema, sorting: frameStamp })
	]),
	reviewed: z.boolean(),
	view: ViewSchema,
	/** In the changes since a review: only the target's changes since it (DESIGN 6.5). */
	compare: sinceStartText.optional()
});
export type MarkReviewedRequest = z.input<typeof MarkReviewedRequestSchema>;

/**
 * POST /api/diffs/:id/read: the reviewer has read the agent's overview, or a
 * section's summary, as the version the page shows has it (DESIGN 8.1).
 */
export const SummaryReadRequestSchema = z.object({
	version,
	place: z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('overview') }),
		z.object({ kind: z.literal('section'), section: sectionId })
	]),
	/** What names the words the page showed, from its frame. */
	writing: writingToken
});
export type SummaryReadRequest = z.input<typeof SummaryReadRequestSchema>;

/** Whether it was read: false when the version has other words there now, or none. */
export const SummaryReadSchema = z.object({ read: z.boolean() });
export type SummaryRead = z.output<typeof SummaryReadSchema>;

/**
 * What marking changed: the diff's summary with its progress, and the parts
 * and files of every file it touched, which the page puts in place of its own;
 * the groups' figures are their parts' sums.
 */
export const MarkedSchema = z.object({
	summary: DiffSummarySchema,
	sorting: frameStamp,
	parts: z.array(PartSchema),
	files: z.array(FileSchema),
	/**
	 * Every group's changes and how many are reviewed, as stored: a page whose
	 * own sums differ was behind another page's ticks, and fetches its frame again.
	 */
	groups: z.array(z.object({ key: GroupKeySchema, units: unitCount, reviewed: unitCount }))
});
export type Marked = z.output<typeof MarkedSchema>;

/** POST /api/diffs/:id/close and /reopen. */
export const StateChangeSchema = z.object({ diff: DiffSummarySchema });
export type StateChange = z.output<typeof StateChangeSchema>;

/** DELETE /api/diffs/:id. */
export const DeletedSchema = z.object({
	/** Set when the diff went but its space could not be freed yet; it is freed later by itself. */
	problem: message.nullable()
});
export type DeletedResponse = z.output<typeof DeletedSchema>;
