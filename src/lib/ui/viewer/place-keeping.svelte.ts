/**
 * Keeping the reader's place on a Delve's page: a part scrolled to the top
 * kept there while the diff settles (`keep-in-place.ts`), the diff drawn
 * another way without moving the reader, the part a regroup kept put back at
 * its offset once its lines have come, and going back to a place, the
 * bookmark (`bookmark.ts`) or, after a reload or Back, where the reader was
 * when the page was left, which the page keeps with the tab's history entry
 * through SvelteKit's `snapshot` (`capture`, `restore`). The page gives it
 * the viewer it shows, its mover, what covers the window's top and foot, and
 * how to go to a part.
 *
 * A page loaded again by a reload, or by Back or Forward from another page,
 * goes back to the file and line the reader was on quietly, without taking the
 * keyboard, since the browser's own return to the old offset would land on
 * parts still arriving; the reader's input stops it. A link opens the page at
 * its top, and a page given back its own place, as by Back from the file
 * reader, stays where it is. `tests/browser/reading-place.spec.ts` checks it.
 */

import { tick, untrack } from 'svelte';
import { parsePartIndex, type PartIndex } from '#lib/core/part-index.tiny.ts';
import type { EscapedPath } from '#lib/core/path-bytes.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { shownPath } from '#lib/core/shown-path.tiny.ts';
import {
	bookmarkDestination,
	bookmarkedRow,
	lineInView,
	parsePlaceLeft,
	readBookmark,
	saveBookmark,
	type Bookmark,
	isOwnChange,
	type BookmarkDestination,
	type BookmarkLine,
	type PlaceLeft
} from './bookmark.ts';
import type { LineTarget } from './file-reading.svelte.ts';
import { BUSY_NOT_DECLARATIONS, keepInPlace } from './keep-in-place.ts';
import { cannotReturnWords, restoredOffset, scrollWithin } from './kept-place.ts';
import { boxOf, elementsOf, revealBy, type RevealBlock, type Revealed } from './page-reveal.ts';
import type { Move, PageMover } from './page-mover.ts';
import { keyHolderOf, keyMayScroll, whenReaderMoves } from './reader-input.ts';
import type { Viewer } from './viewer.svelte.ts';
import type { PartState } from './part-state.ts';
import { wholeHunkHidden } from './white-space-notice.ts';

/**
 * Where a part is to be on the screen: `top` pixels down the window, or, kept
 * at the top (`atTop`), `top` less what stays at the top then, worked out
 * again against what stays there as the bar draws in or opens out.
 */
export interface KeptPlace {
	readonly part: PartState;
	readonly top: number;
	readonly atTop?: boolean;
}

/** What the page tells its place keeping. */
export interface PlaceKeepingHow {
	/** The viewer the page shows now, if any. */
	readonly viewer: () => Viewer | undefined;
	/** The Delve the page is of. */
	readonly id: () => ReportId;
	/** Every move the page makes on its own. */
	readonly mover: PageMover;
	/** How much of the window's top is covered, which what the page scrolls to is kept clear of. */
	readonly stickyTop: () => number;
	/** The room the dock takes at the window's foot. */
	readonly dockFoot: () => number;
	/** Whether the page shows every file once, by file. */
	readonly byFile: () => boolean;
	/** Moves to a part, as the page does. */
	readonly goToPart: (
		at: PartIndex,
		open: boolean,
		how: { stillGoing: () => boolean; focus: boolean }
	) => Promise<void>;
	/** Draws a Markdown file as its source before going to its lines. */
	readonly sourceForLines: (path: EscapedPath, stillWanted: () => boolean) => Promise<void>;
	/** Closes the search of `shown`, forgetting where it took the reader from. */
	readonly leaveSearch: (shown: Viewer) => void;
	/** Forgets where the page has the reader, so what the reading line crosses says it. */
	readonly forgetReading: () => void;
	/** Fires when the page is left. */
	readonly pageLeft: AbortSignal;
}

