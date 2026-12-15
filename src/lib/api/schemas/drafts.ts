/**
 * The reviewer's draft: comments and flags, the overall review, the agent's
 * notes and questions acted on, the threads of earlier reviews replied to and
 * resolved, and a thread's change.
 */
import { z } from 'zod';
import { parseEditCount } from '#lib/core/edit-count.tiny.ts';
import { MAX_COMMENT_LENGTH } from '#lib/core/review/draft-comment.ts';
import { parseDraftCommentId } from '#lib/core/draft-comment-id.tiny.ts';
import { MAX_OVERALL_REVIEW_LENGTH } from '#lib/core/review/overall-review.ts';
import { MAX_QUESTION_LENGTH } from '#lib/core/review/agent-request.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseThreadId } from '#lib/core/thread-id.tiny.ts';
import { parseReviewNumber } from '#lib/core/review-number.tiny.ts';
import {
	parsed,
	escapedPath,
	lineNumber,
	version,
	timestamp,
	inQuery,
	lineCount
} from './fields.ts';
import {
	threadId,
	agentNoteId,
	AgentNoteSchema,
	side,
	agentRequestId,
	AgentRequestSchema,
	threadAnchor
} from './frame.ts';
import { sectionId } from './places.ts';
import { lineText, LineSpanSchema } from './lines.ts';

export const editCount = parsed(z.number(), parseEditCount);

const commentRange = z.strictObject({
	path: escapedPath,
	side: z.enum(['old', 'new']),
	first: lineNumber,
	last: lineNumber
});
/** A comment's words, or a flag's; only a flag's may be empty, which the report service checks. */
const commentBody = z.string().max(MAX_COMMENT_LENGTH, 'the comment is too long');

/** A comment, the reviewer's words on lines, or a flag, their "look at this again", whose words are optional. */
const threadKind = z.enum(['comment', 'flag']);

/** What a comment or a flag is: its kind, the version its lines are in, its lines and its words. */
const draftThread = z.strictObject({
	kind: threadKind,
	version,
	anchor: commentRange,
	body: commentBody
});

/** POST /api/diffs/[id]/comments: a new comment, or a flag, on lines of the version the page shows. */
export const AddDraftCommentSchema = draftThread
	.extend({ writing: z.uuidv4().optional() })
	.refine(({ kind, body }) => kind === 'flag' || body.trim() !== '', {
		message: 'write a comment before saving',
		path: ['body']
	});
export type AddDraftComment = z.infer<typeof AddDraftCommentSchema>;

/** POST /api/diffs/[id]/comments/[comment]: a comment's or a flag's new words, from a page that shows `version`. */
export const EditDraftCommentSchema = z.strictObject({
	version,
	/** How many times the comment's words had been changed when the page read them. */
	edits: editCount,
	writing: z.uuidv4().optional(),
	body: commentBody
});
export type EditDraftComment = z.infer<typeof EditDraftCommentSchema>;

/** DELETE /api/diffs/[id]/comments/[comment], from a page that shows `version`. */
export const DeleteDraftCommentSchema = z.strictObject({ version, edits: editCount });
export type DeleteDraftComment = z.infer<typeof DeleteDraftCommentSchema>;

export const draftCommentId = parsed(z.number(), parseDraftCommentId);

/** One saved comment or flag: the version its lines are in, its words, and when they were written. */
export const DraftCommentSchema = draftThread.extend({
	id: draftCommentId,
	/** The thread of an earlier review it replies to, or null for a comment of the draft's own. */
	replyTo: threadId.nullable(),
	writtenAt: timestamp,
	/** When its words were last changed, or null while they are as first written. */
	editedAt: timestamp.nullable(),
	/** How many times its words have been changed: sent back with a change or a deletion. */
	edits: editCount,
	/**
	 * Whether its file is one its version's diff changes; a comment on any
	 * other file of the version is on its new side, read in the file reader.
	 */
	fileInDiff: z.boolean()
});
export type DraftCommentView = z.infer<typeof DraftCommentSchema>;

