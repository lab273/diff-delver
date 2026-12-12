import { DeclarationsQuerySchema, type DeclarationsView } from '#lib/api/schemas.ts';
import { declarationsView, serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/**
 * Declarations changed (DESIGN 8.7) of the version the page shows: the rows
 * each file's part in each group of the view lists, found by diff delver
 * from the code. The page shows its parts first and the rows when they come.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, DeclarationsQuerySchema);
	if (!query.ok) return query.error;
	const read = await locals.daemon.service.readDeclarations(
		id.value,
		query.value.version,
		query.value.view
	);
	if (!read.ok) return serviceFailure(read.error);
	const body: DeclarationsView = declarationsView(
		read.value.parts,
		read.value.unread,
		read.value.pending,
		read.value.read
	);
	return Response.json(body);
};
