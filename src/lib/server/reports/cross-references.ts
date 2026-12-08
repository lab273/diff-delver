/**
 * Each section's cross-references as rows, read and checked, for the report
 * service and updating (`open-update.ts`).
 */
import type { Diff } from '#lib/core/diff/diff.ts';
import type { UnitSet } from '#lib/core/diff/unit-set.ts';
import type { SectionReferences } from '#lib/core/reports/section-requests.ts';
import { andThen, ok, type Result } from '#lib/core/result.ts';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import type { SectionId } from '#lib/core/section-id.tiny.ts';
import { unitRowsOf, unitSetFromRows, type UnitRow } from '#lib/core/storage/stored-units.ts';
import type { Queries } from '../db/index.ts';
import { referenceRowsFor } from '../db/tables/section-references.ts';
import type { ReportError } from './report-error.ts';

/** Each section's cross-references, as rows to store. */
export function referenceRowsOf(
	references: SectionReferences
): ReadonlyMap<SectionId, readonly UnitRow[]> {
	return new Map([...references].map(([section, set]) => [section, unitRowsOf(set)]));
}

/** The cross-references the rows describe, checked against the diff. */
export function referencesFromRows(
	diff: Diff,
	rows: ReadonlyMap<SectionId, readonly UnitRow[]>
): Result<SectionReferences, ReportError> {
	const references = new Map<SectionId, UnitSet>();
	for (const [section, list] of rows) {
		const set = unitSetFromRows(diff, list, 'cross-references');
		if (!set.ok) return set;
		references.set(section, set.value);
	}
	return ok(references);
}

/** A revision's cross-references, read and checked against its diff. */
export function referencesOf(
	q: Queries,
	revision: RevisionId,
	diff: Diff
): Result<SectionReferences, ReportError> {
	return andThen(referenceRowsFor(q, revision), (rows) => referencesFromRows(diff, rows));
}
