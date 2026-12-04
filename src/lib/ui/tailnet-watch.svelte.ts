/**
 * Whether diff delver is on the person's tailnet, and where (DESIGN 9.2), as
 * every page shows it: quietly beside the build, and as the way to open the
 * page on another device, both of which open one dialog that says it in full.
 * The layout's load reads it with the page, so it is drawn from the start, and
 * the layout takes what it reads each time it runs again; the watch asks again
 * when the person comes back to the page, as after running `diff-delver
 * --tailscale` or `tailscale off` in a terminal. It asks on a timer only
 * while diff delver is starting there, which lasts seconds and no one comes
 * back to the page to see end: every `ASK_WHILE_STARTING_EVERY_MS`, at most
 * `MOST_ASKS_WHILE_STARTING` times in a row, and only while the page is
 * shown. Made once by the layout and handed down as context.
 */
import { getContext, setContext, untrack } from 'svelte';
import type { TailnetStateView } from '#lib/api/schemas.ts';
import { pageClient } from './client.ts';

const KEY = Symbol('tailnet watch');

/** How often the watch asks again while diff delver is starting on the tailnet. */
export const ASK_WHILE_STARTING_EVERY_MS = 2_000;
/** How many times in a row it asks so: a start that has not ended by then is asked about when the person comes back. */
export const MOST_ASKS_WHILE_STARTING = 30;

export class TailnetWatch {
	/** Where diff delver is on the tailnet, as last read. */
	state = $state<TailnetStateView>({ kind: 'off' });
	/**
	 * Whether the dialog that says it in full is open (`OnAnotherDevice.svelte`,
	 * drawn once by the layout): the page's address there, or why it is not there.
	 */
	dialogOpen = $state(false);

	/** What the watch does with a state read, while it watches. */
	#taken: (() => void) | undefined;

	constructor(first: TailnetStateView) {
		this.state = first;
	}

	/** Takes a state read elsewhere, as by the layout's load; an effect that calls it depends only on `read`. */
	take(read: TailnetStateView): void {
		this.state = read;
		untrack(() => this.#taken?.());
	}

	/** Starts asking when the person comes back to the page; the function returned stops. */
	watch(): () => void {
		const client = pageClient();
		let asking = false;
		let stopped = false;
		let again: ReturnType<typeof setTimeout> | undefined;
		// How many times it has asked in a row since it read that diff delver is starting.
		let askedWhileStarting = 0;
		/** Asks again in a while when it is starting, within the bound; forgets the count once it is not. */
		const follow = (): void => {
			clearTimeout(again);
			again = undefined;
			if (stopped) return;
			if (this.state.kind !== 'starting') {
				askedWhileStarting = 0;
				return;
			}
			if (askedWhileStarting >= MOST_ASKS_WHILE_STARTING) return;
			again = setTimeout(() => {
				again = undefined;
				// A page out of sight asks when the person comes back to it.
				if (document.visibilityState !== 'visible') return;
				askedWhileStarting += 1;
				void ask();
			}, ASK_WHILE_STARTING_EVERY_MS);
		};
		const ask = async (): Promise<void> => {
			if (asking) return;
			asking = true;
			const read = await client.tailnetState();
			asking = false;
			// A page that cannot ask now keeps what it last read.
			if (read.ok) this.state = read.value;
			follow();
		};
		const cameBack = (): void => {
			if (document.visibilityState !== 'visible') return;
			askedWhileStarting = 0;
			void ask();
		};
		document.addEventListener('visibilitychange', cameBack);
		window.addEventListener('focus', cameBack);
		this.#taken = follow;
		follow();
		return () => {
			stopped = true;
			clearTimeout(again);
			this.#taken = undefined;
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