/** The part an element of the page is in, if any. */
export function partAtElement(
	shown: Viewer,
	element: Element | null | undefined
): PartState | undefined {
	const part = element?.closest('article.part');
	if (part === null || part === undefined) return undefined;
	const index = parsePartIndex(Number(part.id.replace(/^part-/, '')));
	return index.ok ? shown.parts[index.value] : undefined;
}

/** The browser's next frame. */
export function nextFrame(): Promise<void> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => {
			resolve();
		});
	});
}

/** Whether an element is between what covers the window's top and its foot, `padding`. */
function isWithin(element: HTMLElement, padding: { top: number; bottom: number }): boolean {
	const box = element.getBoundingClientRect();
	return box.bottom > padding.top && box.top < window.innerHeight - padding.bottom;
}

export class PlaceKeeping {
	readonly #how: PlaceKeepingHow;
	/** The bookmark of the Delve shown, if any. */
	bookmark = $state.raw<Bookmark>();
	/** What the bookmark's keys and menu items came to, said over the page. */
	bookmarkMessage = $state('');
	/** The line the page goes to, drawn marked while it does. */
	lineTarget = $state.raw<LineTarget>();
	/** Where the page was left, to go back to once the Delve is drawn. */
	placeToRestore = $state.raw<Bookmark>();
	/** That place while the page is going back to it, which is still where the reader is. */
	#placeReturning: Bookmark | undefined;
	/**
	 * A return to a place under way, which reader input or another return stops:
	 * with the part and offset a regroup is keeping, which a regroup that comes
	 * before it is done keeps in turn, since the page is not settled enough yet
	 * to measure.
	 */
	#viewportRestore: { viewer: Viewer; stop: () => void; place?: KeptPlace } | undefined;
	/** What is kept at the top of the screen while the diff settles, if anything: stopped by the next. */
	#keptAtTop:
		| { readonly viewer: Viewer; readonly element: HTMLElement; readonly stop: AbortController }
		| undefined;
	/** This page, told apart from every other, in this document or one before it in the tab: by chance, since journeys fix the clock. */
	readonly #thisPage = crypto.getRandomValues(new Uint32Array(4)).join('-');

	constructor(how: PlaceKeepingHow) {
		this.#how = how;
	}

	/** Stops a return to a place under way. */
	stopRestoring = (): void => {
		this.#viewportRestore?.stop();
	};

