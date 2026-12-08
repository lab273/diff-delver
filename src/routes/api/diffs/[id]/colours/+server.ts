import { ColoursQuerySchema, type ColoursView } from '#lib/api/schemas.ts';
import { resolveEscapedPath } from '#lib/core/path-bytes.ts';
import { coloursView, serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery, unknownPath } from '#lib/server/api/request.ts';
import { PRIVATE } from '#lib/server/api/comments.ts';
import { reviewsRefused } from '#lib/server/api/reviews.ts';
import type { RequestHandler } from './$types';

/**
 * The colours of lines of a file of the version the page shows, by language,
 * worked out from the whole file as diff delver saved it. The page shows the
 * lines plain until they come. With `compare`, in the changes since a review
 * or a version, the old side is the file's earlier code; since a finished
 * review, only for a browser that may read reviews. With `apart` too, the
 * path is a file's in the changes since, as one they show apart, and both
 * sides are its code in them. With `exact`, as the file reader asks, the
 * path is read as it is on each side asked for, whether or not the diff
 * changed it.
 */
export const GET: RequestHandler = async ({ locals, params, request, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, ColoursQuerySchema);
	if (!query.ok) return query.error;
	const { version, path, old, new: now, exact, compare, apart } = query.value;
	const reviewed = compare?.kind === 'review';
	if (reviewed) {
		const refused = reviewsRefused(locals.daemon, request);
		if (refused !== undefined) return refused;
	}
	const repoPath = resolveEscapedPath(path);
	if (repoPath === undefined) return unknownPath();
	const read = await locals.daemon.service.readColours(
		id.value,
		version,
		repoPath,
		{
			old,
			new: now
		},
		exact === '1',
		compare,
		apart === '1'
	);
	if (!read.ok) return serviceFailure(read.error);
	const body: ColoursView = coloursView(read.value);
	return Response.json(body, reviewed ? { headers: PRIVATE } : {});
};
