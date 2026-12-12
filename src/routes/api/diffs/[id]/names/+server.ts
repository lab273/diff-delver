import { NamesQuerySchema, type NamesView } from '#lib/api/schemas.ts';
import { resolveEscapedPath } from '#lib/core/path-bytes.ts';
import { namesView, serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery, unknownPath } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/**
 * The names lines of a file use, each where it is written (DESIGN 8.7), so
 * the page can offer them to go to their definitions: found by diff delver
 * in the code of the version the page shows.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, NamesQuerySchema);
	if (!query.ok) return query.error;
	const { version, side, path, exact, first, last } = query.value;
	const repoPath = resolveEscapedPath(path);
	if (repoPath === undefined) return unknownPath();
	const read = await locals.daemon.service.readNames(
		id.value,
		version,
		side,
		repoPath,
		exact !== undefined,
		first,
		last
	);
	if (!read.ok) return serviceFailure(read.error);
	const body: NamesView = namesView(read.value);
	return Response.json(body);
};
