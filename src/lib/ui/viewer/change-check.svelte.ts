/**
 * A Delve's page checking its source for changes (DESIGN 6.2): when it opens
 * a Delve or a version, when the person comes back to it and once a minute,
 * with what the last check found; and the actions its notices offer, updating
 * to the changes, showing a newer version made elsewhere, closing or
 * reopening the Delve, and opening the source offered when nothing is left.
 * Which checks start and which answers are taken is `change-checks.ts`'s;
 * this holds the page's side of them. The page gives it what it shows, how
 * to read the review again and how to forget where the reader is.
 */

import { tick } from 'svelte';
import { resolve } from '$app/paths';
import { goto, invalidate } from '$app/navigation';
import { describeApiError } from '#lib/api/client.ts';
import type { NextSourceOffer } from '#lib/api/schemas.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { ChangeChecks, type Shown } from '../change-checks.ts';
import { pageClient } from '../client.ts';
import { DELVE_TITLE, NOTICE_WORDS } from './bar-ids.ts';
import { checkedWords, type Check } from './checked-words.ts';

/** Once a minute while the page is in view, besides whenever the person comes back to it. */
const LOOK_AGAIN_EVERY = 60_000;
/** How often the page reads the review again while it is in view. */
const REFRESH_REVIEW_EVERY = 5_000;
/** The heading of the line under the bar that says what an update brought. */
export const UPDATED_HEADING = 'updated-heading';
/** The heading of the notice that everything is reviewed. */
export const EVERYTHING_REVIEWED = 'everything-reviewed';

/** Why a check the page waits on ended without an answer. */
const NO_ANSWER =
	'diff delver did not answer within a minute. This page asks again every minute while it is open, and whenever you come back to it.';

/** What the page tells its checks for changes. */
export interface ChangeCheckHow {
	/** The Delve the page shows, and its version once loaded. */
	readonly shown: () => Shown;
	/** Whether the page shows the Delve as of a finished review, when nothing is checked. */
	readonly asOfReview: () => boolean;
	/** Whether the page's address names the version it shows. */
	readonly addressNamesVersion: () => boolean;
	/** Reads the review again, as the page does now and then, unless a read is under way. */
	readonly refreshReview: () => void;
	/** Forgets where the page has the reader, as a new version is shown. */
	readonly forgetReading: () => void;
}

export class ChangeCheck {
	readonly #how: ChangeCheckHow;
	readonly #checks = new ChangeChecks();
	/** What the last check found, or that one is under way. */
	check: Check = $state({ kind: 'checking' });
	/** Why the last action a notice asked for did not happen, if it did not. */
	problem = $state('');
	/** Whether an action a notice asked for is under way. */
	busy = $state(false);

	constructor(how: ChangeCheckHow) {
		this.#how = how;
	}

