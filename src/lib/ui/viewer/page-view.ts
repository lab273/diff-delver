/**
 * The view a Delve's page open in this tab shows, so that loading it again, as
 * for a new version, loads it in that view, even when another tab has since
 * changed how tests are shown: how tests are shown, and whether it shows the
 * changes since a review (DESIGN 6.5), and since when. Only a page in the
 * browser keeps one.
 */
import type { ViewName } from '#lib/api/schemas.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';

export interface KeptView {
	readonly view: ViewName;
	/** Where the changes since start; undefined for the whole diff. */
	readonly since: SinceStart | undefined;
}

let open: ({ readonly id: ReportId } & KeptView) | undefined;

/** Keeps the view an open page shows; the function returned lets it go. */
export function keepView(id: ReportId, view: ViewName, since?: SinceStart): () => void {
	const kept = { id, view, since };
	open = kept;
	return () => {
		if (open === kept) open = undefined;
	};
}

/** The view the Delve's page shows, while it is open. */
export function keptView(id: ReportId): KeptView | undefined {
	return open?.id === id ? { view: open.view, since: open.since } : undefined;
}
