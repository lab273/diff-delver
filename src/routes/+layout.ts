import type { TailnetStateView } from '#lib/api/schemas.ts';
import { pageClient } from '#lib/ui/client.ts';
import type { LayoutLoad } from './$types';

/**
 * With the page, whether diff delver is on the person's tailnet, and where
 * (DESIGN 9.2), so the header and a Delve's bar say it from the start; the
 * layout's watch asks again when the person comes back (`tailnet-watch.svelte.ts`).
 * A page that cannot ask shows it as off.
 */
export const load: LayoutLoad = async ({ data, fetch }) => {
	const read = await pageClient(fetch).tailnetState();
	const tailnet: TailnetStateView = read.ok ? read.value : { kind: 'off' };
	return { ...data, tailnet };
};
