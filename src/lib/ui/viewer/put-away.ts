/**
 * Which version of each Delve the person has put away what its update brought
 * for, so it is said once and not each time the Delve is opened. Kept in this
 * browser as a convenience only: without storage it is said again.
 */
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';

function keyOf(id: ReportId): string {
	return `diff-delver:update-put-away:${id}`;
}

export function updatePutAway(id: ReportId, version: RevisionNumber): boolean {
	try {
		return localStorage.getItem(keyOf(id)) === String(version);
	} catch {
		return false;
	}
}

export function putUpdateAway(id: ReportId, version: RevisionNumber): void {
	try {
		localStorage.setItem(keyOf(id), String(version));
	} catch {
		// Put away on this page only.
	}
}
