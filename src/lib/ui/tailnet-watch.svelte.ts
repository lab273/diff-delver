/**
 * Whether diff delver is on the person's tailnet, and where (DESIGN 9.2), as
 * every page shows it: quietly beside the build, and as the way to open the
 * page on another device, both of which open one dialog that says it in full.
 * The layout's load reads it with the page, so it is drawn from the start, and
 * the layout takes what it reads each time it runs again; the watch asks again
 * when the person comes back to the page, as after running `diff-delver
 * --tailscale` or `tailscale off` in a terminal, and never on a timer. Made
 * once by the layout and handed down as context.
 */
import { getContext, setContext } from 'svelte';
import type { TailnetStateView } from '#lib/api/schemas.ts';
import { pageClient } from './client.ts';

const KEY = Symbol('tailnet watch');

export class TailnetWatch {
	/** Where diff delver is on the tailnet, as last read. */
	state = $state<TailnetStateView>({ kind: 'off' });
	/**
	 * Whether the dialog that says it in full is open (`OnAnotherDevice.svelte`,
	 * drawn once by the layout): the page's address there, or why it is not there.
	 */
	dialogOpen = $state(false);

	constructor(first: TailnetStateView) {
		this.state = first;
	}

	/** Starts asking when the person comes back to the page; the function returned stops. */
	watch(): () => void {
		const client = pageClient();
		let asking = false;
		const ask = async (): Promise<void> => {
			if (asking) return;
			asking = true;
			const read = await client.tailnetState();
			asking = false;
			// A page that cannot ask now keeps what it last read.
			if (read.ok) this.state = read.value;
		};
		const cameBack = (): void => {
			if (document.visibilityState === 'visible') void ask();
		};
		document.addEventListener('visibilitychange', cameBack);
		window.addEventListener('focus', cameBack);
		return () => {
			document.removeEventListener('visibilitychange', cameBack);
			window.removeEventListener('focus', cameBack);
		};
	}
}

/** Makes the layout's watch, from what its load read, and offers it to the pages under it. */
export function provideTailnetWatch(first: TailnetStateView): TailnetWatch {
	const watch = new TailnetWatch(first);
	setContext(KEY, watch);
	return watch;
}

/** The watch of the layout this page is drawn in. */
export function tailnetWatch(): TailnetWatch {
	const watch: unknown = getContext(KEY);
	if (!(watch instanceof TailnetWatch)) {
		throw new Error('The watch over the tailnet is offered by the layout, which is missing.');
	}
	return watch;
}
