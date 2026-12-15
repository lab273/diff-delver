/** Receipts for draft writes. A later attempt must describe the same action. */
import { z } from 'zod';
import { parseDraftCommentId, type DraftCommentId } from '#lib/core/draft-comment-id.tiny.ts';
import { parseReviewNumber, type ReviewNumber } from '#lib/core/review-number.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { ok, type Result } from '#lib/core/result.ts';
import { nullable, parseRow, whole } from '../columns.ts';
import type { Queries } from '../database.ts';
import type { StoredRowInvalid } from '../database-error.ts';

export interface DraftAction {
	readonly attempt?: number;
	readonly writing?: string;
	readonly key: string;
	readonly fingerprint: string;
}
const receipt = z.object({
	fingerprint: z.string().length(64),
	comment: nullable(whole(parseDraftCommentId)),
	review: nullable(whole(parseReviewNumber)),
	kept: nullable(z.union([z.literal(0), z.literal(1)]).transform((n) => n === 1))
});

export function draftActionOf(
	q: Queries,
	id: ReportId,
	action: DraftAction
): Result<z.output<typeof receipt> | undefined, StoredRowInvalid> {
	const row = q.get(
		'SELECT fingerprint, comment_id AS comment, review_number AS review, draft_kept AS kept FROM draft_actions WHERE report_id = ? AND action = ?',
		id,
		action.key
	);
	return row === undefined ? ok(undefined) : parseRow('draft_actions', receipt, row);
}

export function recordDraftAction(
	q: Queries,
	id: ReportId,
	action: DraftAction,
	comment?: DraftCommentId
): void {
	q.run(
		'INSERT INTO draft_actions (report_id, action, fingerprint, comment_id) VALUES (?, ?, ?, ?)',
		id,
		action.key,
		action.fingerprint,
		comment ?? null
	);
}

export function recordFinish(
	q: Queries,
	id: ReportId,
	action: DraftAction | undefined,
	number: ReviewNumber,
	kept?: boolean
): void {
	if (action === undefined) return;
	q.run(
		'INSERT INTO draft_actions (report_id, action, fingerprint, review_number, draft_kept) VALUES (?, ?, ?, ?, ?)',
		id,
		action.key,
		action.fingerprint,
		number,
		kept === undefined ? null : Number(kept)
	);
}
