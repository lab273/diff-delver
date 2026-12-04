import { ThreadChangeQuerySchema, type ThreadChangeView } from '#lib/api/schemas.ts';
import { PRIVATE } from '#lib/server/api/comments.ts';
import { serviceFailure, threadChangeView } from '#lib/server/api/present.ts';
import { diffId, readQuery } from '#lib/server/api/request.ts';
import { reviewsRefused } from '#lib/server/api/reviews.ts';
import type { RequestHandler } from './$types';

/**
 * A thread's change (DESIGN 6.5), for a page that shows the version given,
 * or the Delve as of the finished review given, with the thread as it stood then:
 * the thread's lines as they were in the last version anything was said or
 * done on it in, against what is at their place now. Threads of earlier
 * reviews are the reviewer's own, so only for a browser that may read reviews.
 */
export const GET: RequestHandler = async ({ locals, params, request, url }) => {
	const refused = reviewsRefused(locals.daemon, request);
	if (refused !== undefined) return refused;
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, ThreadChangeQuerySchema);
	if (!query.ok) return query.error;
	const { version, thread, review } = query.value;
	const change = await locals.daemon.service.threadChange(id.value, version, thread, review);
	if (!change.ok) return serviceFailure(change.error);
	const body: ThreadChangeView = threadChangeView(change.value);
	return Response.json(body, { headers: PRIVATE });
};
