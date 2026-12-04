import { DiffSearchQuerySchema, type DiffSearchView } from '#lib/api/schemas.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { serviceFailure } from '#lib/server/api/present.ts';
import { PRIVATE } from '#lib/server/api/comments.ts';
import { diffId, readQuery } from '#lib/server/api/request.ts';
import { reviewsRefused } from '#lib/server/api/reviews.ts';
import type { RequestHandler } from './$types';

/**
 * Searches the version the page shows for plain text, part by part: how many
 * matches each part has in its path and its lines, from diff delver's copy of
 * the diff. The repository itself is not read. With `compare`, the changes
 * since a review or a version as their view shows them; since a finished
 * review, only for a browser that may read reviews.
 */
export const GET: RequestHandler = async ({ locals, params, request, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, DiffSearchQuerySchema);
	if (!query.ok) return query.error;
	const { version, view, text, matchCase, changedOnly, assignments, compare } = query.value;
	const reviewed = compare?.kind === 'review';
	if (reviewed) {
		const refused = reviewsRefused(locals.daemon, request);
		if (refused !== undefined) return refused;
	}
	const found = await locals.daemon.service.searchDiff(
		id.value,
		version,
		view,
		text,
		{
			matchCase,
			changedOnly
		},
		assignments,
		compare
	);
	if (!found.ok) return serviceFailure(found.error);
	const body: DiffSearchView = {
		parts: found.value.map((p) => ({
			group: p.group,
			path: escapedRepoPath(p.path),
			step: p.step ?? null,
			matches: p.matches
		}))
	};
	return Response.json(body, reviewed ? { headers: PRIVATE } : {});
};
