import { DefinitionQuerySchema, type DefinitionView } from '#lib/api/schemas.ts';
import { resolveEscapedPath } from '#lib/core/path-bytes.ts';
import { definitionView, serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery, unknownPath } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/**
 * Where a name written on a line of the version the page shows is defined
 * (DESIGN 8.7), looked up on the side the line is on and ranked by
 * nearness, with how far that side's index of definitions has got. The
 * index is begun the first time it is needed; the page asks again to learn
 * how far it got.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, DefinitionQuerySchema);
	if (!query.ok) return query.error;
	const { version, side, path, exact, line, column, name } = query.value;
	const repoPath = resolveEscapedPath(path);
	if (repoPath === undefined) return unknownPath();
	const found = await locals.daemon.service.findDefinition(
		id.value,
		version,
		side,
		repoPath,
		exact !== undefined,
		line,
		name,
		column
	);
	if (!found.ok) return serviceFailure(found.error);
	const body: DefinitionView = definitionView(found.value);
	return Response.json(body);
};
