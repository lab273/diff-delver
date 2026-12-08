/**
 * A report with the revision a caller works on, read in a transaction, for
 * the report service and its collaborators: its current one, one it names,
 * or the current one only while the report is open and it is the one the
 * caller saw (`VersionOutOfDate` otherwise).
 */
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { Report, Revision } from '#lib/core/reports/report.ts';
import { andThen, err, ok, type Result } from '#lib/core/result.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { Queries } from '../db/index.ts';
import { reportById } from '../db/tables/reports.ts';
import { currentRevision, revisionAt } from '../db/tables/revisions.ts';
import type { ReportError } from './report-error.ts';

export interface Current {
	readonly report: Report;
	readonly revision: Revision;
}

/** The report and its current revision, or why there are none. */
export function current(q: Queries, id: ReportId): Result<Current, ReportError> {
	return andThen(reportById(q, id), (report): Result<Current, ReportError> => {
		if (report === undefined) return err({ kind: 'ReportNotFound', report: id });
		return andThen(currentRevision(q, id), (revision) =>
			revision === undefined
				? err({ kind: 'ReportHasNoRevision', report: id })
				: ok({ report, revision })
		);
	});
}

/** Like `current`, with the revision numbered `version` when one is given. */
export function asOf(
	q: Queries,
	id: ReportId,
	version: RevisionNumber | undefined
): Result<Current, ReportError> {
	return andThen(current(q, id), (found): Result<Current, ReportError> => {
		const latest = found.revision.number;
		if (version === undefined || version === latest) return ok(found);
		return andThen(revisionAt(q, id, version), (revision) => {
			return revision === undefined
				? err({ kind: 'VersionNotFound', report: id, seen: version, current: latest })
				: ok({ report: found.report, revision });
		});
	});
}

/** Like `current`, for a change: the report must be open. */
export function currentOpen(q: Queries, id: ReportId): Result<Current, ReportError> {
	return andThen(current(q, id), (found) =>
		found.report.state.kind === 'open' ? ok(found) : err({ kind: 'ReportClosed', report: id })
	);
}

/**
 * Like `currentOpen`, for a change the caller made on what it saw: the current
 * revision must be the one the caller saw, or the change is refused, never made
 * on a newer one.
 */
export function currentAsSeen(
	q: Queries,
	id: ReportId,
	seen: RevisionNumber
): Result<Current, ReportError> {
	return andThen(currentOpen(q, id), (found): Result<Current, ReportError> => {
		const current = found.revision.number;
		if (current === seen) return ok(found);
		return err({
			kind: seen > current ? 'VersionNotFound' : 'VersionOutOfDate',
			report: id,
			seen,
			current
		});
	});
}
