import { TailnetChangeRequestSchema, type TailnetChangeView } from '#lib/api/schemas.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import { failure } from '#lib/server/api/present.ts';
import { readBody } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/**
 * Turns serving on the person's tailnet on or off (DESIGN 9.2), for
 * `diff-delver --tailscale` and `diff-delver tailscale off`: the running daemon
 * acts at once, and the data folder remembers it. Only the command, with its
 * token, may; never a page, and never anything on the tailnet, where the
 * listener and the app's hook refuse this route (`MACHINE_ONLY_ROUTES`).
 */
export const POST: RequestHandler = async ({ locals, request }) => {
	if (!locals.daemon.isCommand(request.headers.get('authorization') ?? undefined)) {
		return failure(
			403,
			'CommandRequired',
			reviewerMessage(
				'Only the diff-delver command turns serving on your tailnet on or off: run diff-delver --tailscale, or diff-delver tailscale off, in a terminal.'
			)
		);
	}
	const parsed = await readBody(request, TailnetChangeRequestSchema);
	if (!parsed.ok) return parsed.error;
	const body: TailnetChangeView = parsed.value.on
		? await locals.daemon.tailnet.turnOn()
		: await locals.daemon.tailnet.turnOff();
	return Response.json(body, { headers: { 'cache-control': 'no-store' } });
};
