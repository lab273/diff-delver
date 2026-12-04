import { SincePartQuerySchema, type SincePartLines } from '#lib/api/schemas.ts';
import { resolveEscapedPath } from '#lib/core/path-bytes.ts';
import { serviceFailure, sincePartLinesView } from '#lib/server/api/present.ts';
import { diffId, readQuery, unknownPath } from '#lib/server/api/request.ts';
import { PRIVATE } from '#lib/server/api/comments.ts';
import { reviewsRefused } from '#lib/server/api/reviews.ts';
import type { RequestHandler } from './$types';

/**
 * One part's lines in the changes since a finished review, or an earlier
 * version (DESIGN 6.5): its file as it was against as it is now, each change
 * at home where the current version reads it. Since a finished review, only
 * for a browser that may read reviews.
 */
export const GET: RequestHandler = async ({ locals, params, request, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, SincePartQuerySchema);
	if (!query.ok) return query.error;
	const { version, view, compare, group, path, assignments, step } = query.value;
	const reviewed = compare.kind === 'review';
	if (reviewed) {
		const refused = reviewsRefused(locals.daemon, request);
		if (refused !== undefined) return refused;
	}
	const repoPath = resolveEscapedPath(path);
	if (repoPath === undefined) return unknownPath();
	const part = await locals.daemon.service.readSincePart(
		id.value,
		version,
		compare,
		view,
		group,
		repoPath,
		assignments,
		step
	);
	if (!part.ok) return serviceFailure(part.error);
	const body: SincePartLines = sincePartLinesView(part.value);
	return Response.json(body, reviewed ? { headers: PRIVATE } : {});
};
