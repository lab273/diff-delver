/** Finishing a review, what it would hand over, and the finished reviews. */
import { z } from 'zod';
import { textForAgent } from '#lib/core/text-for-agent.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { GITHUB_REVIEW_KINDS } from '#lib/core/github/github-review.ts';
import { PULL_REQUEST_AUTHORSHIPS } from '#lib/core/github/authorship.ts';
import { parseHandoverCount } from '#lib/core/handover-count.tiny.ts';
import { parseCommentCount } from '#lib/core/comment-count.tiny.ts';
import { parseGitHubReviewAddress } from '#lib/core/github/github-review-address.tiny.ts';
import { draftCommentId, editCount, shownResolution } from './drafts.ts';
import { inQuery, reviewNumber, version, parsed, timestamp, unitCount } from './fields.ts';

const reviewText = z.string().transform(textForAgent);

/** A comment of the draft as the page showed it, so nothing else is handed over unseen. */
const shownComment = z.strictObject({ id: draftCommentId, edits: editCount });

/** GET /api/diffs/[id]/reviews/preview?version=N: from a page that shows `version`. */
export const ReviewPreviewQuerySchema = z.object({ version: inQuery(parseRevisionNumber) });

/** What finishing the draft now would hand over, numbered as the next review. */
export const ReviewPreviewSchema = z.strictObject({
	number: reviewNumber,
	text: reviewText,
	/** The draft's comments it holds: sent back to finish it. */
	comments: z.array(shownComment),
	/** How many times the overall review it holds had been changed: sent back to finish it. */
	overall: editCount,
	/** The threads of earlier reviews it resolves or opens again: sent back to finish it. */
	resolutions: z.array(shownResolution),
	/**
	 * For a pull request's Delve, what posting it would put on GitHub: the
	 * review's text as posted, without the hidden mark made then, and which
	 * comments go on their lines; the rest go in the text. Null for others.
	 */
	github: z.strictObject({ body: z.string(), onLines: z.array(draftCommentId) }).nullable()
});
export type ReviewPreviewView = z.infer<typeof ReviewPreviewSchema>;

/** POST /api/diffs/[id]/reviews: finish the draft the page showed, on the version it shows. */
export const FinishReviewSchema = z.strictObject({
	version,
	comments: z.array(shownComment).max(100_000),
	/** How many times the overall review had been changed when the page showed it. */
	overall: editCount,
	/** The threads of earlier reviews it resolved or opened again when the page showed it; left out, none. */
	resolutions: z.array(shownResolution).max(100_000).optional(),
	/**
	 * The review the page means to finish, the next one it shows, so that two
	 * finishes of the same draft, as from two tabs, make one review: refused
	 * when another was finished since. Left out, whichever is next.
	 */
	review: reviewNumber.optional(),
	/**
	 * For a pull request's Delve, to post it to GitHub as one review too:
	 * published as `kind`, or, with `draft`, left a draft there, `kind` set aside.
	 */
	github: z.strictObject({ kind: z.enum(GITHUB_REVIEW_KINDS), draft: z.boolean() }).optional(),
	/**
	 * To finish and copy only without looking on GitHub for an earlier post of
	 * the review that went unanswered, which may then be on GitHub too: the
	 * reviewer's choice once GitHub could not be asked (`EarlierPostUnchecked`).
	 */
	forgetEarlierPost: z.literal(true).optional()
});
export type FinishReview = z.infer<typeof FinishReviewSchema>;

/** One way a review was handed over, again and again: how many times, the first and the latest. */
const handover = z.strictObject({
	times: parsed(z.number(), parseHandoverCount),
	first: timestamp,
	last: timestamp
});

/** A finished review: its number, the version it was finished on, and the text handed over. */
export const FinishedReviewSchema = z.strictObject({
	number: reviewNumber,
	version,
	submittedAt: timestamp,
	comments: parsed(z.number(), parseCommentCount),
	/** How many lines it flagged to look at again. */
	flags: parsed(z.number(), parseCommentCount),
	/** Whether it holds an overall review. */
	overall: z.boolean(),
	/** How many threads of earlier reviews it resolved or opened again. */
	resolutions: parsed(z.number(), parseCommentCount),
	progress: z.strictObject({
		counted: unitCount,
		reviewed: unitCount,
		ignored: unitCount,
		uncategorised: unitCount
	}),
	text: reviewText,
	/** Where it was posted on GitHub, when it was. */
	posted: z
		.strictObject({
			as: z.enum(['comment', 'approve', 'request-changes', 'draft']),
			/** The review on GitHub, or for a draft, the pull request's changes, where it is submitted. */
			address: parsed(z.string(), parseGitHubReviewAddress),
			/** How many comments went in the review's text, since GitHub shows no lines for them. */
			inText: parsed(z.number(), parseCommentCount),
			at: timestamp
		})
		.nullable(),
	/** When it was copied from a page: at its finish or later; null when that was never noted. */
	copied: handover.nullable(),
	/** When an agent read it from its start with get_review; null when none has. */
	read: handover.nullable()
});
export type FinishedReviewView = z.infer<typeof FinishedReviewSchema>;

/**
 * POST /api/diffs/[id]/reviews's answer: the review just finished, and, when
 * it is one an earlier post had put on GitHub whose answer never came, found
 * there and finished as it was posted then, whether anything added or
 * changed since is still in the draft.
 */
export const JustFinishedSchema = FinishedReviewSchema.extend({
	earlier: z.strictObject({ draftKept: z.boolean() }).nullable()
});
export type JustFinishedView = z.infer<typeof JustFinishedSchema>;

/** GET /api/diffs/[id]/reviews: every finished review, oldest first, with the daemon's time. */
export const FinishedReviewsSchema = z.strictObject({
	now: timestamp,
	reviews: z.array(FinishedReviewSchema)
});
export type FinishedReviewsView = z.infer<typeof FinishedReviewsSchema>;

/**
 * GET /api/diffs/[id]/reviews/authorship, for a pull request's Delve: whether
 * the person signed in to GitHub opened it (`you`), someone else did
 * (`another`), or that cannot be known now (`unknown`), as when they are
 * signed out or GitHub cannot be reached.
 */
export const PullRequestAuthorshipSchema = z.strictObject({
	author: z.enum(PULL_REQUEST_AUTHORSHIPS)
});
export type PullRequestAuthorshipView = z.infer<typeof PullRequestAuthorshipSchema>;
