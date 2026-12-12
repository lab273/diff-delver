import { ReferencesQuerySchema, type ReferencesView } from '#lib/api/schemas.ts';
import { resolveEscapedPath } from '#lib/core/path-bytes.ts';
import { referencesView, serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery, unknownPath } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/**
 * Where a definition's name is used in the version the page shows (DESIGN
 * 8.7), on the definition's side: the definition named by its file's path on
 * that side, its first line and its name; the uses grouped and ranked by
 * nearness, with the repository search's limits and how far that side's
 * index has got. The page asks again to learn how far it got.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, ReferencesQuerySchema);
	if (!query.ok) return query.error;
	const { version, side, path, line, name } = query.value;
	const repoPath = resolveEscapedPath(path);
	if (repoPath === undefined) return unknownPath();
	const found = await locals.daemon.service.findReferences(
		id.value,
		version,
		side,
		repoPath,
		line,
		name
	);
	if (!found.ok) return serviceFailure(found.error);
	const body: ReferencesView = referencesView(found.value);
	return Response.json(body);
};
