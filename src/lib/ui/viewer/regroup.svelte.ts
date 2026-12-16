/**
 * Reading a Delve's review again on its page, and the regroup that follows
 * when the sorting, the way tests are shown or the changes since have
 * changed: the same layout is taken in place, and another is drawn afresh
 * with the reader kept on the file and line they were on and the keyboard
 * put back where it was (`regroup-focus.ts`). A regroup waits while the
 * reviewer is choosing lines or writing a comment among them, and says so
 * (`waiting`). Once one decides where the reader is, the outline forgets
 * where it had them unless that is still on the screen. The page gives it
 * the viewer it shows, the Delve it loaded, how it asked the diff to be
 * shown, and how to keep the reader's place.
 */

import { SvelteMap } from 'svelte/reactivity';
import { tick, untrack } from 'svelte';
import type { DiffPage } from '#lib/api/schemas.ts';
import type { ViewKind } from '#lib/core/diff/slices.ts';
import type { PartIndex } from '#lib/core/part-index.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import { describeSinceStart, sameSinceStart, sinceStartText } from '#lib/core/since/since-view.ts';
import { AGENT_OVERVIEW, DELVE_TITLE } from './bar-ids.ts';
import { bookmarkedRow, isOwnChange, lineInView } from './bookmark.ts';
import { describeSinceShown, type ChangesSince } from './changes-since.svelte.ts';
import { linesHome } from './go-to.svelte.ts';
import { focusLost } from './hand-focus.ts';
import { BUSY_NOT_DECLARATIONS, keepInPlace } from './keep-in-place.ts';
import type { PageMover } from './page-mover.ts';
import type { PageSettings } from './page-settings.svelte.ts';
import { nextFrame, partAtElement, type PlaceKeeping } from './place-keeping.svelte.ts';
import { focusNow, heldFocus } from './regroup-focus.ts';
import type { PartState } from './part-state.ts';
import { startOf, type FrameRead, type Viewer } from './viewer.svelte.ts';

/** A regroup waiting for the reviewer to finish choosing lines, or typing a comment. */
export interface RegroupWaiting {
	readonly viewer: Viewer;
	readonly doing: 'choosing' | 'writing';
	/** What waits: tests put apart or back, or the agent's sections. */
	readonly tests: boolean;
}

/** How the page shows tests, in words, said once it does. */
export function describeTestsShown(shown: Viewer): string {
	if (shown.groups.some((g) => g.key.kind === 'tests')) {
		return 'Tests are shown apart, after the sections they are in.';
	}
	if (shown.view === 'tests-separate') return 'Tests come last.';
	return shown.sorted
		? 'Tests are shown with their section.'
		: 'Tests are in path order, with the other files.';
}

/** What the reviewer is doing among the lines that a regroup, drawing them again, would end. */
function inLines(): 'choosing' | 'writing' | undefined {
	if (document.querySelector('[data-selecting-comment]:not([hidden] *)') !== null) {
		return 'choosing';
	}
	return document.activeElement?.closest('article.part [data-writing-comment]') == null
		? undefined
		: 'writing';
}

/** What the page tells its regroups. */
export interface RegroupHow {
	/** The viewer the page shows now, if any. */
	readonly viewer: () => Viewer | undefined;
	/** The Delve the page loaded, if it loaded one. */
	readonly loaded: () => DiffPage | undefined;
	/** The view the page asks for, by how it shows tests. */
	readonly view: () => ViewKind;
	/** The changes since a review the page shows, if any. */
	readonly since: ChangesSince;
	readonly settings: PageSettings;
	readonly places: PlaceKeeping;
	/** Every move the page makes on its own. */
	readonly mover: PageMover;
	/** Whether the page shows every file once, by file. */
	readonly byFile: () => boolean;
	/** How much of the window's top is covered, which what the page scrolls to is kept clear of. */
	readonly stickyTop: () => number;
	/** Forgets where the page has the reader, so what the reading line crosses says it. */
	readonly forgetReading: () => void;
	/** Fires when the page is left. */
	readonly pageLeft: AbortSignal;
}

export class Regroup {
	// Only keep coordinates and part keys, never the old viewers and their loaded files.
	readonly #positions = new SvelteMap<
		string,
		{ key: string; top: number; open: boolean; large: boolean }
	>();
	#positionVersion = '';

