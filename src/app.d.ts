// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { IncomingMessage } from 'node:http';
import type { DaemonContext } from '#lib/server/daemon/context.ts';
import type { KeptPress } from '#lib/ui/early-input.ts';
import type { PeekAsk, TrailStep } from '#lib/ui/viewer/peek.ts';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** The daemon serving this request: its report service and clock (hooks.server.ts). */
			daemon: DaemonContext;
		}
		// interface PageData {}
		interface PageState {
			fileOpenedFromDelve?: boolean;
			/** A definition peeked at over the page (`peek.ts`); Back closes it. */
			peek?: PeekAsk;
			/** The files and lines the reader went to from the Delve, this entry's last. */
			trail?: readonly TrailStep[];
			/**
			 * How many history entries the reader is from the first of its own:
			 * the Delve when `rooted`, and otherwise the reader as an address
			 * opened it, which Back to the review then closes.
			 */
			depth?: number;
			/** Whether the reader's entries are over one of the Delve, which going back `depth` reaches. */
			rooted?: boolean;
		}
		// interface Platform {}
	}

	/** Which build this is, written in by the command's build (src/lib/server/version.ts). */
	const __DIFF_DELVER_VERSION__: string | undefined;
	/** The commit the command was built from, as `vite.cli.config.ts` writes it in, or null. */
	const __DIFF_DELVER_COMMIT__: unknown;
	/** The linked git worktree's folder a build that is no release was made in, or null (`vite.cli.config.ts`). */
	const __DIFF_DELVER_WORKTREE__: unknown;

	/**
	 * The context each request was handed to the app with, by the daemon's
	 * listener it came in on, for the app's routes to find their daemon
	 * (src/lib/server/daemon/context.ts). The daemon and the app are built
	 * separately, so a module of one cannot hold the other's state; this global
	 * is where they meet.
	 */
	var diffDelverRequests: WeakMap<IncomingMessage, DaemonContext> | undefined;

	interface Window {
		/**
		 * Keys pressed before the page's scripts ran, kept by the script in
		 * the page's head until the page can act on them (src/lib/ui/early-input.ts).
		 */
		diffDelverEarlyInput?: {
			/** Stops keeping keys and gives those kept, once. */
			take(): { press: KeptPress; target: Element | null }[];
		};
	}
}

export {};
