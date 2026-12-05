import type { NewerReleaseView } from '#lib/api/schemas.ts';
import type { RequestHandler } from './$types';

/**
 * The newer release of diff delver the daemon knows of, if any, while the
 * person lets it ask (`releases/release-check.ts`): the command asks it, to
 * say so after what it opened. It never asks GitHub itself.
 */
export const GET: RequestHandler = ({ locals }) => {
	const checking = locals.daemon.service.settings().checkReleases;
	const body: NewerReleaseView = {
		newer: checking ? (locals.daemon.releases.newer() ?? null) : null
	};
	return Response.json(body, { headers: { 'cache-control': 'no-store' } });
};
