/** Check and record a request under the same write lock as the draft itself.
 * A concurrent retry reads the comment as it is now. It cannot resurrect
 * words that were edited, deleted, or finished in another tab. */
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { DraftComment } from '#lib/core/review/draft-comment.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { Queries } from '../db/database.ts';
import { draftActionOf, recordDraftAction, type DraftAction } from '../db/tables/draft-actions.ts';
import { retireWriting } from '../db/tables/unfinished-comments.ts';
import { draftCommentOf } from '../db/tables/draft-comments.ts';
import type { ReportError } from './report-error.ts';

export function savedComment(
	q: Queries,
	id: ReportId,
	action: DraftAction
): Result<DraftComment | undefined, ReportError> {
	const prior = draftActionOf(q, id, action);
	if (!prior.ok) return prior;
	if (prior.value !== undefined) {
		if (prior.value.fingerprint !== action.fingerprint || prior.value.comment === undefined)
			return err({ kind: 'CommentChanged' });
		const comment = draftCommentOf(q, id, prior.value.comment);
		if (!comment.ok) return comment;
		return comment.value === undefined ? err({ kind: 'CommentNotFound' }) : ok(comment.value);
	}
	return ok(undefined);
}

export function saveCommentOnce(
	q: Queries,
	id: ReportId,
	action: DraftAction | undefined,
	save: () => Result<DraftComment, ReportError>
): Result<DraftComment, ReportError> {
	if (action === undefined) return save();
	const saved = savedComment(q, id, action);
	if (!saved.ok) return saved;
	if (saved.value !== undefined) return ok(saved.value);
	const result = save();
	if (result.ok) {
		recordDraftAction(q, id, action, result.value.id);
		if (action.writing !== undefined) retireWriting(q, id, action.writing);
	}
	return result;
}
