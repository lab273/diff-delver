/**
 * What the report service shares with the collaborators it is made of
 * (`pull-request-checks.ts`, `agent-requests.ts`, `searches.ts`,
 * `colours.ts`, `housekeeping.ts`, `changes-since.ts`, `finish-review.ts`,
 * `threads.ts` and `open-update.ts`): its database, data folder, clock, ids
 * and log, how GitHub and the reviewed repositories are reached, the most of
 * a diff it reads, its reads of a revision's snapshot and of a snapshot's
 * diff, whose cache it keeps, and of a report's repository, and its frames'
 * and sorting's stamps. Each field is here because one of them reads it.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import type { Clock } from '#lib/core/clock.ts';
import type { Diff } from '#lib/core/diff/diff.ts';
import type { IdSource } from '#lib/core/ids.ts';
import type { Report, Revision } from '#lib/core/reports/report.ts';
import type { Result } from '#lib/core/result.ts';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import type { Database } from '../db/index.ts';
import type { GitHubAccess } from '../sources/github/index.ts';
import type { LocalRepository, RepositoryOptions } from '../sources/git/index.ts';
import type { Snapshot } from '../store/index.ts';
import type { FrameVersions } from './frame-versions.ts';
import type { ReportError } from './report-error.ts';

export interface ServiceContext {
	readonly db: Database;
	readonly clock: Clock;
	/** Where ids come from, as a review's mark on GitHub. */
	readonly ids: IdSource;
	/** The data folder, which holds the stores. */
	readonly dataDirectory: AbsolutePath;
	/** How GitHub is reached. */
	readonly github: GitHubAccess;
	/** How the reviewed repositories are read, such as the git config tests give. */
	readonly repository: RepositoryOptions;
	/** The daemon's log, for details only a bug report needs. */
	readonly log: (line: string) => void;
	/** The daemon's log, each line once, so a failure is not logged on every read. */
	readonly logOnce: (line: string) => void;
	/** The most of git's diff output read before it is too large. */
	readonly mostDiffBytes: ByteSize;
	/** A revision's snapshot, or `SnapshotGone` when the store no longer has it. */
	readonly snapshotOf: (
		report: Report,
		revision: Revision
	) => Promise<Result<Snapshot, ReportError>>;
	/** A snapshot's diff, read once and kept for the snapshots read last. */
	readonly diffOf: (snapshot: Snapshot) => Promise<Result<Diff, ReportError>>;
	/**
	 * A revision's snapshot and diff, with the revision as an earlier diff
	 * delver saved it brought up to date first.
	 */
	readonly contentOf: (
		report: Report,
		revision: Revision
	) => Promise<Result<{ snapshot: Snapshot; diff: Diff; revision: Revision }, ReportError>>;
	/**
	 * The repository a report's source is read from, or why it cannot be:
	 * gone, or another repository at its path now.
	 */
	readonly repositoryOf: (report: Report) => Promise<Result<LocalRepository, ReportError>>;
	/** The stamps of the frames the service gives, which an edit changes. */
	readonly frameVersions: FrameVersions;
	/** The stamp of a revision's sorting, which every write of it changes. */
	readonly sortingOf: (revision: RevisionId, elsewhere: number | undefined) => string;
	/** The stamp of which lines a revision's sections hold. */
	readonly assignmentsOf: (revision: RevisionId, elsewhere: number | undefined) => string;
}
