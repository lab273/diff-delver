import { error } from '@sveltejs/kit';
import { describeApiError, type ApiClient } from '#lib/api/client.ts';
import { readSinceStartText } from '#lib/core/since/since-view.ts';
import { parseReportId } from '#lib/core/report-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseReviewNumber } from '#lib/core/review-number.tiny.ts';
import { DEFAULT_SETTINGS, viewShowing, type ViewSettings } from '#lib/core/settings.ts';
import { pageClient } from '#lib/ui/client.ts';
import { keptView } from '#lib/ui/viewer/page-view.ts';
import { pageNow } from '#lib/ui/viewer/said.ts';
import type { PageLoad } from './$types';

/**
 * A Delve's page: its frame and the person's settings. The address may pin
 * a version (`?version=N`), show the Delve as it stood when a review was
 * finished, read-only (`?review=N`), or show only the changes since a review
 * or a version (`?since=review-1`, `?since=version-2`, DESIGN 6.5), which a
 * reload keeps; an address that cannot be compared is answered with the whole
 * diff and why.
 */
export const load: PageLoad = async ({ fetch, params, depends, url }) => {
	depends('app:diff');
	const id = parseReportId(params.id);
	if (!id.ok) error(404, 'There is no Delve at this address.');
	const client = pageClient(fetch);
	const pinned = url.searchParams.get('version');
	const version = pinned === null ? undefined : parseRevisionNumber(Number(pinned));
	if (version?.ok === false) error(400, 'This Delve version is not a valid number.');
	// `?review=N`: the Delve as it stood when review N was finished, read-only.
	const past = url.searchParams.get('review');
	const review = past === null ? undefined : parseReviewNumber(Number(past));
	if (review?.ok === false) error(400, 'This review number is not a valid number.');
	// Opened in the view the person's settings say, so it is loaded once; loaded
	// again while it is open, in the view it shows, which another tab may have changed.
	const reading = client.readSettings();
	const kept = keptView(id.value, url.href);
	const view = kept?.view ?? viewShowing(settingsOr(await reading).tests);
	// `?since=review-1`: the changes since a review or an earlier version (DESIGN 6.5). The
	// address wins when it is a new one; loaded again at the same one, the page's own view does.
	const asked = url.searchParams.get('since');
	const compare =
		kept === undefined ? (asked === null ? undefined : readSinceStartText(asked)) : kept.since;
	// When the frame was asked for, so an answer sent before a refusal says nothing of it.
	let sentAt = pageNow();
	const [first, settings] = await Promise.all([
		client.loadDiff(
			id.value,
			view,
			version?.value,
			review?.value,
			review === undefined ? compare : undefined
		),
		reading
	]);
	let loaded = first;
	// The changes since cannot be shown, as for a version since which nothing changed:
	// the whole diff is, and the page says why.
	let sinceRefused: SinceRefused | undefined =
		asked !== null && compare === undefined && kept === undefined
			? {
					message:
						'The address asks for the changes since something that is not a review or a version of this Delve, so the whole diff is shown.',
					reason: 'NotASince'
				}
			: undefined;
	if (compare !== undefined && !first.ok && first.error.kind === 'refused') {
		sinceRefused = { message: describeApiError(first.error), reason: first.error.reason };
		sentAt = pageNow();
		loaded = await client.loadDiff(id.value, view, version?.value, review?.value);
	}
	return {
		id: id.value,
		loaded,
		sinceRefused,
		sentAt,
		requestedVersion: pinned,
		requestedReview: past,
		settings: settingsOr(settings)
	};
};

/** Why the changes since could not be shown, with the API's reason, so the page offers what helps. */
export interface SinceRefused {
	readonly message: string;
	readonly reason: string;
}

/** Settings that cannot be read are the defaults: the diff can still be read. */
function settingsOr(read: Awaited<ReturnType<ApiClient['readSettings']>>): ViewSettings {
	return read.ok ? read.value : DEFAULT_SETTINGS;
}
