import { canReview } from '#lib/server/api/review-session.ts';
import type { ReleaseRead } from '#lib/ui/release-notice.svelte.ts';
import type { LayoutServerLoad } from './$types';

/**
 * Asked again, by this name, when a page thinks its browser may have been let
 * write drafts since. With the version of the daemon that served it, which a
 * page keeps from when it was first loaded (`DaemonReplaced.svelte`), and which
 * build it is, with the daemon's time, for the header, and what the pages say
 * of a newer release (`release-notice.svelte.ts`).
 */
export const load: LayoutServerLoad = ({ locals, request, depends }) => {
	depends('app:review-access');
	// Read again, by this name, once the person turns asking for a newer release on or off.
	depends('app:release');
	const release: ReleaseRead = {
		running: locals.daemon.build.release ?? null,
		newer: locals.daemon.releases.newer() ?? null,
		checking: locals.daemon.service.settings().checkReleases
	};
	return {
		release,
		canReview: canReview(locals.daemon, request),
		daemonVersion: locals.daemon.version,
		build: locals.daemon.build,
		instance: locals.daemon.instance,
		now: locals.daemon.clock.now()
	};
};
