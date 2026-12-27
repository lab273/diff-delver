import { StructureQuery } from '#lib/api/schemas/structure.ts';
import { serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/** Reading the beta view never starts an external process or runs a build. */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, StructureQuery);
	if (!query.ok) return query.error;
	const read = await locals.daemon.service.readStructure(
		id.value,
		query.value.version,
		locals.daemon.agentSetup.home
	);
	if (!read.ok) return serviceFailure(read.error);
	return Response.json(read.value, { headers: { 'cache-control': 'no-store' } });
};
