/**
 * The address of the page a person is reading, as it is on their tailnet
 * (DESIGN 9.2, "Where the address is shown"): diff delver's address there with
 * the page's own path and query, to type on another device; not the part
 * after `#`, which is the page's own.
 */
import type { TailnetAddress } from '../daemon/tailnet-address.tiny.ts';

/** Where a page is, as its address says: `/diffs/r_1` and `?review=2`. */
export interface PagePlace {
	readonly pathname: string;
	readonly search: string;
}

export function pageOnTailnet(address: TailnetAddress, page: PagePlace): string {
	return `${address}${page.pathname}${page.search}`;
}
