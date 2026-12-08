import { pageClient } from '#lib/ui/client.ts';
import type { PageLoad } from './$types';

/** Home: the list of Delves, read again (`app:diffs`) once one is deleted. */
export const load: PageLoad = async ({ fetch, depends }) => {
	depends('app:diffs');
	return { listed: await pageClient(fetch).listDiffs() };
};
