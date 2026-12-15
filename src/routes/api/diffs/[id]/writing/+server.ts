import { SaveWritingSchema } from '#lib/api/schemas.ts';
import { PRIVATE } from '#lib/server/api/comments.ts';
import { serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readBody } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/** Keep an unfinished line comment private, outside the draft to be handed over. */
export const POST: RequestHandler = async ({ locals, params, request }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const parsed = await readBody(request, SaveWritingSchema);
	if (!parsed.ok) return parsed.error;
	const result = locals.daemon.service.saveWriting(id.value, parsed.value);
	return result.ok
		? Response.json(result.value, { headers: PRIVATE })
		: serviceFailure(result.error);
};
