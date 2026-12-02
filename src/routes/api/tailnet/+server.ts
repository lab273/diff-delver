import type { TailnetStateView } from '#lib/api/schemas.ts';
import type { RequestHandler } from './$types';

/**
 * Whether diff delver is on the person's tailnet, and where (DESIGN 9.2): off,
 * starting, serving at its address, or on but not serving now, with why. The
 * command asks it for `diff-delver tailscale`, and pages may read it.
 */
export const GET: RequestHandler = ({ locals }) => {
	const body: TailnetStateView = locals.daemon.tailnet.state();
	return Response.json(body, { headers: { 'cache-control': 'no-store' } });
};
