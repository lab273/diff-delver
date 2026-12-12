import { DeclarationColoursQuerySchema, type DeclarationColoursView } from '#lib/api/schemas.ts';
import { declarationColoursView, serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/**
 * The colours of the headers of Declarations changed (DESIGN 8.3, 8.7) of
 * the version the page shows, as the same code is coloured in each file.
 * The page draws the rows plain first and colours them when this comes.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, DeclarationColoursQuerySchema);
	if (!query.ok) return query.error;
	const read = await locals.daemon.service.readDeclarationColours(id.value, query.value.version);
	if (!read.ok) return serviceFailure(read.error);
	const body: DeclarationColoursView = declarationColoursView(read.value);
	return Response.json(body);
};
