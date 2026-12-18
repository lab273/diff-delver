import { PRIVATE } from '#lib/server/api/comments.ts';
import { serviceFailure } from '#lib/server/api/present.ts';
import { diffId } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/** The pull request's posted comments, read live without changing the draft. */
export const GET: RequestHandler = async ({ locals, params }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const discussion = await locals.daemon.service.discussion(id.value);
	if (!discussion.ok) return serviceFailure(discussion.error);
	return Response.json(discussion.value, { headers: PRIVATE });
};
