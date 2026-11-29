/**
 * Whether the daemon answering a page is still the one that served it, as
 * after diff delver was updated and replaced the old daemon at the same address
 * (`stable-port.ts`). It asks when the person comes back to the page and now
 * and then, never when the page opens. Made once by the layout and handed down
 * as context, so a Delve's bar says it as one of its notices
 * (`DelveNotices.svelte`) and every other page in place (`DaemonReplaced.svelte`).
 */
import { getContext, setContext } from 'svelte';
import type { CodeVersion } from '#lib/core/code-version.tiny.ts';
import {
	describeReplacedForPage,
	describeRestartedForPage
} from '#lib/core/cli/replaced-daemon.ts';
import type { ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import { pageClient } from './client.ts';
import { hasAnyUnsavedWords } from './viewer/kept-comments.ts';

/** How often the page asks, besides when the person comes back to it. */
const ASK_EVERY_MS = 60_000;

const KEY = Symbol('daemon watch');

export class DaemonWatch {
	/** The version answering now, once it is not the one that served the page. */
	#running = $state<CodeVersion>();
	/** A refusal: a daemon that does not let this page in, as after a restart for a page let in by an agent's link. */
	#refused = $state(false);

	get state(): 'same' | 'updated' | 'restarted' {
		if (this.#refused) return 'restarted';
		return this.#running === undefined ? 'same' : 'updated';
	}

	get heading(): string {
		return this.state === 'restarted'
			? 'diff delver has restarted'
			: 'diff delver has been updated';
	}

	/** What to do about it, in words, and what reloading would lose. */
	get explanation(): ReviewerMessage {
		return this.#running === undefined
			? describeRestartedForPage(hasAnyUnsavedWords())
			: describeReplacedForPage(this.#running, hasAnyUnsavedWords());
	}

	/** Starts asking, for a page whose scripts came with version `mine`; the function returned stops. */
	watch(mine: CodeVersion): () => void {
		const client = pageClient();
		let asking = false;
		const ask = async (): Promise<void> => {
			if (asking || this.state !== 'same') return;
			asking = true;
			const info = await client.daemonInfo();
			asking = false;
			if (info.ok && info.value.version !== mine) this.#running = info.value.version;
			else if (
				!info.ok &&
				info.error.kind === 'refused' &&
				info.error.status === 403 &&
				info.error.reason === 'Refused'
			)
				this.#refused = true;
		};
		const cameBack = (): void => {
			if (document.visibilityState === 'visible') void ask();
		};
		document.addEventListener('visibilitychange', cameBack);
		window.addEventListener('focus', cameBack);
		const timer = setInterval(() => void ask(), ASK_EVERY_MS);
		return () => {
			document.removeEventListener('visibilitychange', cameBack);
			window.removeEventListener('focus', cameBack);
			clearInterval(timer);
		};
	}
}

/** Makes the layout's watch and offers it to the pages under it. */
export function provideDaemonWatch(): DaemonWatch {
	const watch = new DaemonWatch();
	setContext(KEY, watch);
	return watch;
}

/** The watch of the layout this page is drawn in. */
export function daemonWatch(): DaemonWatch {
	const watch: unknown = getContext(KEY);
	if (!(watch instanceof DaemonWatch)) {
		throw new Error('The watch over the daemon is offered by the layout, which is missing.');
	}
	return watch;
}
