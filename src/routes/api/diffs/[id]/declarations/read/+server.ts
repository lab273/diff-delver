import { DeclarationsReadRequestSchema, type DeclarationsRead } from '#lib/api/schemas.ts';
import { serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readBody } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/**
 * The reviewer marks rows read or unread in the list of Declarations changed (DESIGN 8.7), by the
 * tokens the page was sent for them, as when they move on from a panel: a
 * panel is read while every row it lists is, in any version of the Delve.
 */
export const POST: RequestHandler = async ({ locals, params, request }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const body = await readBody(request, DeclarationsReadRequestSchema);
	if (!body.ok) return body.error;
	const read = locals.daemon.service.markDeclarationsRead(
		id.value,
		body.value.tokens,
		body.value.read
	);
	if (!read.ok) return serviceFailure(read.error);
	const answer: DeclarationsRead = { read: body.value.read };
	return Response.json(answer);
};
