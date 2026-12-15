/**
 * What can go wrong with diff delver's database, each with a message for the
 * reviewer that says what happened and what to do next.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { SchemaVersion } from '#lib/core/schema-version.tiny.ts';

/** The tables, as named in error messages. */
export type TableName =
	| 'schema_migrations'
	| 'reports'
	| 'revisions'
	| 'sections'
	| 'assignments'
	| 'reviewed_marks'
	| 'revision_updates'
	| 'new_units'
	| 'unmarked_units'
	| 'revisions_to_check'
	| 'unreferenced_snapshots'
	| 'settings'
	| 'overviews'
	| 'section_references'
	| 'reading_steps'
	| 'reading_step_units'
	| 'commit_runs'
	| 'pull_requests'
	| 'unfinished_comments'
	| 'draft_actions'
	| 'draft_comments'
	| 'draft_summaries'
	| 'reviews'
	| 'review_comments'
	| 'review_marks'
	| 'review_deliveries'
	| 'github_review_posts'
	| 'github_review_post_comments'
	| 'github_review_post_marks'
	| 'agent_notes'
	| 'summaries_read'
	| 'declarations_read'
	| 'agent_requests'
	| 'threads'
	| 'thread_places'
	| 'draft_resolutions'
	| 'review_resolutions'
	| 'github_review_post_resolutions'
	| 'delve_sizes'
	| 'store_sizes'
	| 'database_size';

/**
 * The file could not be opened or made (a missing folder, no permission, a full
 * disk), or it can be read but not written.
 */
export interface DatabaseUnusable {
	readonly kind: 'DatabaseUnusable';
	readonly file: AbsolutePath;
	readonly problem: 'cannot-open' | 'read-only' | 'disk-full';
	readonly reason: string;
}

/** The file exists but is not an SQLite database, or is one that belongs to another program. */
export interface NotADatabase {
	readonly kind: 'NotADatabase';
	readonly file: AbsolutePath;
}

/** SQLite found the file damaged. */
export interface DatabaseCorrupt {
	readonly kind: 'DatabaseCorrupt';
	readonly file: AbsolutePath;
	readonly reason: string;
}

/** A newer version of diff delver has changed the database in ways this one does not know. */
export interface DatabaseTooNew {
	readonly kind: 'DatabaseTooNew';
	readonly file: AbsolutePath;
	/** The newest change the database has. */
	readonly version: SchemaVersion;
	/** The newest change this version of diff delver knows. */
	readonly known: SchemaVersion;
}

/** A change to the database's schema failed, so it was not made. */
export interface MigrationFailed {
	readonly kind: 'MigrationFailed';
	readonly file: AbsolutePath;
	/** The change that failed. */
	readonly version: SchemaVersion;
	readonly reason: string;
}

/** Another program held the database for longer than the busy timeout. */
export interface DatabaseBusy {
	readonly kind: 'DatabaseBusy';
	readonly file: AbsolutePath;
}

/** A stored row does not hold what its table should. */
export interface StoredRowInvalid {
	readonly kind: 'StoredRowInvalid';
	readonly table: TableName;
	readonly detail: string;
}

/** SQLite failed in some other way. */
export interface DatabaseFailed {
	readonly kind: 'DatabaseFailed';
	readonly file: AbsolutePath;
	readonly reason: string;
}

export type DatabaseError =
	| DatabaseUnusable
	| NotADatabase
	| DatabaseCorrupt
	| DatabaseTooNew
	| MigrationFailed
	| DatabaseBusy
	| StoredRowInvalid
	| DatabaseFailed;

/** What happened and what to do next, for the reviewer. */
export function describeDatabaseError(error: DatabaseError): ReviewerMessage {
	switch (error.kind) {
		case 'DatabaseUnusable':
			return unusable(error);
		case 'NotADatabase':
			return reviewerMessage(
				`${error.file} is not diff delver's database: it is some other file, or a database of another program. Move it out of the way (diff delver will make a new, empty database), or start diff delver with another data folder.`
			);
		case 'DatabaseCorrupt':
			return reviewerMessage(
				`diff delver's database ${error.file} is damaged (${error.reason}). Restore it from a backup if you have one, or move it out of the way to start again with no Delves; the saved changes in the data folder are not affected.`
			);
		case 'DatabaseTooNew':
			return reviewerMessage(
				`diff delver's database ${error.file} was last used by a newer version of diff delver (database version ${String(error.version)}; this version knows up to ${String(error.known)}). Update diff delver to the newest version, or start this one with another data folder.`
			);
		case 'MigrationFailed':
			return reviewerMessage(
				`diff delver could not bring its database ${error.file} up to date (change ${String(error.version)} failed: ${error.reason}). The database is as it was, so your Delves are safe. Please report this as a bug; until it is fixed, use the version of diff delver you used before.`
			);
		case 'DatabaseBusy':
			return reviewerMessage(
				`diff delver's database ${error.file} is being used by another program and did not become free in time. Wait a moment and try again; if it keeps happening, close other copies of diff delver.`
			);
		case 'StoredRowInvalid':
			return reviewerMessage(
				`A saved entry in diff delver's database (${tableInWords(error.table)}) could not be read: the database has been damaged or changed by hand. ${storedRowAdvice(error.table)} If it happens again, please report it as a bug.`
			);
		case 'DatabaseFailed':
			return reviewerMessage(
				`diff delver's database ${error.file} failed: ${error.reason}. Nothing was half saved. Try again; if it keeps failing, please report it as a bug.`
			);
	}
}