	/** Stops a return to a place under way on `shown`, as when it is no longer shown. */
	stopRestoringOn(shown: Viewer | undefined): void {
		if (this.#viewportRestore?.viewer === shown) this.#viewportRestore?.stop();
	}

	/**
	 * Where a regroup of `shown` is to keep a part: the place a return under way
	 * is keeping, else the part kept at the top, if any.
	 */
	placeToKeep(shown: Viewer): KeptPlace | undefined {
		return this.#viewportRestore?.viewer === shown
			? this.#viewportRestore.place
			: this.#placeKeptAtTop(shown);
	}

	/** Whether an element is on the screen, between what covers the window's top and its foot. */
	onScreen = (element: HTMLElement): boolean => isWithin(element, this.scrollPadding());

	/** The part the reader is in: the one they are on when it is on the screen, else the first on it. */
	viewportPart(shown: Viewer | undefined): HTMLElement | undefined {
		// What covers the window's ends is read once, not for each part.
		const padding = this.scrollPadding();
		const current = shown?.current;
		const reading =
			current === undefined ? null : document.getElementById(`part-${String(current)}`);
		if (reading !== null && isWithin(reading, padding)) return reading;
		return [...document.querySelectorAll<HTMLElement>('article.part')].find((part) =>
			isWithin(part, padding)
		);
	}

	/** The parts between what covers the window's top and its foot, from the top. */
	partsOnScreen(): readonly HTMLElement[] {
		const padding = this.scrollPadding();
		const found: HTMLElement[] = [];
		for (const part of document.querySelectorAll<HTMLElement>('article.part')) {
			const box = part.getBoundingClientRect();
			// The parts are drawn in order down the page: none after one below the screen is on it.
			if (box.top >= window.innerHeight - padding.bottom) break;
			if (box.bottom > padding.top) found.push(part);
		}
		return found;
	}

	/**
	 * Changes how the diff is drawn without moving the reader: the part at the
	 * top of the screen (or the one they are on, when it is on the screen) stays
	 * where it was, however much taller or shorter its lines are drawn now.
	 */
	keepingPlace = async (change: () => void): Promise<void> => {
		// A move under way is where the reader is going: keep that place.
		this.#how.mover.settle();
		const atTop = window.scrollY === 0;
		const anchor = atTop ? undefined : this.viewportPart(this.#how.viewer());
		const before = anchor?.getBoundingClientRect().top;
		change();
		await tick();
		if (atTop) {
			window.scrollTo(0, 0);
			return;
		}
		if (anchor === undefined || before === undefined || !anchor.isConnected) return;
		window.scrollBy(0, anchor.getBoundingClientRect().top - before);
	};

	/**
	 * Where the window's scroll puts a part kept at the top `below` pixels under
	 * what stays at the top, as far as the page goes; none once it is gone.
	 */
	keptPlaceTop(element: HTMLElement, below: number): number | undefined {
		if (!element.isConnected) return undefined;
		const to =
			window.scrollY + element.getBoundingClientRect().top - (this.scrollPadding().top + below);
		return scrollWithin(to, document.documentElement.scrollHeight, window.innerHeight);
	}

	/**
	 * Puts the part the reader was in back at its offset once it, and the open
	 * parts near the screen, have their lines: until then their loading
	 * placeholders are shorter than they will be, so an offset kept against them
	 * drifts as those above fill, and the page may be too short to scroll to it
	 * until those below do. A large part's table and its chunk placeholders are
	 * laid out for it. User input and further handovers cancel the restoration
	 * without cancelling the parts' ordinary loads.
	 */
	async restorePlace(
		shown: Viewer,
		part: PartState,
		top: number,
		atTop = false,
		line?: { number: number; top: number }
	): Promise<void> {
		this.#viewportRestore?.stop();
		part.measuring = true;
		const attempt = { stopped: false };
		const stop = (): void => {
			attempt.stopped = true;
			part.measuring = false;
			stopListening();
			if (this.#viewportRestore?.stop === stop) this.#viewportRestore = undefined;
		};
		// A key that scrolls nothing, as Escape closing the menu the regroup came from, moves no one.
		const stopListening = whenReaderMoves(
			window,
			stop,
			(input) =>
				!(input instanceof KeyboardEvent) || keyMayScroll(input.key, keyHolderOf(input.target))
		);
		this.#viewportRestore = { viewer: shown, stop, place: { part, top, atTop } };
		// Kept at the top, it goes as far under what stays at the top as it was, however that changes.
		const below = top - this.scrollPadding().top;
		/**
		 * Puts the part `offset` pixels down the window, or, kept at the top, as
		 * far under what stays at the top as it was (`below`), as the move it was.
		 */
		const putBack = (destination: HTMLElement, offset: number): void => {
			if (!atTop) {
				window.scrollBy(0, destination.getBoundingClientRect().top - offset);
				return;
			}
			// Carried on as the move that kept it there, so the bar draws in once it goes down past it.
			this.#how.mover.follow(() => this.keptPlaceTop(destination, below));
		};
		let keptForNext = false;
		try {
			const filling = (): PartState[] =>
				shown.parts.filter(
					(p) =>
						p.open &&
						!shown.isLarge(p) &&
						(p === part || p.near) &&
						(p.lines.kind === 'waiting' || p.lines.kind === 'loading')
				);
			// Declarations changed that comes at once is waited for, as it moves what is below it.
			await shown.declarationsSoon();
			await tick();
			for (let waiting = filling(); waiting.length > 0; waiting = filling()) {
				await Promise.all(waiting.map((p) => shown.load(p.index)));
				await tick();
				if (attempt.stopped || this.#how.viewer() !== shown) return;
			}
			if (attempt.stopped || this.#how.viewer() !== shown) return;
			const destination = document.getElementById(`part-${part.index}`);
			if (destination === null || !shown.shows(part.index)) return;
			const box = destination.getBoundingClientRect();
			if (box.height === 0) return;
			if (part.open && !shown.isLarge(part) && part.lines.kind !== 'loaded') {
				// Its lines were refused, most often because the sorting moved on
				// again: the regroup that follows keeps this place, which the short
				// notice in their stead cannot show.
				putBack(destination, top);
				keptForNext = true;
				return;
			}
			if (line !== undefined && part.open) {
				// The current side is the same snapshot in both views. A folded-away
				// line falls back to the closest visible change in this file.
				const exact = bookmarkedRow(destination, { side: 'new', line: line.number });
				let nearest = exact;
				if (exact === null) {
					let distance = Infinity;
					for (const marker of destination.querySelectorAll(
						'tr.added [data-reading-line^="new:"], td.cell-added [data-reading-line^="new:"]'
					)) {
						const delta = Math.abs(
							Number(marker.getAttribute('data-reading-line')?.slice(4)) - line.number
						);
						if (delta < distance) {
							distance = delta;
							nearest = marker.closest('tr');
						}
					}
				}
				if (nearest !== null) {
					const header = destination.querySelector('header')?.getBoundingClientRect().height ?? 0;
					const target = Math.max(this.#how.stickyTop() + header, line.top);
					window.scrollBy(0, nearest.getBoundingClientRect().top - target);
					return;
				}
			}
			putBack(destination, restoredOffset(top, box.height, window.innerHeight, part.showLarge));
		} finally {
			if (!keptForNext) stop();
		}
	}

	/**
	 * Keeps what was scrolled to the top of the screen there while the diff
	 * settles (`keep-in-place.ts`). Moved to before the page has its parts' lines
	 * and images, as soon after it opens, it goes only as far as the page then
	 * goes, and the page grows as they come: where it came to rest depended on
	 * how soon they came. Settled once no open part near the screen waits for its
	 * lines, nothing in the diff is busy and the page is as long as it gets; it
	 * also ends when the page scrolls something else to the top, a tick starts
	 * (`stopKeepingAtTop`), or the page is left.
	 */
	async #keepAtTop(element: HTMLElement, move: Move): Promise<void> {
		const shown = this.#how.viewer();
		if (shown === undefined) return;
		this.#keptAtTop?.stop.abort();
		const kept = { viewer: shown, element, stop: new AbortController() };
		this.#keptAtTop = kept;
		const diff = element.closest('.content') ?? document.body;
		/** Where the window's scroll puts it at the top, or where it is when that is under a pixel away. */
		const there = (): number | undefined => {
			if (!element.isConnected) return undefined;
			const to = this.topOf(element);
			return Math.abs(to - window.scrollY) >= 1 ? to : window.scrollY;
		};
		try {
			await keepInPlace({
				keeping: () => this.#how.viewer() === shown && element.isConnected,
				place: () => {
					// While the move eases, its frames follow the element themselves.
					if (move.running) return true;
					const before = window.scrollY;
					// Carried on as the move it is, so the bar draws in once it goes down past it.
					this.#how.mover.follow(there);
					return window.scrollY !== before;
				},
				waiting: () => {
					const fetching = shown.parts.some(
						(p) =>
							p.open &&
							p.near &&
							!shown.isLarge(p) &&
							(p.lines.kind === 'waiting' || p.lines.kind === 'loading')
					);
					const busy = diff.querySelector(BUSY_NOT_DECLARATIONS) !== null;
					// A page too short to put it at the top may still grow while parts after it
					// are drawn or fetch their lines; once they are, it is as long as it gets.
					const last = shown.parts.at(-1);
					const growing =
						(last !== undefined && !shown.drawn(last.index)) ||
						shown.parts.some(
							(p) => p.open && (p.lines.kind === 'waiting' || p.lines.kind === 'loading')
						);
					const short = growing && this.#unclampedTopOf(element) > window.scrollY + 1;
					return fetching || busy || short;
				},
				onResize: (resized) => {
					const observer = new ResizeObserver(resized);
					observer.observe(diff);
					return () => {
						observer.disconnect();
					};
				},
				input: window,
				nextFrame,
				signal: AbortSignal.any([kept.stop.signal, this.#how.pageLeft])
			});
		} finally {
			kept.stop.abort();
			if (this.#keptAtTop === kept) this.#keptAtTop = undefined;
		}
	}

	/**
	 * Where the part kept at the top is to be, for a regroup to keep: where it
	 * goes at the top, not where it may have slipped to meanwhile, as the parts
	 * above it fetched their lines. A group's heading or the overview kept at
	 * the top is in no part, and a regroup may change it, so the regroup
	 * measures where the reader is instead.
	 */
	#placeKeptAtTop(shown: Viewer): KeptPlace | undefined {
		const kept = this.#keptAtTop;
		if (kept === undefined || kept.stop.signal.aborted || kept.viewer !== shown) return undefined;
		const { element } = kept;
		const article = element.closest('article.part');
		const part = partAtElement(shown, article);
		if (article === null || part === undefined || !element.isConnected) return undefined;
		const within = element.getBoundingClientRect().top - article.getBoundingClientRect().top;
		return { part, top: this.#placeAtTop(element) - within, atTop: true };
	}

	/**
	 * Stops keeping anything at the top of the screen. A tick moves the page
	 * itself, putting a part reviewed away and opening one unticked again, and
	 * where the reader stays is then the tick's to keep (`tickTarget`). `r`
	 * moves to its part first, which keeps it at the top; kept on, whether the
	 * part opened again was scrolled back to the top would depend on whether the
	 * tick's answer came before the diff had been still for two frames.
	 */
	stopKeepingAtTop(): void {
		this.#keptAtTop?.stop.abort();
	}

	/**
	 * Scrolls an element to the top of the screen, as far as the page goes, below
	 * the bar, and the search when it is open, and keeps it there while the diff
	 * settles (`#keepAtTop`).
	 */
	scrollToTop = (element: HTMLElement): void => {
		const move = this.#how.mover.move(() =>
			element.isConnected ? this.topOf(element) : undefined
		);
		void this.#keepAtTop(element, move);
	};

	/**
	 * Where the window's scroll puts an element at the top of the screen, as far
	 * as the page goes: below its margin, the bar and the search when it is open,
	 * which stay at the top of the screen and would otherwise be drawn over it,
	 * and its part's sticky header when it is inside a part.
	 */
	topOf(element: HTMLElement): number {
		return scrollWithin(
			this.#unclampedTopOf(element),
			document.documentElement.scrollHeight,
			window.innerHeight
		);
	}

	/** Where the window's scroll would put an element at the top of the screen, were the page long enough. */
	#unclampedTopOf(element: HTMLElement): number {
		return Math.max(
			0,
			window.scrollY + element.getBoundingClientRect().top - this.#placeAtTop(element)
		);
	}

	/**
	 * Brings what is shown into view as a move the page makes on its own
	 * (`page-reveal.ts`): told to the bar's fold as it starts, so it draws in
	 * when the move goes down, and worked out each frame against the room as
	 * it is then, under the bar at the height it has, the search and the dock.
	 * Where it is in view already, or gone, no move is made, and none under way
	 * is stopped. A key that cannot scroll the page puts it there at once rather
	 * than stopping it partway, so typing straight after leaves it in view.
	 */
	reveal = (shown: Revealed, block: RevealBlock = 'nearest'): void => {
		const target = (): number | undefined => this.revealTarget(shown, block);
		const now = target();
		if (now === undefined || now === window.scrollY) return;
		this.#how.mover.move(target, { stillKeysFinish: true });
	};

	/**
	 * Where the window's scroll brings what is shown into view (`reveal`), as
	 * far as the page goes: within the room the page's scroll padding keeps,
	 * and the visual viewport, which an on-screen keyboard makes shorter or
	 * moves, past the elements' own scroll margins (the first's at the top, the
	 * last's at the foot). Several elements taller together than the room show
	 * their start. Undefined once they are gone.
	 */
	revealTarget(shown: Revealed, block: RevealBlock = 'nearest'): number | undefined {
		const elements = elementsOf(shown).filter((element) => element.isConnected);
		const first = elements[0];
		const last = elements[elements.length - 1];
		if (first === undefined || last === undefined) return undefined;
		const padding = this.scrollPadding();
		const visual = window.visualViewport;
		const foot = window.innerHeight - padding.bottom;
		const top =
			Math.max(padding.top, visual?.offsetTop ?? 0) +
			(parseFloat(getComputedStyle(first).scrollMarginTop) || 0);
		const bottom =
			(visual === null ? foot : Math.min(foot, visual.offsetTop + visual.height)) -
			(parseFloat(getComputedStyle(last).scrollMarginBottom) || 0);
		const box = boxOf(elements);
		const together = elements.length > 1 && box.bottom - box.top > bottom - top;
		const by = revealBy(box, top, bottom, together ? 'start' : block);
		return scrollWithin(
			window.scrollY + by,
			document.documentElement.scrollHeight,
			window.innerHeight
		);
	}

	/**
	 * How far down the window an element is at the top of the screen: below its
	 * margin, the bar, the search when it is open and its part's sticky header.
	 */
	#placeAtTop(element: HTMLElement): number {
		const part = element.closest('article.part');
		const header = part === element ? null : part?.querySelector('header');
		const clearance = header?.getBoundingClientRect().height ?? 0;
		const margin = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
		return margin + this.scrollPadding().top + clearance;
	}

	/**
	 * The page's scroll padding, which a scroll to an element keeps clear: at
	 * the top the bar and the search when it is open, at the bottom the draft
	 * review pinned there.
	 */
	scrollPadding(): { top: number; bottom: number } {
		const style = getComputedStyle(document.documentElement);
		return { top: this.#how.stickyTop(), bottom: parseFloat(style.scrollPaddingBottom) || 0 };
	}

	/** Reads the bookmark of the Delve `id`, as a Delve is shown, and says nothing of the last. */
	showBookmarkOf(id: ReportId | undefined): void {
		this.bookmark = id === undefined ? undefined : readBookmark(id);
		this.bookmarkMessage = '';
	}

	/**
	 * Where the reader is, to keep with the tab's history entry (SvelteKit's
	 * `snapshot`): the place the page is going back to, or the file and line
	 * at the top of the screen; nothing at the page's top or by file.
	 */
	capture(): PlaceLeft | null {
		const shown = this.#how.viewer();
		if (shown === undefined) return null;
		const place =
			this.#placeReturning ??
			this.placeToRestore ??
			(this.#how.byFile() || window.scrollY < 1 ? undefined : this.#placeOnScreen(shown));
		return place === undefined ? null : { report: shown.id, page: this.#thisPage, place };
	}

	/**
	 * Takes the place kept with the history entry, to go back to once the
	 * Delve is drawn; never one this page kept itself, which was never left.
	 */
	restore(value: unknown): void {
		const saved = parsePlaceLeft(value);
		if (saved === undefined || saved.page === this.#thisPage || saved.report !== this.#how.id())
			return;
		this.placeToRestore = saved.place;
	}

	/** Goes back to the place the page was left at, once there is a viewer to go back in. */
	returnToPlaceLeft(): void {
		const place = this.placeToRestore;
		if (this.#how.viewer() === undefined || place === undefined) return;
		this.placeToRestore = undefined;
		untrack(() => void this.#returnTo(place, 'restoring'));
	}

	/**
	 * The file and line at the top of what the reader sees: the first line of
	 * code below the bar and its file's header, or a file's start when none
	 * shows. Nothing when no file of By section is on the screen.
	 */
	#placeOnScreen(shown: Viewer): Bookmark | undefined {
		const top = this.#how.stickyTop();
		const bottom = window.innerHeight - this.#how.dockFoot();
		let element: HTMLElement | undefined;
		let line: BookmarkLine | null = null;
		for (const visible of document.querySelectorAll<HTMLElement>('article.part')) {
			const box = visible.getBoundingClientRect();
			if (box.bottom <= top || box.top >= bottom) continue;
			const headerBottom = visible.querySelector('header')?.getBoundingClientRect().bottom ?? top;
			const row = lineInView(visible, Math.max(top, box.top, headerBottom), bottom);
			element ??= visible;
			if (row === null) continue;
			line = row;
			element = visible;
			break;
		}
		const part = partAtElement(shown, element);
		if (part === undefined) return undefined;
		return {
			path: part.part.path,
			group: part.part.group,
			step: part.part.step,
			version: shown.version,
			line,
			open: part.open
		};
	}

	markReadingPlace = (): void => {
		const shown = this.#how.viewer();
		if (shown === undefined) return;
		const place = this.#placeOnScreen(shown);
		if (place === undefined) {
			this.bookmarkMessage = 'Move to a file in By section to bookmark your place.';
			return;
		}
		const { line } = place;
		this.bookmark = place;
		saveBookmark(shown.id, place);
		const name = shownPath(place.path);
		if (line === null) {
			this.bookmarkMessage = `Bookmarked the start of ${name}. No code line was visible.`;
			return;
		}
		const said = `Bookmarked ${name}, line ${String(line.line)}. Shift+B returns to it.`;
		this.bookmarkMessage = said;
		// Said until the reader goes on: there is nothing to do about it.
		whenReaderMoves(window, () => {
			if (this.bookmarkMessage === said) this.bookmarkMessage = '';
		});
	};

	returnToBookmark = async (): Promise<void> => {
		if (this.#how.viewer() === undefined) return;
		if (this.bookmark === undefined) {
			this.bookmarkMessage = 'Use Bookmark this spot to save your place first.';
			return;
		}
		await this.#returnTo(this.bookmark, 'bookmark');
	};

	/**
	 * Goes back to a place: to the bookmark, said and with the keyboard on its
	 * line; or, `restoring`, to where the reader was when the page was left
	 * (`capture`), quietly, the keyboard left where it is, and only as far
	 * as the page still has it: no filter is changed and nothing is said when
	 * it cannot. Either waits for the lines it needs and keeps the line at the
	 * top while the parts around it fill (`scrollToTop`), and stops at the
	 * reader's own input.
	 */
	async #returnTo(place: Bookmark, how: 'bookmark' | 'restoring'): Promise<void> {
		const shown = this.#how.viewer();
		if (shown === undefined) return;
		const restoring = how === 'restoring';
		const say = (words: string): void => {
			if (!restoring) this.bookmarkMessage = words;
		};

		const at = shown.partOf(place.group, place.path, place.step);
		const same = at === undefined ? undefined : shown.parts[at];
		const files = shown.parts.filter((part) => part.part.path === place.path);
		const name = shownPath(place.path);
		const fallback =
			(same !== undefined && shown.shows(same.index) ? same : undefined) ??
			files.find((part) => shown.shows(part.index));
		if (fallback === undefined) {
			say(cannotReturnWords(name, files.length > 0));
			return;
		}

		this.#viewportRestore?.stop();
		let measuring: PartState | undefined;
		const stop = (): void => {
			stopListening();
			if (this.#viewportRestore?.stop === stop) {
				if (measuring !== undefined) measuring.measuring = false;
				this.lineTarget = undefined;
				this.#viewportRestore = undefined;
			}
			if (this.#placeReturning === place) this.#placeReturning = undefined;
		};
		// Stopped by the reader before it is there, a place coming back leaves the page
		// where it has the reader, so the outline marks what is on the screen.
		const { current, atSummary } = shown;
		const stopListening = whenReaderMoves(window, () => {
			if (restoring && this.#viewportRestore?.stop === stop) {
				shown.current = current;
				shown.atSummary = atSummary;
				if (shown.here() === undefined) this.#how.forgetReading();
			}
			stop();
		});
		this.#viewportRestore = { viewer: shown, stop };
		if (restoring) this.#placeReturning = place;
		const stillReturning = (): boolean =>
			this.#viewportRestore?.stop === stop && this.#how.viewer() === shown;
		try {
			const line = shown.version === place.version ? place.line : null;
			let destination: BookmarkDestination | undefined;
			if (line !== null) {
				const candidates =
					same === undefined ? files : [same, ...files.filter((part) => part !== same)];
				for (const part of candidates) {
					await shown.load(part.index);
					if (!stillReturning()) return;
					const found = bookmarkDestination(part, line);
					if (
						found !== undefined &&
						(destination === undefined || found.priority > destination.priority)
					) {
						destination = found;
					}
					if (isOwnChange(destination)) break;
				}
			}
			const part = destination?.part ?? fallback;
			// A bookmark goes to its line; a place coming back quietly leaves the way Markdown is drawn.
			if (!restoring && destination !== undefined)
				await this.#how.sourceForLines(place.path, stillReturning);
			if (!stillReturning()) return;
			if (!shown.shows(part.index)) {
				say(`The filters hide the bookmarked line in ${name}. Show everything to return to it.`);
				return;
			}

			// Returning is a new destination. Closing search here leaves its former place behind.
			this.#how.leaveSearch(shown);
			say('');
			if (shown.version !== place.version) {
				say(`This diff has a newer or different version. Showing the start of ${name}.`);
			} else if (line !== null && destination === undefined) {
				say(`The bookmarked line is unavailable. Showing the start of ${name}.`);
			}
			if (destination !== undefined) {
				measuring = part;
				part.showLarge = true;
				part.measuring = true;
			}
			await this.#how.goToPart(part.index, destination !== undefined || place.open, {
				stillGoing: () => !restoring || stillReturning(),
				focus: !restoring
			});
			if (line === null || destination === undefined || !stillReturning()) return;

			const block = destination.block;
			if (block.kind === 'hidden')
				await shown.openBookmarkContext(part.index, destination.index, line);
			if (!stillReturning() || !shown.shows(part.index)) return;
			if (block.kind === 'elsewhere') block.shown = true;
			if (block.kind === 'hunk' && wholeHunkHidden(shown.drawnLines(block)) !== undefined) {
				block.showWhiteSpace = true;
			}
			this.lineTarget = { part, line };
			await tick();
			await tick();
			if (!stillReturning() || !shown.shows(part.index)) return;
			const element = document.getElementById(`part-${String(part.index)}`);
			const row = element === null ? null : bookmarkedRow(element, line);
			if (row === null) {
				say(`The bookmarked line is unavailable. Showing the start of ${name}.`);
				if (element !== null) this.scrollToTop(element);
				return;
			}
			if (!restoring) {
				row.tabIndex = -1;
				row.focus({ preventScroll: true });
			}
			this.scrollToTop(row);
			if (!restoring) shown.announcement = `Returned to ${name}, line ${String(line.line)}.`;
		} finally {
			stop();
		}
	}
}
