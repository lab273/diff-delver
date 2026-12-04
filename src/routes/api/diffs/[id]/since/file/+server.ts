import { SinceFileQuerySchema, type SinceFileLines } from '#lib/api/schemas.ts';
import { resolveEscapedPath } from '#lib/core/path-bytes.ts';
import { serviceFailure, sinceFileLinesView } from '#lib/server/api/present.ts';
import { diffId, readQuery, unknownPath } from '#lib/server/api/request.ts';
import { PRIVATE } from '#lib/server/api/comments.ts';
import { reviewsRefused } from '#lib/server/api/reviews.ts';
import type { RequestHandler } from './$types';

/**
 * One file of the changes since a finished review, or an earlier version, as
 * it draws (DESIGN 6.5): its lines as they were against as they are now, each
 * changed line with the change of the current version it is, if any.
 */
export const GET: RequestHandler = async ({ locals, params, request, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, SinceFileQuerySchema);
	if (!query.ok) return query.error;
	const { version, start, path } = query.value;
	// A finished review is the reviewer's own, as the Delve as of one is.
	const reviewed = start.kind === 'review';
	if (reviewed) {
		const refused = reviewsRefused(locals.daemon, request);
		if (refused !== undefined) return refused;
	}
	const repoPath = resolveEscapedPath(path);
	if (repoPath === undefined) return unknownPath();
	const file = await locals.daemon.service.readSinceFile(id.value, version, start, repoPath);
	if (!file.ok) return serviceFailure(file.error);
	const body: SinceFileLines = sinceFileLinesView(file.value);
	return Response.json(body, reviewed ? { headers: PRIVATE } : {});
};
