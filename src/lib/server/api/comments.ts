/**
 * The comment routes' half of the API: a stored comment and the overall review as the API gives them.
 */
import type { DraftCommentView, OverallReviewView } from '#lib/api/schemas.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import type { DraftComment } from '#lib/core/review/draft-comment.ts';
import type { OverallReview } from '#lib/core/review/overall-review.ts';

export function commentView(comment: DraftComment): DraftCommentView {
	return {
		id: comment.id,
		kind: comment.kind,
		version: comment.version,
		anchor: { ...comment.anchor, path: escapedRepoPath(comment.anchor.path) },
		body: comment.body,
		writtenAt: comment.writtenAt,
		editedAt: comment.editedAt ?? null,
		edits: comment.edits,
		replyTo: comment.replyTo ?? null,
		fileInDiff: comment.fileInDiff
	};
}

export function overallReviewView(overall: OverallReview): OverallReviewView {
	return { body: overall.body, changedAt: overall.changedAt ?? null, edits: overall.edits };
}

/** Drafts are the reviewer's alone: never kept by a browser or anything between. */
export const PRIVATE = { 'cache-control': 'no-store' };
