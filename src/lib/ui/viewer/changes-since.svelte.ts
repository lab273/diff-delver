/**
 * The changes since a review on a Delve's page (DESIGN 6.5), as the page
 * holds them: where the changes it shows start, if it shows them rather than
 * the whole diff (`compare`); why they could not be shown, said in place with
 * what the person can do about it (`problem`); and what the comparison since
 * the last finished review says of itself, for the line under the bar, asked
 * once the browser is idle (`said`). The page gives it the viewer it shows,
 * the update the person put away and how to keep what it shows in the
 * address.
 */

import { untrack } from 'svelte';
import type { ApiClient } from '#lib/api/client.ts';
import type { ChangesSinceView, DiffPage } from '#lib/api/schemas.ts';
import { previousRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import { reviewUpdatedSince, startOfChoice } from '#lib/core/since/since-choices.ts';
import { describeSinceStart, sameSinceStart, sinceStartText } from '#lib/core/since/since-view.ts';
import { describeChanges } from '#lib/core/viewer/words.ts';
import { startOf, type Viewer } from './viewer.svelte.ts';

/** Why the changes since were refused, as the daemon said. */
export interface SinceRefused {
	readonly message: string;
	readonly reason: string;
}

/**
 * Why the changes since could not be shown, said in place while the whole
 * diff is, with what the person can do about it: go to the current version.
 */
export interface SinceProblem {
	readonly text: string;
	readonly offer: 'nothing' | 'current-version';
}

/** What the page says, and offers, when the changes since were refused for this reason. */
export function problemOf(refused: SinceRefused): SinceProblem {
	switch (refused.reason) {
		case 'VersionOutOfDate':
			return {
				text: 'The changes since are shown only for this Delve’s current version, and this page shows an older one.',
				offer: 'current-version'
			};
		default:
			return { text: refused.message, offer: 'nothing' };
	}
}

/** What the page shows once the changes since are shown, or the whole diff again, said once it does. */
export function describeSinceShown(shown: Viewer): string {
	if (shown.since === undefined) return 'The whole diff is shown.';
	const units = shown.overall.units;
	return `The changes since ${describeSinceStart(shown.since)} are shown: ${describeChanges(units)}.`;
}

/** Runs `work` once the browser is idle, or a moment later at most; gives back what calls it off. */
function whenIdle(work: () => void): () => void {
	if (typeof requestIdleCallback === 'function') {
		const handle = requestIdleCallback(work, { timeout: 2000 });
		return () => {
			cancelIdleCallback(handle);
		};
	}
	const timer = setTimeout(work, 0);
	return () => {
		clearTimeout(timer);
	};
}

/** What the page tells its changes since. */
export interface ChangesSinceHow {
	/** The viewer the page shows now, if any. */
	readonly viewer: () => Viewer | undefined;
	/** The version whose update the person put away, if any. */
	readonly newsPutAway: () => number | undefined;
	/** A newer version arrived in another tab, even if the review frame has yet to refresh. */
	readonly newer: () => boolean;
	/** Keeps the view and the filter in the address. */
	readonly remember: () => void;
	readonly client: () => ApiClient;
}

export class ChangesSince {
	readonly #how: ChangesSinceHow;
	/**
	 * Where the changes since a review this page shows start (DESIGN 6.5), as
	 * its address says (`?since=review-1`); undefined for the whole diff. A
	 * change of it draws the same version again, as tests put apart do.
	 */
	compare = $state<SinceStart>();
	/** Why the changes since could not be shown, if they could not. */
	problem = $state<SinceProblem>();
	/**
	 * The last finished review, when the Delve was updated since it was
	 * finished: what the line under the bar speaks of (DESIGN 6.5). Only on the
	 * Delve as it is.
	 */
	readonly reviewBefore = $derived.by(() => {
		const shown = this.#how.viewer();
		return shown === undefined || shown.asOf !== undefined
			? undefined
			: reviewUpdatedSince(shown.sinceChoices, shown.latestReview);
	});
	/**
	 * What the comparison since that review says of itself, for the line under
	 * the bar, asked only while the line is to be shown, and only once the
	 * lines on the screen have come and the browser is idle, so a first load
	 * never waits for a comparison and a large Delve's comparison does not
	 * compete with its first screen; the daemon keeps the comparison, so
	 * showing it after costs nothing more. `said` is null when it could not be
	 * worked out: for good when the daemon refused it, and, with `again`, until
	 * it is asked again, when no answer came.
	 */
	#said = $state<{
		readonly key: string;
		readonly said: ChangesSinceView | null;
		readonly again: boolean;
	}>();
	/** The key whose comparison is being asked, so showing the whole diff again or a regroup meanwhile does not ask it twice. */
	#asking: string | undefined;
	readonly #saidKey = $derived.by(() => {
		const shown = this.#how.viewer();
		const review = this.reviewBefore;
		return shown === undefined || review === undefined
			? undefined
			: `${shown.id}:${String(shown.version)}:${String(review.review)}`;
	});

	constructor(
		how: ChangesSinceHow,
		compare: SinceStart | undefined,
		problem: SinceProblem | undefined
	) {
		this.#how = how;
		this.compare = compare;
		this.problem = problem;
	}

	/** What the comparison since the last review says, for the line under the bar: undefined while it is asked. */
	get said(): ChangesSinceView | null | undefined {
		return this.#said?.key === this.#saidKey ? this.#said?.said : undefined;
	}

	/** Takes what the page loaded again, as for a new version, without the changes since they were asked for. */
	loaded(refused: SinceRefused | undefined, comparison: DiffPage['comparison']): void {
		if (refused !== undefined) {
			this.compare = undefined;
			this.problem = problemOf(refused);
			this.#how.remember();
		} else if (comparison !== null) {
			this.compare = startOf(comparison);
		}
	}

	/** Asks what the comparison since the last review says, once it is wanted, run as an effect. */
	watchSaid = (): (() => void) | undefined => {
		const key = this.#saidKey;
		const shown = this.#how.viewer();
		const review = this.reviewBefore;
		if (key === undefined || shown === undefined || review === undefined) return undefined;
		if (!this.#lineWanted(shown)) return undefined;
		// Read on every run, so the effect runs again once the lines being fetched have come.
		if (shown.parts.some((p) => p.lines.kind === 'loading')) return undefined;
		const had = untrack(() => this.#said);
		if ((had?.key === key && !had.again) || this.#asking === key) return undefined;
		return whenIdle(() => {
			this.#asking = key;
			void this.#how
				.client()
				.changesSince(shown.id, shown.version, { kind: 'review', review: review.review })
				.then((said) => {
					if (this.#asking === key) this.#asking = undefined;
					if (this.#saidKey !== key) return;
					if (said.ok) this.#said = { key, said: said.value, again: false };
					else this.#said = { key, said: null, again: said.error.kind !== 'refused' };
				});
		});
	};

	/** Whether the line under the bar would show what happened since the last review now. */
	#lineWanted(shown: Viewer): boolean {
		const overall = shown.overall;
		const allDone = overall.units > 0 && overall.reviewed === overall.units;
		return (
			shown.since === undefined && !allDone && this.#how.newsPutAway() !== Number(shown.version)
		);
	}

	#saved = $state.raw<{ key: string; choice: string | null }>();

	/** Remember only a comparison actually shown, scoped to this tab and version. */
	rememberChoice(shown: Viewer): void {
		const key = this.#key(shown);
		const active = shown.since;
		let choice = untrack(() => (this.#saved?.key === key ? this.#saved.choice : null));
		try {
			if (active !== undefined) {
				choice = sinceStartText(active);
				sessionStorage.setItem(key, choice);
			} else choice ??= sessionStorage.getItem(key);
		} catch {
			// The in-memory choice still works without browser storage.
		}
		this.#saved = { key, choice };
	}

	#key(shown: Viewer): string {
		return `diff-delver:compare:${shown.id}:${String(shown.version)}`;
	}

	/** A chosen review or version, otherwise the last applicable review or previous version. */
	selected(shown: Viewer): SinceStart | undefined {
		if (shown.asOf !== undefined) return undefined;
		if (this.compare !== undefined) return this.compare;
		if (this.#how.newer()) return undefined;
		const choices = shown.sinceChoices;
		const saved = this.#saved;
		const remembered =
			saved?.key === this.#key(shown)
				? choices.find((c) => sinceStartText(startOfChoice(c)) === saved.choice)
				: undefined;
		const choice = remembered ?? this.reviewBefore ?? choices.find((c) => c.kind === 'version');
		return choice === undefined ? undefined : startOfChoice(choice);
	}

	/** Shows the changes since `start`, or, with none, the whole diff, keeping the reader's place. */
	set = (start: SinceStart | undefined): void => {
		this.problem = undefined;
		this.compare = start;
		this.#how.remember();
	};

	/** `C`: switch between the chosen comparison and the whole diff. */
	toggle(shown: Viewer): void {
		const start = this.compare === undefined ? this.selected(shown) : undefined;
		if (this.compare === undefined && start === undefined) {
			// Said in place, as other refusals are, in the card, which is a live region of its own.
			this.problem = {
				text:
					shown.asOf === undefined && !this.#how.newer()
						? 'This Delve has no earlier version to compare with yet. Once it is updated, C shows what changed since.'
						: 'The changes since are shown only on the Delve as it is now.',
				offer: 'nothing'
			};
			return;
		}
		this.set(start);
	}

	/**
	 * The changes since could not be shown: the page stays on the whole diff and
	 * says why in place. When nothing changed since the last review, the changes
	 * since the version before are shown instead, if there is one.
	 */
	cannot(shown: Viewer, asked: SinceStart | undefined): void {
		const refused = shown.sinceRefused;
		shown.sinceRefused = undefined;
		if (refused === undefined || !sameSinceStart(asked, this.compare)) return;
		const before = previousRevisionNumber(shown.version);
		if (refused.reason === 'NothingSince' && asked?.kind === 'review' && before !== null) {
			this.set({ kind: 'version', version: before });
			this.problem = {
				text: `Nothing changed since review ${String(asked.review)}, so the changes since version ${String(before)} are shown.`,
				offer: 'nothing'
			};
			return;
		}
		this.compare = undefined;
		// Said in place, in the card, which is a live region of its own.
		this.problem = problemOf(refused);
		this.#how.remember();
	}
}
