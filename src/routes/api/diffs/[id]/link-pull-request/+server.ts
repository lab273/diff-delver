import { LinkPullRequestSchema, type StateChange } from '#lib/api/schemas.ts';
import { serviceFailure, summaryView } from '#lib/server/api/present.ts';
import { diffId, readBody } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/** Follow an open pull request whose files match this version on both sides. */
export const POST: RequestHandler = async ({ locals, params, request }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const body = await readBody(request, LinkPullRequestSchema);
	if (!body.ok) return body.error;
	const linked = await locals.daemon.service.linkPullRequest(
		id.value,
		body.value.version,
		body.value.address
	);
	if (!linked.ok) return serviceFailure(linked.error);
	const answer: StateChange = { diff: summaryView(linked.value) };
	return Response.json(answer);
};
