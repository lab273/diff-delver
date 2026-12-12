/**
 * The draft's comments and flags (`draft_comments`): each on the revision that
 * supplied its snapshot, with its path's bytes, side and lines in that tree,
 * when it was written and when its words last changed, and how many times
 * its words were changed, and whether its file is one the diff changes (a
 * comment on any other file of the version is on its new side). Its lines
 * never change; its words can. A reply to
 * a thread of an earlier review is a comment that names it (`reply_to`). Ids
 * only count up, so a deleted comment's id is never given to another.
 */
import { z } from 'zod';
import { parseDraftCommentId, type DraftCommentId } from '#lib/core/draft-comment-id.tiny.ts';
import { parseEditCount } from '#lib/core/edit-count.tiny.ts';
import { parseLineNumber } from '#lib/core/line-number.tiny.ts';
import { repoPathBytes } from '#lib/core/path-bytes.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import {
	MAX_COMMENT_LENGTH,
	type CommentAnchor,
	type DraftComment,
	type ThreadKind
} from '#lib/core/review/draft-comment.ts';
import { ok, type Result } from '#lib/core/result.ts';
import { parseThreadId, type ThreadId } from '#lib/core/thread-id.tiny.ts';
import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
import { nullable, parseRow, parseRows, repoPath, timestamp, whole } from '../columns.ts';
import type { Queries } from '../database.ts';
import type { StoredRowInvalid } from '../database-error.ts';

const row = z
	.object({
		id: whole(parseDraftCommentId),
		kind: z.enum(['comment', 'flag']),
		version: whole(parseRevisionNumber),
		path: repoPath,
		side: z.enum(['old', 'new']),
		first: whole(parseLineNumber),
		last: whole(parseLineNumber),
		body: z.string().max(MAX_COMMENT_LENGTH),
		writtenAt: timestamp,
		editedAt: nullable(timestamp),
		edits: whole(parseEditCount),
		replyTo: nullable(whole(parseThreadId)),
		fileInDiff: z.union([z.literal(0), z.literal(1)])
	})
	.refine(({ kind, first, last, body }) => last >= first && (kind === 'flag' || body.trim() !== ''))
	.transform(
		({
			id,
			kind,
			version,
			path,
			side,
			first,
			last,
			body,
			writtenAt,
			editedAt,
			edits,
			replyTo,
			fileInDiff
		}): DraftComment => ({
			id,
			kind,
			version,
			anchor: { path, side, first, last },
			body,
			writtenAt,
			editedAt,
			edits,
			replyTo,
			fileInDiff: fileInDiff === 1
		})
	);

/** A comment's columns, with its revision's number as its version. */
const COLUMNS = `c.id, c.kind, r.number AS version, c.path, c.side, c.first_line AS first,
	c.last_line AS last, c.body, c.written_at AS writtenAt, c.edited_at AS editedAt, c.edits,
	c.reply_to AS replyTo, c.file_in_diff AS fileInDiff`;

/** All comments in the Delve's draft, in the order they were saved. */
export function draftCommentsOf(q: Queries, report: ReportId) {
	return parseRows(
		'draft_comments',
		row,
		q.all(
			`SELECT ${COLUMNS}
			 FROM revisions r JOIN draft_comments c ON r.id = c.revision_id
			 WHERE r.report_id = ? ORDER BY c.id`,
			report
		)
	);
}

/** One comment of the Delve's draft, or undefined when the Delve has none with that id. */
export function draftCommentOf(
	q: Queries,
	report: ReportId,
	id: DraftCommentId
): Result<DraftComment | undefined, StoredRowInvalid> {
	const found = q.get(
		`SELECT ${COLUMNS}
		 FROM revisions r JOIN draft_comments c ON r.id = c.revision_id
		 WHERE r.report_id = ? AND c.id = ?`,
		report,
		id
	);
	return found === undefined ? ok(undefined) : parseRow('draft_comments', row, found);
}

export function insertDraftComment(
	q: Queries,
	revision: RevisionId,
	kind: ThreadKind,
	anchor: CommentAnchor,
	body: string,
	now: Timestamp,
	fileInDiff: boolean,
	replyTo?: ThreadId
): Result<DraftComment, StoredRowInvalid> {
	const saved = q.get(
		`INSERT INTO draft_comments (revision_id, kind, path, side, first_line, last_line, body,
			written_at, edits, reply_to, file_in_diff)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
		 RETURNING id`,
		revision,
		kind,
		repoPathBytes(anchor.path),
		anchor.side,
		anchor.first,
		anchor.last,
		body,
		now,
		replyTo ?? null,
		fileInDiff ? 1 : 0
	);
	// Read back as any comment is read, so what is answered is what was stored.
	const stored = q.get(
		`SELECT ${COLUMNS}
		 FROM revisions r JOIN draft_comments c ON r.id = c.revision_id WHERE c.id = ?`,
		Number(saved?.['id'])
	);
	return parseRow('draft_comments', row, stored ?? {});
}

/**
 * The flag of the draft on exactly these lines of `revision`, if there is
 * one: flagging lines again finds it, and makes no second one.
 */
export function draftFlagOn(
	q: Queries,
	revision: RevisionId,
	anchor: CommentAnchor
): Result<DraftComment | undefined, StoredRowInvalid> {
	const found = q.get(
		`SELECT ${COLUMNS}
		 FROM revisions r JOIN draft_comments c ON r.id = c.revision_id
		 WHERE c.revision_id = ? AND c.kind = 'flag' AND c.reply_to IS NULL AND c.path = ? AND c.side = ?
			AND c.first_line = ? AND c.last_line = ?
		 ORDER BY c.id LIMIT 1`,
		revision,
		repoPathBytes(anchor.path),
		anchor.side,
		anchor.first,
		anchor.last
	);
	return found === undefined ? ok(undefined) : parseRow('draft_comments', row, found);
}

/** The draft's reply to a thread, if it has one: a thread has at most one in a draft. */
export function draftReplyTo(
	q: Queries,
	report: ReportId,
	thread: ThreadId
): Result<DraftComment | undefined, StoredRowInvalid> {
	const found = q.get(
		`SELECT ${COLUMNS}
		 FROM revisions r JOIN draft_comments c ON r.id = c.revision_id
		 WHERE r.report_id = ? AND c.reply_to = ? ORDER BY c.id LIMIT 1`,
		report,
		thread
	);
	return found === undefined ? ok(undefined) : parseRow('draft_comments', row, found);
}

/** Changes a comment's words, and says when. Its lines stay as they were. */
export function updateDraftComment(
	q: Queries,
	id: DraftCommentId,
	body: string,
	now: Timestamp
): void {
	q.run(
		'UPDATE draft_comments SET body = ?, edited_at = ?, edits = edits + 1 WHERE id = ?',
		body,
		now,
		id
	);
}

/**
 * Gives a draft comment a new id, keeping all else: for one whose earlier
 * words were finished as part of a review while its new words stay in the
 * draft, since a finished comment's id is never in the draft again.
 */
export function renumberDraftComment(q: Queries, id: DraftCommentId): void {
	q.run(
		`INSERT INTO draft_comments (revision_id, kind, path, side, first_line, last_line, body,
			written_at, edited_at, edits, reply_to, file_in_diff)
		 SELECT revision_id, kind, path, side, first_line, last_line, body, written_at, edited_at, edits,
			reply_to, file_in_diff
		 FROM draft_comments WHERE id = ?`,
		id
	);
	deleteDraftComment(q, id);
}

export function deleteDraftComment(q: Queries, id: DraftCommentId): void {
	q.run('DELETE FROM draft_comments WHERE id = ?', id);
}
