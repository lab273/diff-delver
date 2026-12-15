/**
 * Each Delve's comments, its overall review and its questions for the agent being written, kept by the tab and not by a page: a Delve's page is
 * made again whenever the reviewer leaves it by one of diff delver's own links
 * and comes back, and what they were writing must still be there (DESIGN 1.1,
 * commitment 7). So the comments of every Delve this tab has shown live here
 * for as long as the tab's document does, and the page asks for them by Delve.
 *
 * Unfinished comments autosave privately on the daemon. Before a reload
 * the browser warns about words and pending writes still held only here.
 */
import type { ApiClient } from '#lib/api/client.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { Comments } from './comments.svelte.ts';

const kept = new Map<ReportId, Comments>();
let asksBeforeLeaving = false;

function unsaved(comments: Comments | undefined): boolean {
	if (comments === undefined) return false;
	return (
		comments.overallUnsaved ||
		comments.writing.some((writing) =>
			writing.backedUp === undefined ? writing.worthKeeping : writing.backedUp !== writing.body
		) ||
		comments.asks.some((ask) => ask.worthKeeping) ||
		comments.replyUnsaved
	);
}

/** Whether something typed on a Delve's comments or overall review in this tab is not saved yet. */
export function hasUnsavedWords(id: ReportId): boolean {
	return unsaved(kept.get(id));
}

/** Whether something typed on any Delve in this tab is not saved yet, which loading the page again would lose. */
export function hasAnyUnsavedWords(): boolean {
	for (const comments of kept.values()) if (unsaved(comments)) return true;
	return false;
}

/**
 * The comments of a Delve as this tab holds them, made the first time they are
 * asked for. Where a page is drawn for one request and thrown away, as on the
 * server, nothing is kept.
 */
export function keptComments(id: ReportId, client: () => ApiClient): Comments {
	if (typeof window === 'undefined') return new Comments(id, client());
	const held = kept.get(id);
	if (held !== undefined) return held;
	const made = new Comments(id, client());
	kept.set(id, made);
	if (!asksBeforeLeaving) {
		asksBeforeLeaving = true;
		// On whichever page of diff delver the tab is, while words still need saving.
		window.addEventListener('beforeunload', (event) => {
			if (hasAnyUnsavedWords()) event.preventDefault();
		});
	}
	return made;
}
