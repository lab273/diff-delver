/**
 * The `agent_notes` table: the agent's labelled notes on lines of one version
 * (DESIGN 5), kept apart from the reviewer's draft. Their words are agent
 * text, sanitised when a page shows them. The only code that sees its rows.
 */
import { z } from 'zod';
import { parseAgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
import { parseAgentNoteId, type AgentNoteId } from '#lib/core/agent-note-id.tiny.ts';
import { parseLineNumber } from '#lib/core/line-number.tiny.ts';
import { repoPathBytes } from '#lib/core/path-bytes.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import { parseRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import {
	NOTE_LABELS,
	type AgentNote,
	type EarlierNotes,
	type NewNote,
	type NoteState
} from '#lib/core/review/agent-note.ts';
import { ok, type Result } from '#lib/core/result.ts';
import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
import { parseRow, parseRows, repoPath, text, timestamp, whole } from '../columns.ts';
import type { Queries } from '../database.ts';
import type { StoredRowInvalid } from '../database-error.ts';

const row = z
	.object({
		id: whole(parseAgentNoteId),
		version: whole(parseRevisionNumber),
		label: z.enum(NOTE_LABELS),
		path: repoPath,
		side: z.enum(['old', 'new']),
		first: whole(parseLineNumber),
		last: whole(parseLineNumber),
		body: text(parseAgentMarkdown),
		state: z.enum(['waiting', 'dismissed', 'promoted']),
		writtenAt: timestamp
	})
	.refine(({ first, last }) => last >= first)
	.transform(
		({ id, version, label, path, side, first, last, body, state, writtenAt }): AgentNote => ({
			id,
			version,
			label,
			anchor: { path, side, first, last },
			text: body,
			state,
			writtenAt
		})
	);

const COLUMNS = `n.id, r.number AS version, n.label, n.path, n.side, n.first_line AS first,
	n.last_line AS last, n.body, n.state, n.written_at AS writtenAt`;

/** A revision's notes, in the order they were added. */
export function agentNotesOf(
	q: Queries,
	revision: RevisionId
): Result<readonly AgentNote[], StoredRowInvalid> {
	return parseRows(
		'agent_notes',
		row,
		q.all(
			`SELECT ${COLUMNS} FROM revisions r JOIN agent_notes n ON r.id = n.revision_id
			 WHERE n.revision_id = ? ORDER BY n.id`,
			revision
		)
	);
}

/** One note of the report, on whichever version, or undefined when it has none with that id. */
export function agentNoteOf(
	q: Queries,
	report: ReportId,
	id: AgentNoteId
): Result<AgentNote | undefined, StoredRowInvalid> {
	const found = q.get(
		`SELECT ${COLUMNS} FROM revisions r JOIN agent_notes n ON r.id = n.revision_id
		 WHERE r.report_id = ? AND n.id = ?`,
		report,
		id
	);
	return found === undefined ? ok(undefined) : parseRow('agent_notes', row, found);
}

/**
 * The notes the reviewer left waiting on the version just before `before`
 * that the update to `before` did not carry, and how many: what the agent said
 * of code that changed. It is said on the version that update made, when it is
 * news, and not on every version after. A note carried on is counted where it
 * is now, in the state the reviewer gave it there.
 */
export function notesLeftBehind(
	q: Queries,
	report: ReportId,
	before: RevisionNumber
): Result<EarlierNotes | undefined, StoredRowInvalid> {
	const found = q.get(
		`SELECT r.number AS version, count(*) AS waiting
		 FROM revisions r JOIN agent_notes n ON r.id = n.revision_id
		 WHERE r.report_id = ? AND r.number = ? - 1 AND n.state = 'waiting' AND n.carried = 0
		 GROUP BY r.number`,
		report,
		before
	);
	return found === undefined ? ok(undefined) : parseRow('agent_notes', earlier, found);
}

const earlier = z.object({ version: whole(parseRevisionNumber), waiting: z.number().int().min(1) });

export function insertAgentNote(
	q: Queries,
	revision: RevisionId,
	note: NewNote,
	now: Timestamp
): void {
	q.run(
		`INSERT INTO agent_notes (revision_id, label, path, side, first_line, last_line, body, written_at, state)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting')`,
		revision,
		note.label,
		repoPathBytes(note.anchor.path),
		note.anchor.side,
		note.anchor.first,
		note.anchor.last,
		note.text,
		now
	);
}

/**
 * A note of an earlier version carried to a later one (`core/update/carry-notes.ts`):
 * its label, words, state and when it was written as they were, on its lines
 * there. The earlier note is marked carried, so it is not counted as left behind.
 */
export function insertCarriedNote(
	q: Queries,
	revision: RevisionId,
	note: Pick<AgentNote, 'id' | 'label' | 'anchor' | 'text' | 'state' | 'writtenAt'>
): void {
	q.run('UPDATE agent_notes SET carried = 1 WHERE id = ?', note.id);
	q.run(
		`INSERT INTO agent_notes (revision_id, label, path, side, first_line, last_line, body, written_at, state)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		revision,
		note.label,
		repoPathBytes(note.anchor.path),
		note.anchor.side,
		note.anchor.first,
		note.anchor.last,
		note.text,
		note.writtenAt,
		note.state
	);
}

/** Removes a revision's notes the reviewer has not acted on: the agent's own, to replace them. */
export function removeWaitingNotes(q: Queries, revision: RevisionId): number {
	return q.run("DELETE FROM agent_notes WHERE revision_id = ? AND state = 'waiting'", revision);
}

export function setNoteState(q: Queries, id: AgentNoteId, state: NoteState): void {
	q.run('UPDATE agent_notes SET state = ? WHERE id = ?', state, id);
}

/** Brings back every dismissed note of a revision, for the reviewer who wants them again; how many. */
export function restoreDismissedNotes(q: Queries, revision: RevisionId): number {
	return q.run(
		"UPDATE agent_notes SET state = 'waiting' WHERE revision_id = ? AND state = 'dismissed'",
		revision
	);
}