function unusable(error: DatabaseUnusable): ReviewerMessage {
	switch (error.problem) {
		case 'read-only':
			return reviewerMessage(
				`diff delver can read its database ${error.file} but cannot write to it: the file or its folder is read-only. Make both writable for yourself (for example with "chmod u+w" on each), or start diff delver with another data folder.`
			);
		case 'disk-full':
			return reviewerMessage(
				`diff delver could not save to its database ${error.file}: the disk that holds it is full. Free some space on it, then try again; nothing was half saved.`
			);
		case 'cannot-open':
			return reviewerMessage(
				`diff delver could not open its database ${error.file} (${error.reason}). Check that its folder exists, that you can write to it and that the disk is not full, then try again.`
			);
	}
}

/** What a table holds, in the reviewer's words. */
function tableInWords(table: TableName): string {
	switch (table) {
		case 'reports':
			return 'a Delve’s details';
		case 'revisions':
			return 'a saved version of a Delve';
		case 'sections':
			return 'a Delve’s sections';
		case 'assignments':
			return 'which section each change is in';
		case 'reviewed_marks':
			return 'what you marked as reviewed';
		case 'revision_updates':
			return 'what an update of a Delve changed';
		case 'new_units':
			return 'which changes are new since a Delve’s previous version';
		case 'unmarked_units':
			return 'which changes an update unmarked because lines close to them changed';
		case 'revisions_to_check':
			return 'the list of Delves saved by an earlier diff delver still to bring up to date';
		case 'schema_migrations':
			return 'the record of the database’s own version';
		case 'unreferenced_snapshots':
			return 'the list of saved changes to remove';
		case 'settings':
			return 'how you like diffs shown';
		case 'overviews':
			return 'the agent’s overview of a Delve';
		case 'section_references':
			return 'which lines a Delve’s sections point to in other sections';
		case 'reading_steps':
		case 'reading_step_units':
			return 'the order the agent gave the files of a Delve’s sections';
		case 'unfinished_comments':
		case 'draft_actions':
		case 'draft_comments':
			return 'a Delve’s draft comments';
		case 'draft_summaries':
			return 'a Delve’s draft overall review';
		case 'reviews':
			return 'a Delve’s finished reviews';
		case 'review_comments':
			return 'the comments of a finished review';
		case 'review_marks':
			return 'what was marked reviewed when a review was finished';
		case 'commit_runs':
			return 'which commits a diff of several commits is named after';
		case 'pull_requests':
			return 'the title and description of a Delve’s pull request';
		case 'review_deliveries':
			return 'where a finished review was posted';
		case 'github_review_posts':
		case 'github_review_post_comments':
		case 'github_review_post_marks':
			return 'a review being posted to GitHub';
		case 'agent_notes':
			return 'the agent’s notes on a Delve';
		case 'summaries_read':
			return 'which of the agent’s summaries you have read';
		case 'declarations_read':
			return 'which lists of Declarations changed you have read';
		case 'agent_requests':
			return 'your questions to the agent and its answers';
		case 'threads':
		case 'thread_places':
		case 'review_resolutions':
			return 'the comments of earlier reviews, and where they are in later versions';
		case 'draft_resolutions':
			return 'which comments of earlier reviews the draft resolves';
		case 'github_review_post_resolutions':
			return 'a review being posted to GitHub';
		case 'delve_sizes':
			return 'what a Delve takes on disk';
		case 'store_sizes':
			return 'what a repository’s saved changes take on disk';
		case 'database_size':
			return 'what the database takes on disk';
	}
}

/** What to do about a damaged row: delete its report where it has one, or deal with the file. */
function storedRowAdvice(table: TableName): string {
	switch (table) {
		case 'reports':
		case 'revisions':
		case 'sections':
		case 'assignments':
		case 'reviewed_marks':
		case 'revision_updates':
		case 'new_units':
		case 'unmarked_units':
		case 'revisions_to_check':
		case 'overviews':
		case 'agent_notes':
		case 'summaries_read':
		case 'declarations_read':
		case 'agent_requests':
		case 'section_references':
		case 'reading_steps':
		case 'reading_step_units':
		case 'commit_runs':
		case 'pull_requests':
			return 'Delete that Delve from the list of Delves, where it shows as damaged, or restore the database from a backup.';
		case 'unfinished_comments':
		case 'draft_actions':
		case 'draft_comments':
		case 'draft_resolutions':
			return 'Restore the database from a backup to recover the draft comments.';
		case 'draft_summaries':
			return 'Restore the database from a backup to recover the draft overall review.';
		case 'reviews':
		case 'review_comments':
		case 'review_marks':
		case 'review_deliveries':
		case 'threads':
		case 'thread_places':
		case 'review_resolutions':
			return 'Restore the database from a backup to recover the finished reviews.';
		case 'github_review_posts':
		case 'github_review_post_comments':
		case 'github_review_post_marks':
		case 'github_review_post_resolutions':
			return 'Look on the pull request on GitHub for the review, then restore the database from a backup or delete that Delve from the list of Delves.';
		case 'settings':
			return 'Change any setting on a Delve’s page, which stores it again.';
		case 'delve_sizes':
		case 'store_sizes':
		case 'database_size':
			return 'Nothing needs doing: diff delver measures it again.';
		case 'schema_migrations':
		case 'unreferenced_snapshots':
			return 'Restore the database from a backup, or move it out of the way to start again with no Delves; the saved changes in the data folder are not affected.';
	}
}
