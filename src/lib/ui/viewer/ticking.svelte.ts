/**
 * Ticking on a Delve's page: marking a part, a file or a section reviewed,
 * or not, with the reviewed parts closing as they go and the reader kept in
 * place when only what waits is shown; then where the keyboard goes, on to
 * the next thing waiting when a section is finished; and `r`, whose presses
 * are taken one after another, each from where the one before left the
 * reader, and dropped when what they were pressed on is gone. A tick the
 * daemon refused because the sorting changed is held here (`stale`), for the
 * page to say beside what was ticked. The page gives it the viewer it shows,
 * how it shows the diff, how to move about it, and what covers the window.
 */

import { tick } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import type { DiffPage, FileView, GroupKeyView } from '#lib/api/schemas.ts';
import type { PartIndex } from '#lib/core/part-index.tiny.ts';
import { shownPath } from '#lib/core/shown-path.tiny.ts';
import type { HeadPlace } from '#lib/core/viewer/reading-places.ts';
import { nextShown, previousShown } from '#lib/core/viewer/reading-order.ts';
import { EVERYTHING_REVIEWED } from './change-check.svelte.ts';
import { collapseReviewedPart } from './collapse-reviewed.ts';
import { focusLost } from './hand-focus.ts';
import { keyPressOf, shortcutOf } from './keys.ts';
import type { PageMover } from './page-mover.ts';
import { readerPlace, type ReaderPlace } from './page-search.svelte.ts';
import type { PartState } from './part-state.ts';
import { partAtElement, type PlaceKeeping } from './place-keeping.svelte.ts';
import { whenReaderMoves } from './reader-input.ts';
import { done, type GroupInfo, type TickTarget, type Viewer } from './viewer.svelte.ts';

/** A tick the daemon refused because the sorting changed, said beside what was ticked. */
export interface StaleTick {
	readonly id: DiffPage['summary']['id'];
	readonly version: DiffPage['summary']['version'];
	readonly message: string;
	readonly part: PartState | undefined;
	readonly group: GroupKeyView | undefined;
}

/** Whether a key press is one of `r`'s, which is no moving away while `r` marks. */
function marksByKey(input: Event): boolean {
	return input instanceof KeyboardEvent && shortcutOf(keyPressOf(input)) === 'mark-reviewed';
}

/** What the page tells its ticking. */
export interface TickingHow {
	/** The viewer the page shows now, if any. */
	readonly viewer: () => Viewer | undefined;
	/** Whether the page shows every file once, by file. */
	readonly byFile: () => boolean;
	/** Whether the page shows only what the reviewer has not reviewed. */
	readonly onlyWaiting: () => boolean;
	/** Whether a dialog is open over the diff. */
	readonly dialogOpen: () => boolean;
	/** Whether the person has left the page. */
	readonly leftPage: () => boolean;
	/** How much of the window's top is covered, which what the page scrolls to is kept clear of. */
	readonly stickyTop: () => number;
	/** Where what sticks under the bars is held. */
	readonly stuckTop: () => number;
	/** Every move the page makes on its own. */
	readonly mover: PageMover;
	readonly places: PlaceKeeping;
	/** The part the person is on, for a key. */
	readonly currentPart: () => PartIndex | undefined;
	/** Moves to a part, as the page does. */
	readonly goToPart: (
		at: PartIndex,
		open: boolean,
		how?: { stillGoing?: () => boolean; scroll?: boolean }
	) => Promise<void>;
	/** Takes the reader to the agent's overview, a group's summary or its panel of Declarations changed. */
	readonly goToSummary: (place: HeadPlace, how: { said?: string }) => Promise<void>;
	/** Goes to the next thing waiting, saying `said` first. */
	readonly nextUnread: (said?: string, stillGoing?: () => boolean) => Promise<void>;
	/** Gives an element the keyboard, and shows it unless `show` is false. */
	readonly focusAndShow: (element: HTMLElement | null, show?: boolean) => void;
	/** Reads the review again. */
	readonly refreshReview: (force: boolean) => Promise<void>;
	/** Checks the Delve's source for changes. */
	readonly checkForChanges: () => Promise<void>;
}

