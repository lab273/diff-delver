/**
 * What the report service shares with the collaborators it is made of
 * (`pull-request-checks.ts` and `agent-requests.ts`): its database and clock,
 * how GitHub is reached, its read of a revision's snapshot and diff, and its
 * frames' stamps. Each field is here because one of them reads it.
 */
import type { Clock } from '#lib/core/clock.ts';
import type { Diff } from '#lib/core/diff/diff.ts';
import type { Report, Revision } from '#lib/core/reports/report.ts';
import type { Result } from '#lib/core/result.ts';
import type { Database } from '../db/index.ts';
import type { GitHubAccess } from '../sources/github/index.ts';
import type { Snapshot } from '../store/index.ts';
import type { FrameVersions } from './frame-versions.ts';
import type { ReportError } from './report-error.ts';

export interface ServiceContext {
	readonly db: Database;
	readonly clock: Clock;
	/** How GitHub is reached. */
	readonly github: GitHubAccess;
	/**
	 * A revision's snapshot and diff, with the revision as an earlier diff
	 * delver saved it brought up to date first.
	 */
	readonly contentOf: (
		report: Report,
		revision: Revision
	) => Promise<Result<{ snapshot: Snapshot; diff: Diff; revision: Revision }, ReportError>>;
	/** The stamps of the frames the service gives, which an edit changes. */
	readonly frameVersions: FrameVersions;
}
