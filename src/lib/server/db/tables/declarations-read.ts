/**
 * The `declarations_read` table: which rows of Declarations changed the
 * reviewer has read in each Delve (DESIGN 8.7), by a hash of what each says
 * and where it is listed (`core/code/declaration-read.ts`), so a panel is
 * read while every row it lists is, in any version, and one whose rows change
 * is unread again. The only code that sees its rows.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
	parseDeclarationToken,
	type DeclarationToken
} from '#lib/core/code/declaration-token.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { map, type Result } from '#lib/core/result.ts';
import { parseRows, text } from '../columns.ts';
import type { Queries } from '../database.ts';
import type { StoredRowInvalid } from '../database-error.ts';

const row = z.object({ hash: text(parseDeclarationToken) });

/** What names a row as listed: the hash of its text (`declarationReadText`), as the table keeps it. */
export function declarationToken(readText: string): DeclarationToken {
	const token = parseDeclarationToken(createHash('sha256').update(readText, 'utf8').digest('hex'));
	if (!token.ok) throw new Error('A SHA-256 hash is 64 hexadecimal digits.');
	return token.value;
}

/** The rows of Declarations changed the Delve's reviewer has read. */
export function declarationsReadOf(
	q: Queries,
	report: ReportId
): Result<ReadonlySet<DeclarationToken>, StoredRowInvalid> {
	return map(
		parseRows(
			'declarations_read',
			row,
			q.all('SELECT row_hash AS hash FROM declarations_read WHERE report_id = ?', report)
		),
		(rows) => new Set(rows.map((r) => r.hash))
	);
}

/** Sets the read state of exactly these rows. Repeating a request changes nothing. */
export function markDeclarationsRead(
	q: Queries,
	report: ReportId,
	tokens: readonly DeclarationToken[],
	read: boolean
): void {
	const statement = read
		? 'INSERT INTO declarations_read (report_id, row_hash) VALUES (?, ?) ON CONFLICT DO NOTHING'
		: 'DELETE FROM declarations_read WHERE report_id = ? AND row_hash = ?';
	for (const token of tokens) q.run(statement, report, token);
}