/** The draft's overall review: its words ('' for none), when they last changed, and how many times. */
export const OverallReviewSchema = z.strictObject({
	body: z.string(),
	/** When its words last changed, or null when they never have. */
	changedAt: timestamp.nullable(),
	/** How many times its words have been changed: sent back with a change, and to finish. */
	edits: editCount
});
export type OverallReviewView = z.infer<typeof OverallReviewSchema>;

/** POST /api/diffs/[id]/overall: the overall review's new words, on the words the page read. */
export const SaveOverallReviewSchema = z.strictObject({
	edits: editCount,
	/** Exactly as typed; only white space empties it. */
	body: z.string().max(MAX_OVERALL_REVIEW_LENGTH, 'the overall review is too long')
});
export type SaveOverallReview = z.infer<typeof SaveOverallReviewSchema>;

/** A thread of an earlier review the draft resolves, or opens again. */
export const shownResolution = z.strictObject({ thread: threadId, resolved: z.boolean() });

// Unfinished text stays outside the review until the reviewer submits it.
export const SaveWritingSchema = z.strictObject({
	key: z.uuidv4(),
	sequence: z.int().positive(),
	content: z
		.strictObject({
			version,
			anchor: commentRange,
			body: commentBody,
			fileInDiff: z.boolean(),
			editing: z.strictObject({ id: draftCommentId, edits: editCount }).nullable()
		})
		.nullable()
});
export type SaveWriting = z.infer<typeof SaveWritingSchema>;

/** GET /api/diffs/[id]/comments: the whole draft, with the daemon's time to say how long ago. */
export const DraftCommentsSchema = z.strictObject({
	now: timestamp,
	comments: z.array(DraftCommentSchema),
	writing: z.array(SaveWritingSchema).optional(),
	overall: OverallReviewSchema,
	/** The threads of earlier reviews it resolves or opens again. */
	resolutions: z.array(shownResolution)
});
export type DraftCommentsView = z.infer<typeof DraftCommentsSchema>;

/**
 * POST /api/diffs/[id]/notes, from a page that shows `version`, the current
 * one: dismisses a note, promotes one into the draft, or brings back every
 * note dismissed on the version.
 */
export const NoteActionSchema = z.discriminatedUnion('action', [
	z.strictObject({ action: z.literal('dismiss'), version, note: agentNoteId }),
	z.strictObject({ action: z.literal('promote'), version, note: agentNoteId }),
	z.strictObject({ action: z.literal('bring-back'), version })
]);
export type NoteAction = z.infer<typeof NoteActionSchema>;

/** What a note action left: the version's notes, how many are promoted, and the comment a promoted note became. */
export const NotesChangedSchema = z.strictObject({
	notes: z.array(AgentNoteSchema),
	promoted: z.number().int().min(0),
	comment: DraftCommentSchema.nullable()
});
export type NotesChangedView = z.infer<typeof NotesChangedSchema>;

/**
 * POST /api/diffs/[id]/requests, from a page that shows `version`, the
 * current one: asks the agent about lines, a file or a section, cancels a
 * question, or promotes an answered one into the draft.
 */
export const RequestActionSchema = z.discriminatedUnion('action', [
	z.strictObject({
		action: z.literal('ask'),
		version,
		about: z.discriminatedUnion('kind', [
			z.strictObject({
				kind: z.literal('lines'),
				path: escapedPath,
				side,
				first: lineNumber,
				last: lineNumber
			}),
			z.strictObject({ kind: z.literal('file'), path: escapedPath }),
			z.strictObject({ kind: z.literal('section'), section: sectionId })
		]),
		question: z.string().max(MAX_QUESTION_LENGTH * 2)
	}),
	z.strictObject({ action: z.literal('cancel'), version, request: agentRequestId }),
	z.strictObject({ action: z.literal('promote'), version, request: agentRequestId })
]);
export type RequestAction = z.infer<typeof RequestActionSchema>;

/** What a request action left: the Delve's questions, the one just asked, and the comment a promoted one became. */
export const RequestsChangedSchema = z.strictObject({
	requests: z.array(AgentRequestSchema),
	asked: agentRequestId.nullable(),
	comment: DraftCommentSchema.nullable()
});
export type RequestsChangedView = z.infer<typeof RequestsChangedSchema>;