	readonly #how: RegroupHow;
	/** The frame read again for a regroup, and the Delve it was read for, which the page's viewer is made from. */
	refreshed = $state.raw<{ initial: DiffPage; read: FrameRead }>();
	/** A regroup waiting for the reviewer to finish choosing lines, or typing a comment. */
	waiting = $state.raw<RegroupWaiting>();
	/** The review being read again, if it is. */
	#reviewRefresh: Promise<void> | undefined;
	/** Counts the regroups that decide where the reader is, so a later one ends an earlier one's check. */
	#onScreenChecks = 0;

	constructor(how: RegroupHow) {
		this.#how = how;
	}

	/** Reads the review again, once the reading under way is done when `force` says so; otherwise not while one is. */
	refreshReview = async (force = false): Promise<void> => {
		if (this.#reviewRefresh !== undefined && !force) return;
		if (this.#reviewRefresh !== undefined) await this.#reviewRefresh;
		this.#reviewRefresh ??= this.#readReview(force).finally(
			() => (this.#reviewRefresh = undefined)
		);
		await this.#reviewRefresh;
	};

	/**
	 * Tests put apart, or back, or the changes since asked for: the same version is
	 * drawn again in the other view, once no tick is under way, whose answer is for
	 * the view it was made in. Run as an effect.
	 */
	followView = (): void => {
		const viewer = this.#how.viewer();
		if (viewer === undefined) return;
		if (viewer.view === this.#how.view() && sameSinceStart(viewer.since, this.#how.since.compare)) {
			// Nothing waits any more, also when it was asked to be shown as it is again.
			untrack(() => {
				if (this.waiting?.tests === true) this.waiting = undefined;
			});
			return;
		}
		if (viewer.parts.some((part) => part.busy)) return;
		void this.refreshReview(true);
	};

	/** What waits for the reviewer to leave the lines, in words. */
	waitingWords(waiting: RegroupWaiting): string {
		if (!waiting.tests) {
			return waiting.doing === 'choosing'
				? 'Finish choosing lines to see the updated sections.'
				: 'The sections were updated. They show here once you leave the comment you are writing.';
		}
		const compare = this.#how.since.compare;
		if (!sameSinceStart(waiting.viewer.since, compare)) {
			const what =
				compare === undefined
					? 'the whole diff'
					: `the changes since ${describeSinceStart(compare)}`;
			return waiting.doing === 'choosing'
				? `Finish choosing lines to see ${what}.`
				: `The page shows ${what} once you leave the comment you are writing.`;
		}
		const where = this.#how.settings.settings.tests === 'apart' ? 'apart' : 'with their section';
		return waiting.doing === 'choosing'
			? `Finish choosing lines to see tests ${where}.`
			: `Tests are shown ${where} once you leave the comment you are writing.`;
	}

	async #readReview(force: boolean): Promise<void> {
		const how = this.#how;
		const { places, mover, settings: prefs } = how;
		const shown = how.viewer();
		const initial = how.loaded();
		if (shown === undefined || initial === undefined) return;
		const view = how.view();
		const compare = how.since.compare;
		// While the reviewer is in a comment or taking lines, tests stay as they are shown.
		const switching = shown.view !== view || !sameSinceStart(shown.since, compare);
		const putOff = switching ? inLines() : undefined;
		const asked = putOff === undefined ? compare : shown.since;
		const read = await shown.readRefresh(force, putOff === undefined ? view : shown.view, asked);
		if (shown.sinceRefused !== undefined && how.viewer() === shown) {
			how.since.cannot(shown, asked);
			return;
		}
		if (read === undefined || how.viewer() !== shown) return;
		const frame = read.frame;
		const shows = (inView: ViewKind, since: SinceStart | undefined): boolean =>
			frame.view === inView && sameSinceStart(startOf(frame.comparison), since);
		// Asked to be shown as they are again, meanwhile.
		if (!shows(shown.view, shown.since) && !shows(how.view(), how.since.compare)) return;
		if (shown.sameLayout(frame)) {
			this.waiting =
				putOff === undefined ||
				(shown.view === how.view() && sameSinceStart(shown.since, how.since.compare))
					? undefined
					: { viewer: shown, doing: putOff, tests: true };
			const lookFor = document.activeElement?.closest('[data-look-for]') ?? null;
			await places.keepingPlace(() => {
				shown.applyFrame(read);
			});
			// What to look for, removed while it had the keyboard: what is left of the section takes it.
			if (lookFor?.isConnected === false && focusLost()) {
				const anchor = lookFor.getAttribute('data-look-for') ?? '';
				const left =
					document.getElementById(`${anchor}-summary`) ??
					document.getElementById(`${anchor}-heading`);
				left?.focus({ preventScroll: true });
			}
			return;
		}
		// A same-version regroup draws every file again. It waits while the
		// reviewer is taking lines, whose numbers would be replaced under them,
		// and while they type a comment among the lines, whose box would be too.
		// The old snapshot still accepts a comment on those lines.
		const doing = inLines();
		if (doing !== undefined) {
			this.waiting = { viewer: shown, doing, tests: switching };
			return;
		}
		this.waiting = undefined;

		// A move under way is where the reader is going: keep that place.
		mover.settle();
		const active = document.activeElement;
		const focused = partAtElement(shown, active);
		const heading = active?.closest('section.group')?.querySelector('h2')?.id;
		const held = shows(shown.view, shown.since) ? undefined : heldFocus(shown, active);
		const keeping = places.placeToKeep(shown);
		let atTop = keeping === undefined && window.scrollY === 0;
		/** The line the reader is in, so its new part is found by what it holds. */
		const inView = (element: HTMLElement): ReturnType<typeof lineInView> =>
			lineInView(
				element,
				Math.max(
					how.stickyTop(),
					element.querySelector('header')?.getBoundingClientRect().bottom ?? 0
				),
				window.innerHeight
			);
		const anchor = atTop || keeping !== undefined ? undefined : places.viewportPart(shown);
		let before = keeping?.part ?? partAtElement(shown, anchor);
		let top = keeping?.top ?? anchor?.getBoundingClientRect().top;
		// The line the reader was in, so its new part is found by what it holds: a
		// regroup can move a file's lines into another part of it, as a reading order does.
		let seen = anchor === undefined ? null : inView(anchor);
		// What else is on the screen, and the heading of the group the reader is in, as they are now.
		const onScreen =
			anchor === undefined
				? []
				: places.partsOnScreen().flatMap((element) => {
						const part = partAtElement(shown, element);
						return part === undefined ? [] : [{ element, part }];
					});
		const groupAnchor = before === undefined ? undefined : shown.groupOfPart(before.index)?.anchor;
		const headingTop =
			groupAnchor === undefined
				? undefined
				: document.getElementById(`${groupAnchor}-heading`)?.getBoundingClientRect().top;
		const changingRange = !sameSinceStart(shown.since, startOf(frame.comparison)) && !how.byFile();
		// Leave room for a taller sticky file header in the other range.
		// The first row can be partially hidden even before switching.
		if (changingRange && anchor !== undefined) {
			const inset = places.scrollPadding();
			const middle = (inset.top + window.innerHeight - inset.bottom) / 2;
			const central = lineInView(anchor, middle, window.innerHeight - inset.bottom);
			if (central?.side === 'new') seen = central;
		}
		const row =
			changingRange && anchor !== undefined && seen?.side === 'new'
				? bookmarkedRow(anchor, seen)
				: null;
		const line =
			row !== null && seen !== null
				? { number: seen.line, top: row.getBoundingClientRect().top }
				: undefined;
		this.refreshed = { initial, read };
		const next = how.viewer();
		if (next === undefined) return;
		/** Whether a regroup keeps a part in its group, as it does a file unless it puts tests apart or back. */
		const staysInGroup = (part: PartState): boolean => {
			const at = next.nearestPart(part);
			return (
				at !== undefined && shown.groupOfPart(part.index)?.anchor === next.groupOfPart(at)?.anchor
			);
		};
		// With tests shown another way, a part that goes to another group, as a test put apart,
		// is not where the reader stays, unless the keyboard is in it: the first on the screen
		// that stays in its group is, or else the heading of the group they were in, so they
		// stay among what they were reading. Where neither is, as when tests go back and their
		// group with them, the part is followed, as a file an agent sorts again is.
		let keptHeading: { readonly id: string; readonly top: number } | undefined;
		if (
			keeping === undefined &&
			before !== undefined &&
			next.view !== shown.view &&
			focused !== before &&
			(held?.kind !== 'part' || held.part !== before) &&
			!staysInGroup(before)
		) {
			const stays = onScreen.find(({ part }) => staysInGroup(part));
			if (stays !== undefined) {
				before = stays.part;
				top = stays.element.getBoundingClientRect().top;
				seen = inView(stays.element);
			} else if (
				groupAnchor !== undefined &&
				headingTop !== undefined &&
				next.groups.some((group) => group.anchor === groupAnchor)
			) {
				keptHeading = { id: `${groupAnchor}-heading`, top: headingTop };
				before = undefined;
				top = undefined;
				seen = null;
			}
		}
		let returning = false;
		if (changingRange) {
			const scope = `${shown.id}:${String(shown.version)}`;
			if (scope !== this.#positionVersion) {
				this.#positions.clear();
				this.#positionVersion = scope;
			}
			const range = (v: Viewer) => (v.since === undefined ? 'whole' : sinceStartText(v.since));
			if (before !== undefined && top !== undefined) {
				this.#positions.set(range(shown), {
					key: before.key,
					top,
					open: before.open,
					large: before.showLarge
				});
			} else if (atTop) this.#positions.delete(range(shown));
			const saved = this.#positions.get(range(next));
			const previous =
				saved === undefined
					? undefined
					: next.parts.find((p) => p.key === saved.key && next.shows(p.index));
			if (previous !== undefined && saved !== undefined) {
				before = previous;
				before.open = saved.open;
				before.showLarge = saved.large;
				top = saved.top;
				seen = null;
				atTop = false;
				returning = true;
			} else if (seen?.side === 'old') {
				// Old-side line numbers refer to different snapshots in different ranges.
				seen = null;
			}
		}
		let anchorAt = before === undefined ? undefined : next.nearestPart(before);
		if (before !== undefined && seen !== null) {
			const files = next.parts.filter((p) => p.part.path === before.part.path);
			if (files.length > 1) {
				const home = await linesHome(next, files, seen, () => how.viewer() === next);
				if (how.viewer() !== next) return;
				if (home !== undefined && isOwnChange(home)) anchorAt = home.part.index;
			}
		}
		let focusAt =
			focused === undefined || focused === before ? anchorAt : next.nearestPart(focused);
		// With tests shown another way, the part that has the same box, or draws the same line.
		if (held?.kind === 'part') {
			focusAt = next.nearestPart(held.part);
			if (held.line !== null) {
				const files = next.parts.filter((p) => p.part.path === held.part.part.path);
				const home = await linesHome(next, files, held.line, () => how.viewer() === next);
				if (how.viewer() !== next) return;
				focusAt = home?.part.index ?? focusAt;
			}
		}
		const destination = anchorAt === undefined ? undefined : next.parts[anchorAt];
		let waitingForHeight = false;
		if (before !== undefined && destination?.part.path === before.part.path) {
			destination.open = before.open;
			destination.showLarge = before.showLarge;
			if (top !== undefined) {
				// A large part's placeholder cannot hold a deep offset at all.
				waitingForHeight = top < 0 && before.showLarge && destination.open;
				void places.restorePlace(
					next,
					destination,
					top,
					!returning && keeping?.atTop === true,
					returning ? undefined : line
				);
			}
		}
		if (changingRange && destination?.part.path !== before?.part.path) {
			// The file is absent. Start at a nearby file, never at an unrelated deep offset.
			if (destination !== undefined) {
				top = places.scrollPadding().top;
				void places.restorePlace(next, destination, top, true);
			} else atTop = true;
		}
		if (anchorAt !== undefined) next.drawUpTo(anchorAt);
		if (focusAt !== undefined) next.drawUpTo(focusAt);
		await tick();
		if (how.viewer() !== next) return;
		const anchorNow = anchorAt === undefined ? null : document.getElementById(`part-${anchorAt}`);
		const keptHeadingNow =
			keptHeading === undefined ? null : document.getElementById(keptHeading.id);
		if (atTop) {
			window.scrollTo(0, 0);
		} else if (keptHeading !== undefined && keptHeadingNow !== null) {
			window.scrollBy(0, keptHeadingNow.getBoundingClientRect().top - keptHeading.top);
		} else if (anchorNow !== null && top !== undefined && !waitingForHeight) {
			// A neighbouring file gives focus somewhere to go when the old one is
			// gone. Its contents cannot stand in for the old viewport offset.
			if (destination?.part.path === before?.part.path) {
				if (!returning && keeping?.atTop === true) {
					// As the move that kept it there, so the bar draws in when this alone goes down past it.
					const below = top - places.scrollPadding().top;
					mover.follow(() => places.keptPlaceTop(anchorNow, below));
				} else {
					window.scrollBy(0, anchorNow.getBoundingClientRect().top - top);
				}
			}
		}
		if (focusLost() && (focused !== undefined || heading !== undefined || held !== undefined)) {
			const headingNow = heading === undefined ? null : document.getElementById(heading);
			const target =
				(held === undefined
					? focused === undefined
						? headingNow
						: null
					: focusNow(shown, next, held, focusAt)) ??
				(held?.kind === 'part' && held.control === 'tick'
					? null
					: focusAt === undefined
						? null
						: document.getElementById(`part-${focusAt}-toggle`)) ??
				document.getElementById(DELVE_TITLE);
			target?.focus({ preventScroll: true });
		}
		const compared = !sameSinceStart(next.since, shown.since);
		if (next.view === shown.view && !compared) return;
		// This regroup decides where the reader is: an earlier one's check, still waiting, does not.
		this.#onScreenChecks += 1;
		if (compared) next.announcement = describeSinceShown(next);
		else {
			next.announcement = [describeTestsShown(next), prefs.notRemembered]
				.filter((w) => w !== '')
				.join(' ');
			prefs.notRemembered = '';
		}
		// The keyboard outside the diff says nothing of where the reader is: what is on the screen does.
		if (!how.byFile() && (held === undefined || held.kind === 'outline')) {
			void this.#forgetUnlessOnScreen(next, anchorAt);
		}
	}

	/**
	 * Forgets where the page has the reader, so what the reading line crosses
	 * says it, unless that is on the screen once drawn again. With nothing kept
	 * on the screen, as at the top of the page, a part is looked for once the
	 * diff has settled: while it is still being laid out, a part below the
	 * screen can look to be on it. Nothing is forgotten when the reader moves
	 * to another file or another regroup that decides it comes meanwhile; one
	 * that does not, as the agent's in the same view, is followed to its viewer
	 * while it has the reader in the same file.
	 */
	async #forgetUnlessOnScreen(shown: Viewer, kept: PartIndex | undefined): Promise<void> {
		const how = this.#how;
		const check = this.#onScreenChecks;
		let current = shown;
		const here = shown.here();
		if (here?.kind === 'part' && kept === undefined) {
			const path = shown.parts[here.at]?.part.path;
			let at = here.at;
			const diff = document.querySelector('main.content') ?? document.body;
			const until = await keepInPlace({
				keeping: () => {
					const viewer = how.viewer();
					if (this.#onScreenChecks !== check || viewer === undefined) return false;
					if (viewer !== current) {
						const moved = viewer.here();
						if (moved?.kind !== 'part' || viewer.parts[moved.at]?.part.path !== path) {
							return false;
						}
						current = viewer;
						at = moved.at;
					}
					const now = current.here();
					return now?.kind === 'part' && now.at === at;
				},
				place: () => false,
				waiting: () =>
					diff.querySelector(BUSY_NOT_DECLARATIONS) !== null ||
					current.parts.some(
						(p) => p.open && p.near && (p.lines.kind === 'waiting' || p.lines.kind === 'loading')
					),
				onResize: (resized) => {
					const observer = new ResizeObserver(resized);
					observer.observe(diff);
					return () => {
						observer.disconnect();
					};
				},
				// Nothing the reader does ends the wait, as Escape closing the menu would: their
				// own scroll is the reading line's to hear, and a move to another file stops it.
				input: new EventTarget(),
				nextFrame,
				signal: how.pageLeft
			});
			if (until === 'stopped') return;
		}
		if (!this.#hereOnScreen(current, kept)) how.forgetReading();
	}

	/**
	 * Whether what the page has the reader on, a part or a summary, is on the
	 * screen. A part is, while a part is kept on the screen (`kept`), only when
	 * it is that one: a file whose lines a regroup splits has another part there,
	 * and the rest of the page is still being laid out.
	 */
	#hereOnScreen(shown: Viewer, kept: PartIndex | undefined): boolean {
		const here = shown.here();
		if (here === undefined) return false;
		if (here.kind === 'part' && kept !== undefined) return here.at === kept;
		const id =
			here.kind === 'part'
				? `part-${String(here.at)}`
				: here.kind === 'overview'
					? AGENT_OVERVIEW
					: (shown.groups[here.group]?.anchor ?? '');
		const element = document.getElementById(id);
		return element !== null && this.#how.places.onScreen(element);
	}
}
