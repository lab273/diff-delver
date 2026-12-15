/**
 * The comment routes' half of the API: a stored comment and the overall review as the API gives them.
 */
import { createHash } from 'node:crypto';
import type { DraftAction } from '../db/tables/draft-actions.ts';
import { badRequest } from './present.ts';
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

/** Optional for older clients. Only the digest, never another copy of the words, is stored. */
export function draftAction(request: Request, body: unknown): DraftAction | Response | undefined {
	const key = request.headers.get('x-review-action');
	if (key === null) return undefined;
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key))
		return badRequest('the review action needs a valid identifier');
	const fingerprint = createHash('sha256')
		.update(JSON.stringify([request.method, new URL(request.url).pathname, body]))
		.digest('hex');
	const attempt = Number(request.headers.get('x-review-attempt') ?? 1);
	if (!Number.isSafeInteger(attempt) || attempt < 1) return badRequest('invalid attempt number');
	return { key, fingerprint, attempt };
}
