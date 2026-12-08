/**
 * A revision's assignment state and reviewed marks as stored, read in a
 * transaction and checked against its diff, for the report service and
 * finishing a review (`finish-review.ts`).
 */
import type { Diff } from '#lib/core/diff/diff.ts';
import type { AssignmentState } from '#lib/core/diff/state.ts';
import type { Revision } from '#lib/core/reports/report.ts';
import { andThen, ok, type Result } from '#lib/core/result.ts';
import type { ReviewedMarks } from '#lib/core/review/reviewed-marks.ts';
import { assignmentStateFromRows, reviewedMarksFromRows } from '#lib/core/storage/stored-units.ts';
import type { Queries } from '../db/index.ts';
import { assignmentRowsFor } from '../db/tables/assignments.ts';
import { reviewedRowsFor } from '../db/tables/reviewed-marks.ts';
import type { ReportError } from './report-error.ts';

/** The assignment state and reviewed marks of a revision, checked against its diff. */
export function stateOf(
	q: Queries,
	revision: Revision,
	diff: Diff
): Result<{ state: AssignmentState; marks: ReviewedMarks }, ReportError> {
	return andThen(assignmentRowsFor(q, revision.id), (rows) =>
		andThen(assignmentStateFromRows(diff, rows), (state) =>
			andThen(reviewedRowsFor(q, revision.id), (marked) =>
				andThen(reviewedMarksFromRows(diff, marked), (marks) => ok({ state, marks }))
			)
		)
	);
}
