import type { PullRequestAuthorshipView } from '#lib/api/schemas.ts';
import { PRIVATE } from '#lib/server/api/comments.ts';
import { serviceFailure } from '#lib/server/api/present.ts';
import { diffId } from '#lib/server/api/request.ts';
import { reviewsRefused } from '#lib/server/api/reviews.ts';
import type { RequestHandler } from './$types';

/**
 * For a pull request's Delve: whether the person signed in to GitHub opened
 * it, so the review panel offers no approval GitHub would refuse (DESIGN 8.6).
 * Asked when the panel is shown and whenever the person comes back to the
 * page, so signing in as someone else meanwhile is seen.
 */
export const GET: RequestHandler = async ({ locals, params, request }) => {
	const refused = reviewsRefused(locals.daemon, request);
	if (refused !== undefined) return refused;
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const authorship = await locals.daemon.service.pullRequestAuthorship(id.value);
	if (!authorship.ok) return serviceFailure(authorship.error);
	const body: PullRequestAuthorshipView = { author: authorship.value };
	return Response.json(body, { headers: PRIVATE });
};
