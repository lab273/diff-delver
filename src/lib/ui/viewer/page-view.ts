/**
 * The view a Delve's page open in this tab shows, so that loading it again, as
 * for a new version, loads it in that view, even when another tab has since
 * changed how tests are shown: how tests are shown, and whether it shows the
 * changes since a review (DESIGN 6.5), and since when. Only a page in the
 * browser keeps one.
 *
 * Putting tests apart or back (`T`, the View menu) and showing the changes
 * since (`C`) load the same version's frame in the other view and regroup in
 * place, keeping what is open, where the reader is and the keyboard
 * (`regroup-focus.ts`). `tests-apart.test.ts` checks it, and in the browser
 * `tests/support/tests-apart.spec.ts`.
 */
import type { ViewName } from '#lib/api/schemas.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';

export interface KeptView {
	readonly view: ViewName;
	/** Where the changes since start; undefined for the whole diff. */
	readonly since: SinceStart | undefined;
}

let open: ({ readonly id: ReportId; readonly address: string } & KeptView) | undefined;

/**
 * Keeps the view an open page shows, at the address the router has for it;
 * the function returned lets it go.
 */
export function keepView(
	id: ReportId,
	view: ViewName,
	since: SinceStart | undefined,
	address: string
): () => void {
	const kept = { id, view, since, address };
	open = kept;
	return () => {
		if (open === kept) open = undefined;
	};
}

/**
 * The view the Delve's page shows, while it is open, when it is loaded again
 * at the address the router has for it, as for a new version. A navigation
 * to another address of the Delve, such as a link with `?since=`, is the
 * address's to say, and gets none.
 */
export function keptView(id: ReportId, address: string): KeptView | undefined {
	return open?.id === id && open.address === address
		? { view: open.view, since: open.since }
		: undefined;
}
