/**
 * The view a Delve's page open in this tab shows, so that loading it again, as
 * for a new version, loads it in that view, even when another tab has since
 * changed how tests are shown. Only a page in the browser keeps one.
 */
import type { ViewName } from '#lib/api/schemas.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';

let open: { readonly id: ReportId; readonly view: ViewName } | undefined;

/** Keeps the view an open page shows; the function returned lets it go. */
export function keepView(id: ReportId, view: ViewName): () => void {
	const kept = { id, view };
	open = kept;
	return () => {
		if (open === kept) open = undefined;
	};
}

/** The view the Delve's page shows, while it is open. */
export function keptView(id: ReportId): ViewName | undefined {
	return open?.id === id ? open.view : undefined;
}
