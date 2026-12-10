import { SinceQuerySchema, type ChangesSinceView } from '#lib/api/schemas.ts';
import { changesSinceView, serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery } from '#lib/server/api/request.ts';
import { PRIVATE } from '#lib/server/api/comments.ts';
import type { RequestHandler } from './$types';

/**
 * The changes since a finished review, or an earlier version, of the version
 * the page shows, which must be the current one (DESIGN 6.5): the files the
 * author changed, how each is compared, and how the source moved. Reads the
 * store, and the repository's commits only to tell new commits from a rebase;
 * writes nothing to the repository.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, SinceQuerySchema);
	if (!query.ok) return query.error;
	const { version, start } = query.value;
	// A finished review is the reviewer's own, as the Delve as of one is.
	const reviewed = start.kind === 'review';
	const since = await locals.daemon.service.changesSince(id.value, version, start);
	if (!since.ok) return serviceFailure(since.error);
	const body: ChangesSinceView = changesSinceView(since.value);
	return Response.json(body, reviewed ? { headers: PRIVATE } : {});
};
