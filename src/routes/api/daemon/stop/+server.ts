import { StopRequestSchema, type Stopping } from '#lib/api/schemas.ts';
import type { StopReason } from '#lib/core/daemon/stop-reason.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import { commandOnly } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/**
 * Stops the daemon once this answer is sent: `diff-delver stop`, `diff-delver
 * instances remove`, or another copy of diff delver replacing it. Only the
 * command, with its token, may; never a page, whatever its browser may do, and
 * never anything on the tailnet, where the listener refuses this route. Why
 * goes in its log; a command older than this says nothing of why, and is still
 * obeyed, since every copy has sent its token.
 */
export const POST: RequestHandler = async ({ locals, request }) => {
	const refused = commandOnly(
		locals.daemon,
		request,
		reviewerMessage(
			'Only the diff-delver command stops diff delver: run diff-delver stop in a terminal.'
		)
	);
	if (refused !== undefined) return refused;
	const why = StopRequestSchema.safeParse(await request.json().catch(() => undefined));
	const reason: StopReason = !why.success
		? { kind: 'asked' }
		: why.data.by.kind === 'command'
			? { kind: 'command' }
			: { kind: 'replaced', by: why.data.by.version };
	locals.daemon.requestStop(reason);
	const body: Stopping = { stopping: true };
	return Response.json(body);
};
