import { PageQuerySchema, type DeletedResponse, type DiffPage } from '#lib/api/schemas.ts';
import { framePrefix, pageView, serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery } from '#lib/server/api/request.ts';
import {
	canReview,
	reviewSessionRequired,
	reviewSessionRequiredToSee
} from '#lib/server/api/review-session.ts';
import { PRIVATE } from '#lib/server/api/comments.ts';
import type { RequestHandler } from './$types';

/**
 * One diff, as its page shows it: everything but the code, which comes a part
 * at a time. Its newest version, or the one asked for.
 */
export const GET: RequestHandler = async ({ locals, params, request, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, PageQuerySchema);
	if (!query.ok) return query.error;
	const { service, clock } = locals.daemon;
	const { version, view, since, review, compare } = query.value;
	const reviews = canReview(locals.daemon, request);
	// The Delve as of a finished review is the reviewer's own, as the review is, and so are the changes since one.
	if (review !== undefined && !reviews) {
		return reviewSessionRequired('see a Delve as of a finished review', 'comments');
	}
	if (compare?.kind === 'review' && !reviews) {
		return reviewSessionRequiredToSee(
			'see the changes since a finished review',
			'look at the changes since the version before'
		);
	}
	const prefix = `${review === undefined ? '' : `as-of-${String(review)}:`}${framePrefix(view, reviews, compare)}`;
	if (version !== undefined && since?.startsWith(prefix)) {
		const unchanged = service.frameUnchanged(id.value, version, since.slice(prefix.length));
		if (!unchanged.ok) return serviceFailure(unchanged.error);
		if (unchanged.value) return Response.json(null);
	}
	// The page asks for its code's colours next.
	service.prepareColouring();
	const loaded = await service.load(id.value, version, review);
	if (!loaded.ok) return serviceFailure(loaded.error);
	// The changes since a review: of the version loaded, which must be the current one.
	let compared: Parameters<typeof pageView>[4];
	if (compare !== undefined) {
		const content = await service.sinceView(id.value, loaded.value.summary.revision, compare);
		if (!content.ok) return serviceFailure(content.error);
		compared = { start: compare, content: content.value };
	}
	const page: DiffPage = pageView(loaded.value, clock.now(), view, reviews, compared);
	const body: DiffPage =
		review === undefined ? page : { ...page, frame: `as-of-${String(review)}:${page.frame}` };
	return Response.json(body, compare?.kind === 'review' ? { headers: PRIVATE } : {});
};

/** Deletes a diff, with what diff delver saved of it. */
export const DELETE: RequestHandler = async ({ locals, params, request }) => {
	if (!canReview(locals.daemon, request))
		return reviewSessionRequired('delete a Delve', 'deleting');
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const deleted = await locals.daemon.service.deleteReport(id.value);
	if (!deleted.ok) return serviceFailure(deleted.error);
	const body: DeletedResponse = { problem: deleted.value.storeProblem ?? null };
	return Response.json(body);
};
