import { error } from '@sveltejs/kit';
import type { ApiClient } from '#lib/api/client.ts';
import { parseReportId } from '#lib/core/report-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseReviewNumber } from '#lib/core/review-number.tiny.ts';
import { DEFAULT_SETTINGS, viewShowing, type ViewSettings } from '#lib/core/settings.ts';
import { pageClient } from '#lib/ui/client.ts';
import { keptView } from '#lib/ui/viewer/page-view.ts';
import { pageNow } from '#lib/ui/viewer/said.ts';
import type { PageLoad } from './$types';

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
	const kept = keptView(id.value);
	const view = kept ?? viewShowing(settingsOr(await reading).tests);
	// When the frame was asked for, so an answer sent before a refusal says nothing of it.
	const sentAt = pageNow();
	const [loaded, settings] = await Promise.all([
		client.loadDiff(id.value, view, version?.value, review?.value),
		reading
	]);
	return {
		id: id.value,
		loaded,
		sentAt,
		requestedVersion: pinned,
		requestedReview: past,
		settings: settingsOr(settings)
	};
};

/** Settings that cannot be read are the defaults: the diff can still be read. */
function settingsOr(read: Awaited<ReturnType<ApiClient['readSettings']>>): ViewSettings {
	return read.ok ? read.value : DEFAULT_SETTINGS;
}