	/**
	 * Asks whether this diff has a newer version than the page shows, and if not,
	 * whether its files have changed. Looking again in the background keeps what
	 * is shown when the answer cannot be had, rather than flickering, and is not
	 * done while a check is under way. An answer for a diff or version the page
	 * no longer shows is dropped (`change-checks.ts`).
	 */
	checkForChanges = async (quietly = false): Promise<void> => {
		// As of a finished review the page shows the past: nothing is checked, GitHub included.
		if (this.#how.asOfReview()) return;
		const shown = this.#how.shown;
		const asked = shown();
		// One the page waits on says so when no answer comes; one in the background keeps what is shown.
		const ticket = this.#checks.start(
			asked,
			quietly,
			quietly
				? undefined
				: () => {
						if (asked.id === shown().id && asked.version === shown().version) {
							this.check = { kind: 'failed', message: NO_ANSWER };
						}
					}
		);
		if (ticket === undefined) return;
		const checked = await pageClient().checkForChanges(ticket.shown.id, ticket.shown.version);
		if (!this.#checks.finish(ticket, shown())) return;
		if (checked.ok) this.check = checked.value;
		// In the background, a failure replaces only words that say a check failed, which may no longer be true.
		else if (!quietly || this.check.kind === 'failed')
			this.check = { kind: 'failed', message: describeApiError(checked.error) };
	};

	/** Checks again for the diff and version the page shows now, saying it is checking. */
	checkShown(): void {
		void this.#how.shown();
		this.check = { kind: 'checking' };
		void this.checkForChanges();
	}

	/**
	 * Looks again whenever the person comes back to the page and once a
	 * minute, and reads the review again every few seconds, while the page is
	 * in view and no action is under way; gives back what stops it.
	 */
	watch(): () => void {
		const refresh = (): void => {
			if (document.visibilityState === 'visible' && !this.busy) this.#how.refreshReview();
		};
		const again = (): void => {
			if (document.visibilityState !== 'visible' || this.busy) return;
			void this.checkForChanges(true);
			refresh();
		};
		window.addEventListener('focus', again);
		document.addEventListener('visibilitychange', again);
		const checkTimer = setInterval(again, LOOK_AGAIN_EVERY);
		const reviewTimer = setInterval(refresh, REFRESH_REVIEW_EVERY);
		return () => {
			window.removeEventListener('focus', again);
			document.removeEventListener('visibilitychange', again);
			clearInterval(checkTimer);
			clearInterval(reviewTimer);
		};
	}

	/** What the last check found, or what is under way, in words (`checkedWords`). */
	words(open: boolean, pull: boolean, version: number): string {
		return checkedWords(this.check, this.busy, open, pull, version);
	}

	/**
	 * Does what a notice's button asks. The buttons stay usable while it runs, so
	 * focus stays on them, and a press meanwhile does nothing. When the button has
	 * gone with its notice, focus goes to the notice that took its place, or to
	 * the Delve's title, never to nowhere.
	 */
	async #act(action: () => Promise<{ ok: boolean; message?: string }>): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		this.problem = '';
		const done = await action();
		this.busy = false;
		if (!done.ok) this.problem = done.message ?? '';
		await tick();
		if (document.activeElement !== null && document.activeElement !== document.body) return;
		(document.getElementById(NOTICE_WORDS) ?? document.getElementById(DELVE_TITLE))?.focus();
	}

	/** Shows the version the page now has and moves focus to what the update did. */
	async #showNewVersion(): Promise<void> {
		const id = this.#how.shown().id;
		if (this.#how.addressNamesVersion()) {
			await goto(resolve('/diffs/[id]', { id }), {
				replace: true,
				reset: false,
				invalidate: ['app:diff']
			});
		} else {
			await invalidate('app:diff');
		}
		await tick();
		this.#how.forgetReading();
		const news = document.getElementById(UPDATED_HEADING);
		(
			news ??
			document.getElementById(EVERYTHING_REVIEWED) ??
			document.getElementById(DELVE_TITLE)
		)?.focus();
	}

	showNewer = async (): Promise<void> => {
		await this.#act(async () => {
			await this.#showNewVersion();
			return { ok: true };
		});
	};

	update = async (): Promise<void> => {
		await this.#act(async () => {
			const updated = await pageClient().updateDiff(this.#how.shown().id);
			if (!updated.ok) return { ok: false, message: describeApiError(updated.error) };
			switch (updated.value.kind) {
				case 'updated':
					await this.#showNewVersion();
					return { ok: true };
				case 'unchanged':
					this.check = { kind: 'unchanged' };
					return { ok: true };
				case 'nothing-left':
					this.check = {
						kind: 'nothing-left',
						reason: updated.value.reason,
						next: updated.value.next
					};
					return { ok: true };
			}
		});
	};

	setOpen = async (open: boolean): Promise<void> => {
		await this.#act(async () => {
			const client = pageClient();
			const id: ReportId = this.#how.shown().id;
			const changed = open ? await client.reopenDiff(id) : await client.closeDiff(id);
			if (!changed.ok) return { ok: false, message: describeApiError(changed.error) };
			await invalidate('app:diff');
			await this.checkForChanges();
			return { ok: true };
		});
	};

	openNext = async (next: NextSourceOffer, directory: string): Promise<void> => {
		await this.#act(async () => {
			const opened = await pageClient().open({ directory, source: next.source });
			if (!opened.ok) return { ok: false, message: describeApiError(opened.error) };
			if (opened.value.kind === 'nothing') return { ok: false, message: opened.value.reason };
			await goto(resolve('/diffs/[id]', { id: opened.value.diff.id }));
			return { ok: true };
		});
	};
}
