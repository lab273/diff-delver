/** Private, recoverable editor contents. Neither a review nor an agent reads these. */
import { z } from 'zod';
import { SaveWritingSchema, type SaveWriting } from '#lib/api/schemas/drafts.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { ok, err, type Result } from '#lib/core/result.ts';
import type { Queries } from '../database.ts';
import type { StoredRowInvalid } from '../database-error.ts';
import { parseRows } from '../columns.ts';

const row = z
	.object({ payload: z.string() })
	.transform(({ payload }, ctx) => {
		try {
			const parsed: unknown = JSON.parse(payload);
			return parsed;
		} catch {
			ctx.addIssue({ code: 'custom', message: 'invalid comment text' });
			return z.NEVER;
		}
	})
	.pipe(SaveWritingSchema);

export function unfinishedOf(
	q: Queries,
	id: ReportId
): Result<readonly SaveWriting[], StoredRowInvalid> {
	return parseRows(
		'unfinished_comments',
		row,
		q.all('SELECT payload FROM unfinished_comments WHERE report_id = ? AND payload IS NOT NULL', id)
	);
}

export function retireWriting(q: Queries, id: ReportId, key: string): void {
	q.run(
		`INSERT INTO unfinished_comments (report_id,editor,sequence,payload) VALUES (?, ?, 0, NULL)
 ON CONFLICT(report_id,editor) DO UPDATE SET payload=NULL`,
		id,
		key
	);
}

export function storeWriting(
	q: Queries,
	id: ReportId,
	writing: SaveWriting
): Result<SaveWriting, { kind: 'CommentChanged' }> {
	if (writing.content === null) {
		retireWriting(q, id, writing.key);
		return ok(writing);
	}
	const payload = JSON.stringify(writing);
	const saved = q.get(
		`INSERT INTO unfinished_comments (report_id,editor,sequence,payload) VALUES (?, ?, ?, ?)
 ON CONFLICT(report_id,editor) DO UPDATE SET sequence=excluded.sequence,payload=excluded.payload
 WHERE payload IS NOT NULL AND (sequence < excluded.sequence OR payload=excluded.payload)
 RETURNING sequence`,
		id,
		writing.key,
		writing.sequence,
		payload
	);
	return saved === undefined ? err({ kind: 'CommentChanged' }) : ok(writing);
}
