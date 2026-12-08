/**
 * Sections' reading orders as stored (DESIGN 4.3.1), for the report service
 * and its collaborators: read and checked against a revision's diff, or one
 * file's, turned back into the steps to store, and compared.
 */
import type { Diff } from '#lib/core/diff/diff.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import { readingStepsFor, type StoredStep } from '../db/tables/reading-steps.ts';
import { RangeSet } from '#lib/core/range-set.ts';
import type { ReadingOrders, ReadingStep } from '#lib/core/reports/reading-order.ts';
import { andThen, ok, type Result } from '#lib/core/result.ts';
import { unitRowsOf, unitSetFromRows } from '#lib/core/storage/stored-units.ts';
import type { SectionId } from '#lib/core/section-id.tiny.ts';
import type { Queries } from '../db/index.ts';
import type { ReportError } from './report-error.ts';

/**
 * The reading orders the stored steps describe, checked against the diff.
 * Stored steps are kept as the version reads them (`effectiveOrders`) by every
 * write of the sorting, so their places are the steps' numbers.
 */
export function ordersFromSteps(
	diff: Diff,
	stored: ReadonlyMap<SectionId, readonly StoredStep[]>
): Result<ReadingOrders, ReportError> {
	const orders = new Map<SectionId, readonly ReadingStep[]>();
	for (const [section, steps] of stored) {
		const read: ReadingStep[] = [];
		for (const step of steps) {
			const set = unitSetFromRows(diff, step.rows, 'reading order');
			if (!set.ok) return set;
			const units = set.value.files.get(step.path);
			if (units === undefined) continue;
			read.push({ path: step.path, units, note: step.note });
		}
		if (read.length > 0) orders.set(section, read);
	}
	return ok(orders);
}

/** Reading orders as the steps to store. */
export function stepsToStore(orders: ReadingOrders): ReadonlyMap<SectionId, readonly StoredStep[]> {
	return new Map(
		[...orders].map(([section, steps]) => [
			section,
			steps.map((step) => ({
				path: step.path,
				note: step.note,
				rows: unitRowsOf({ files: new Map([[step.path, step.units]]) })
			}))
		])
	);
}

/**
 * The reading orders as one file's part reads them: that file's steps checked
 * against `one`, a diff of that file alone, and every other step kept in its
 * place with no units, so the steps keep their numbers.
 */
export function ordersForFile(
	one: Diff,
	path: RepoPath,
	stored: ReadonlyMap<SectionId, readonly StoredStep[]>
): Result<ReadingOrders, ReportError> {
	const none = { old: RangeSet.empty, new: RangeSet.empty, file: false };
	const orders = new Map<SectionId, readonly ReadingStep[]>();
	for (const [section, steps] of stored) {
		const read: ReadingStep[] = [];
		for (const step of steps) {
			if (step.path !== path) {
				read.push({ path: step.path, units: none, note: step.note });
				continue;
			}
			const set = unitSetFromRows(one, step.rows, 'reading order');
			if (!set.ok) return set;
			read.push({ path, units: set.value.files.get(path) ?? none, note: step.note });
		}
		orders.set(section, read);
	}
	return ok(orders);
}

/** A revision's reading orders, read and checked against its diff. */
export function readingOrdersOf(
	q: Queries,
	revision: RevisionId,
	diff: Diff
): Result<ReadingOrders, ReportError> {
	return andThen(readingStepsFor(q, revision), (stored) => ordersFromSteps(diff, stored));
}

/** Whether two sets of reading orders are the same steps with the same notes. */
export function sameOrders(a: ReadingOrders, b: ReadingOrders): boolean {
	if (a.size !== b.size) return false;
	for (const [section, steps] of a) {
		const other = b.get(section);
		if (other === undefined || other.length !== steps.length) return false;
		for (const [at, step] of steps.entries()) {
			const that = other[at];
			if (
				that === undefined ||
				that.path !== step.path ||
				that.note !== step.note ||
				that.units.file !== step.units.file ||
				!that.units.old.equals(step.units.old) ||
				!that.units.new.equals(step.units.new)
			)
				return false;
		}
	}
	return true;
}