/**
 * POST /api/diffs/[id]/threads, from a page that shows `version`, the current
 * one: replies to a thread of an earlier review, resolves it, opens it again,
 * or takes back what the draft did to it.
 */
export const ThreadActionSchema = z.discriminatedUnion('action', [
	z.strictObject({ action: z.literal('reply'), version, thread: threadId, body: commentBody }),
	z.strictObject({ action: z.literal('resolve'), version, thread: threadId }),
	z.strictObject({ action: z.literal('reopen'), version, thread: threadId }),
	z.strictObject({ action: z.literal('undo'), version, thread: threadId })
]);
export type ThreadAction = z.infer<typeof ThreadActionSchema>;

/** What a thread action left: the draft's resolutions, and the reply just saved. */
export const ThreadsChangedSchema = z.strictObject({
	resolutions: z.array(shownResolution),
	comment: DraftCommentSchema.nullable()
});
export type ThreadsChangedView = z.infer<typeof ThreadsChangedSchema>;

/**
 * GET /api/diffs/:id/threads/change?version=N&thread=T: a thread's change
 * (DESIGN 6.5), for a page that shows version N, or with `review=R` the
 * Delve as of that finished review, with the thread as it stood then.
 */
export const ThreadChangeQuerySchema = z.object({
	version: inQuery(parseRevisionNumber),
	thread: inQuery(parseThreadId),
	review: inQuery(parseReviewNumber).optional()
});

/** A line of a thread's change: `old` numbers are the earlier version's, `new` the version shown's. */
const ThreadChangeLineSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('context'), old: lineNumber, new: lineNumber, text: lineText }),
	z.object({ kind: z.literal('deleted'), old: lineNumber, text: lineText }),
	z.object({ kind: z.literal('added'), new: lineNumber, text: lineText })
]);
export type ThreadChangeLineView = z.output<typeof ThreadChangeLineSchema>;

/**
 * A thread's change: its lines in version `from`, the last anything was said
 * or done on it in, against what is at their place in the version shown, as
 * blocks of lines with the thread's unchanged lines between them folded
 * away; for one on the old side, against what stands at their place in the
 * head shown, with what became of its lines (`now`), that every one is
 * there as it was (`kept`), or as the code before the change, base against
 * base, with why (`before`); or that git changed none of its lines (`same`), that its file is no
 * longer text (`not-text`), that the two versions cannot be compared
 * (`unrelated`), or, with no `earlier` lines, that they were gone in version
 * `from` (`gone`) or that it is later than the version shown (`later`).
 */
const threadChangeBlocks = z.array(
	z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('hidden'), old: LineSpanSchema, new: LineSpanSchema }),
		z.object({ kind: z.literal('lines'), lines: z.array(ThreadChangeLineSchema) })
	])
);

export const ThreadChangeSchema = z.object({
	from: version,
	earlier: threadAnchor.nullable(),
	change: z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('changed'), blocks: threadChangeBlocks }),
		z.object({
			kind: z.literal('now'),
			blocks: threadChangeBlocks,
			lines: z.object({ kept: lineCount, changed: lineCount, removed: lineCount })
		}),
		z.object({
			kind: z.literal('before'),
			blocks: threadChangeBlocks,
			why: z.enum(['still-removed', 'removed-on-main', 'unconfirmed'])
		}),
		z.object({ kind: z.literal('kept') }),
		z.object({ kind: z.literal('same'), side }),
		z.object({ kind: z.literal('not-text') }),
		z.object({ kind: z.literal('unrelated') }),
		z.object({ kind: z.literal('gone') }),
		z.object({ kind: z.literal('later') })
	])
});
export type ThreadChangeView = z.output<typeof ThreadChangeSchema>;

/** A comment's id in an address, where it is text. */
export const DraftCommentIdInAddressSchema = parsed(
	z.string().regex(/^[1-9][0-9]{0,15}$/),
	(text) => parseDraftCommentId(Number(text))
);

/** A finished review's number in an address, where it is text. */
export const ReviewNumberInAddressSchema = parsed(z.string().regex(/^[1-9][0-9]{0,8}$/), (text) =>
	parseReviewNumber(Number(text))
);