export class Ticking {
	readonly #how: TickingHow;
	/** A tick refused because the sorting changed, if the last one was. */
	stale = $state.raw<StaleTick>();
	/** The parts closing as they are ticked, drawn until they have closed. */
	readonly closing = new SvelteSet<PartState>();
	/** The presses of `r`, each taken once the one before it has finished, since they were last dropped. */
	#marking: Promise<void> = Promise.resolve();
	/** How many times the presses waiting were dropped: a press made before then is not taken. */
	#marksDropped = 0;

	constructor(how: TickingHow) {
		this.#how = how;
	}

	/**
	 * Drops every press of `r` still waiting, and stops the one under way going
	 * any further, when what they were pressed on is gone or no longer what the
	 * person expects: a tick refused, the diff drawn again in another sorting, a
	 * dialog opened over it, the person moving by their own input, or the page
	 * left. A press made after it waits for none of them, not even a tick whose
	 * answer never comes: that one may still finish, and goes no further.
	 */
	dropMarks = (): void => {
		this.#marksDropped += 1;
		this.#marking = Promise.resolve();
	};

	/**
	 * `r`: marks the part the person is on reviewed and goes on to the next part
	 * waiting, as `n` does, so pressing it again and again reviews the diff part
	 * by part. On a part already reviewed, or ignored, it only goes on. A tick
	 * refused stays where its refusal is said. Presses are taken one after
	 * another, each from where the one before it left the person. When they move
	 * by their own input meanwhile, the press under way goes no further and those
	 * still waiting are dropped, so only a press made after the move acts, where
	 * they went. A refusal, the diff drawn again, a dialog or leaving the page
	 * drops them too.
	 */
	markByKey = (): void => {
		const how = this.#how;
		const pressedOn = how.viewer();
		const pressed = this.#marksDropped;
		const going = (): boolean => pressed === this.#marksDropped && !how.dialogOpen();
		const run = async (): Promise<void> => {
			if (how.viewer() !== pressedOn) this.dropMarks();
			if (!going()) return;
			await this.#markAndMoveOn(going);
		};
		// A press that fails in the page says so where the page speaks, and the
		// next press is taken as if it had not happened.
		this.#marking = this.#marking.then(run).catch((error: unknown) => {
			if (pressed === this.#marksDropped) this.dropMarks();
			console.error(error);
			const viewer = how.viewer();
			if (viewer !== undefined)
				viewer.announcement =
					'Something went wrong on this page, so the file may or may not be marked as reviewed: its tick box shows which. Press r to try again, or reload the page.';
		});
	};

	/** One press of `r`, going on only while `stillGoing` says it may. */
	async #markAndMoveOn(stillGoing: () => boolean): Promise<void> {
		const how = this.#how;
		const shown = how.viewer();
		if (shown === undefined) return;
		if (how.byFile()) {
			shown.announcement =
				'In By file, mark a file reviewed with its tick box, or choose By section to use r.';
			return;
		}
		if (shown.atSummary !== undefined) {
			// The agent's writing has nothing to tick: r goes on from it, as n does.
			await how.nextUnread(undefined, stillGoing);
			return;
		}
		const at = how.currentPart();
		const state = at === undefined ? undefined : shown.parts[at];
		if (at === undefined || state === undefined) {
			shown.announcement = 'There is no file shown here to mark as reviewed.';
			return;
		}
		// Moving away by their own input, from now on, drops this press and those
		// waiting; pressing r again, or holding it down, is no moving away.
		const stop = whenReaderMoves(window, this.dropMarks, (input) => !marksByKey(input));
		try {
			await this.#markPart(shown, at, state, stillGoing);
		} finally {
			stop();
		}
	}

	/** Marks the part `r` was pressed on, as `#markAndMoveOn` says. */
	async #markPart(
		shown: Viewer,
		at: PartIndex,
		state: PartState,
		stillGoing: () => boolean
	): Promise<void> {
		const how = this.#how;
		// Said, so that nobody takes the move for a tick of the part moved to.
		const name = shownPath(state.part.path);
		if (state.part.group.kind === 'ignored') {
			await how.nextUnread(`${name} is ignored, so it needs no review.`, stillGoing);
			return;
		}
		if (done(state.part.tally)) {
			await how.nextUnread(`${name} is already reviewed.`, stillGoing);
			return;
		}
		const part = document.getElementById(`part-${at}`);
		const toggle = document.getElementById(`part-${at}-toggle`);
		if (
			part !== null &&
			toggle !== null &&
			how.places.onScreen(toggle) &&
			part.getBoundingClientRect().top < how.stuckTop()
		) {
			// The sticky header is already in view while reading deep in the file.
			shown.current = at;
			toggle.focus({ preventScroll: true });
		} else {
			await how.goToPart(at, false, { stillGoing });
		}
		if (how.viewer() !== shown || !stillGoing()) return;
		await this.#tickTarget({ kind: 'part', at }, true, { moveOn: stillGoing });
	}

	async #afterTick(
		target: TickTarget,
		outcome: Awaited<ReturnType<Viewer['tick']>>,
		readerMoved: boolean,
		moveOn: (() => boolean) | undefined
	): Promise<void> {
		const how = this.#how;
		const viewer = how.viewer();
		if (viewer === undefined || how.leftPage()) return;
		if (outcome.kind !== 'marked') this.dropMarks();
		switch (outcome.kind) {
			case 'sorting-changed':
				this.stale = {
					id: viewer.id,
					version: viewer.version,
					message: outcome.message,
					part: target.kind === 'part' ? viewer.parts[target.at] : undefined,
					group: target.kind === 'group' ? target.group.key : undefined
				};
				await how.refreshReview(true);
				return;
			case 'refused':
				if (outcome.outOfDate) await how.checkForChanges();
				return;
			case 'marked': {
				if (outcome.refresh) await how.refreshReview(true);
				await tick();
				if (how.viewer() !== viewer || how.leftPage()) return;
				// `r` goes on to the next part waiting, unless the reader moved away
				// meanwhile, when the next press acts where they went.
				if (moveOn?.() === true) {
					// On the last part the tick's own words say everything is reviewed, so
					// they stay, and focus goes to the notice that says so.
					if (outcome.allDone) how.focusAndShow(document.getElementById(EVERYTHING_REVIEWED));
					// The tick's own words come first, then where it went.
					else await how.nextUnread(viewer.announcement || undefined, moveOn);
					return;
				}
				if (readerMoved && !focusLost()) return;
				if (outcome.allDone) {
					how.focusAndShow(document.getElementById(EVERYTHING_REVIEWED), !readerMoved);
					return;
				}
				// Finishing a group moves on to the next one that still waits.
				const finished = outcome.groupFinished;
				if (finished !== undefined && !readerMoved) {
					const next = viewer.groups.find(
						(g) =>
							g.first > finished.first && g.key.kind !== 'ignored' && !done(viewer.groupTally(g))
					);
					if (next !== undefined && viewer.summaryUnread(next)) {
						// Its summary is the next thing to read, before its files.
						await how.goToSummary(
							{ kind: 'summary', group: viewer.groups.indexOf(next) },
							{ said: viewer.announcement }
						);
						return;
					}
					if (next !== undefined && viewer.panelUnread(next)) {
						// Its panel of Declarations changed is, once its summary is read.
						await how.goToSummary(
							{ kind: 'declarations', group: viewer.groups.indexOf(next) },
							{ said: viewer.announcement }
						);
						return;
					}
					if (next !== undefined) {
						how.focusAndShow(document.getElementById(`${next.anchor}-heading`));
					}
				}
				if (how.byFile() || !focusLost()) return;
				// What had focus went from the page with "Only what I have not reviewed": on
				// to the part shown after where it was, or before it when it was the last.
				const place = target.kind === 'part' ? target.at : viewer.current;
				const shown = viewer.shown;
				const reading = readerMoved
					? partAtElement(viewer, how.places.viewportPart(undefined))
					: undefined;
				const next = reading?.index ?? nextShown(shown, place) ?? previousShown(shown, place);
				if (next !== undefined) await how.goToPart(next, false, { scroll: !readerMoved });
				else how.focusAndShow(document.getElementById(EVERYTHING_REVIEWED), !readerMoved);
			}
		}
	}

	async #tickTarget(
		target: TickTarget,
		reviewed: boolean,
		{ moveOn }: { moveOn?: () => boolean } = {}
	): Promise<void> {
		const how = this.#how;
		const shown = how.viewer();
		if (shown === undefined || shown.asOf !== undefined) return;
		this.stale = undefined;
		how.places.stopKeepingAtTop();
		// A move under way to the part ticked arrives first, so what the tick
		// keeps in place is measured where the reader is going.
		how.mover.settle();
		const animations: { part: PartState; animation: Animation }[] = [];
		let inputAt: number | undefined;
		let scrolled = false;
		// Pressing r again while it marks is no moving away, as for `r` itself.
		const stop = whenReaderMoves(
			window,
			() => {
				inputAt = window.scrollY;
			},
			(input) => !marksByKey(input)
		);
		const recordScroll = (): void => {
			if (inputAt !== undefined && window.scrollY !== inputAt) scrolled = true;
		};
		window.addEventListener('scroll', recordScroll);
		let kept: ReaderPlace | undefined;
		const keepPlace = (): void => {
			recordScroll();
			if (!scrolled || how.byFile() || !how.onlyWaiting() || how.viewer() !== shown) return;
			// Anchor surviving code before the filter removes the reviewed parts.
			kept = readerPlace(how.stickyTop(), (element) => {
				const state = partAtElement(shown, element);
				if (state === undefined || !shown.shows(state.index) || !how.places.onScreen(element))
					return false;
				switch (target.kind) {
					case 'part':
						return state.index !== target.at;
					case 'file':
						return state.part.path !== target.path;
					case 'group':
						return (
							state.index < target.group.first ||
							state.index >= target.group.first + target.group.count
						);
				}
			});
		};
		const animatePart = (part: PartState): void => {
			if (
				how.viewer() !== shown ||
				inputAt !== undefined ||
				how.byFile() ||
				!part.near ||
				this.closing.has(part)
			)
				return;
			const animation = collapseReviewedPart(part.index, how.stickyTop());
			if (animation === undefined) return;
			this.closing.add(part);
			animations.push({ part, animation });
		};
		try {
			// Finish the local animation independently of the network. The header
			// and its spinner stay available until the unread filter can remove it.
			const saving = shown.tick(target, reviewed, reviewed ? animatePart : undefined, keepPlace);
			if (animations.length > 0) {
				await Promise.allSettled(animations.map(({ animation }) => animation.finished));
				if (kept === undefined) keepPlace();
				for (const { part } of animations) this.closing.delete(part);
				await tick();
				for (const { animation } of animations) animation.cancel();
			}
			const outcome = await saving;
			await tick();
			if (how.viewer() === shown) {
				if (kept !== undefined) {
					const anchor = document.getElementById(kept.anchor);
					if (anchor === null) window.scrollTo(0, kept.y);
					else window.scrollBy(0, anchor.getBoundingClientRect().top - kept.top);
				}
				await this.#afterTick(target, outcome, inputAt !== undefined, moveOn);
			}
		} finally {
			stop();
			window.removeEventListener('scroll', recordScroll);
		}
	}

	tickPart = async (at: PartIndex, reviewed: boolean): Promise<void> => {
		await this.#tickTarget({ kind: 'part', at }, reviewed);
	};

	tickGroup = async (group: GroupInfo, reviewed: boolean): Promise<void> => {
		await this.#tickTarget({ kind: 'group', group }, reviewed);
	};

	tickFile = async (file: FileView, reviewed: boolean): Promise<void> => {
		await this.#tickTarget({ kind: 'file', path: file.path }, reviewed);
	};
}
