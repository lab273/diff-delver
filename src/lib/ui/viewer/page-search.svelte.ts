/**
 * Searching the diff from a Delve's page: opening the search and closing it,
 * with the keyboard going back where it was; moving from match to match, one
 * move after another so a quick Enter is never lost, each match held in the
 * middle of the screen while what is above it settles; and putting the
 * reader back where they were before the search first moved them. What is
 * searched, and what is found, is `search.svelte.ts`'s. The page gives it
 * the viewer it shows, how it shows the diff, its settings, its mover and
 * what covers the window's top and foot.
 */

import { tick } from 'svelte';
import type { EscapedPath } from '#lib/core/path-bytes.ts';
import { DELVE_TITLE } from './bar-ids.ts';
import { keepInPlace } from './keep-in-place.ts';
import type { PageMover } from './page-mover.ts';
import type { PageSettings } from './page-settings.svelte.ts';
import { nextFrame } from './place-keeping.svelte.ts';
import type { CurrentMatch, SearchScope } from './search.svelte.ts';
import type { Viewer } from './viewer.svelte.ts';

/** The id of the search's box. */
export const SEARCH_INPUT = 'search-input';

/** Where the reader is: the part at the top of the screen, how far down it is, and the window's scroll. */
export interface ReaderPlace {
	readonly anchor: string;
	readonly top: number;
	readonly y: number;
}

/**
 * Where the reader is: the first part `accepts` takes that is below what
 * covers the window's top (`stickyTop`), and how far down it is.
 */
export function readerPlace(
	stickyTop: number,
	accepts: (element: HTMLElement) => boolean = () => true
): ReaderPlace {
	const parts = [...document.querySelectorAll<HTMLElement>('article.part')];
	const anchor = parts.find((p) => p.getBoundingClientRect().bottom > stickyTop && accepts(p));
	return {
		anchor: anchor?.id ?? '',
		top: anchor?.getBoundingClientRect().top ?? 0,
		y: window.scrollY
	};
}

/** Where focus goes back to from the search: what had it, or, when that is in a dock the
 * search put away, the dock's toggle, since a hidden control takes no focus. */
function placeToGoBack(back: HTMLElement | null): HTMLElement | null {
	if (back?.isConnected !== true) return null;
	if (back.checkVisibility()) return back;
	const toggle = back.closest('[data-overall-review]')?.querySelector('[aria-expanded]');
	return toggle instanceof HTMLElement ? toggle : null;
}

/** What the page tells its search. */
export interface PageSearchHow {
	/** The viewer the page shows now, if any. */
	readonly viewer: () => Viewer | undefined;
	/** Whether the page shows every file once, by file. */
	readonly byFile: () => boolean;
	/** Shows every file once, or the sections, and keeps it in the address. */
	readonly setByFile: (files: boolean) => void;
	/** Whether the dock is under the bars at the top, as on a narrow window. */
	readonly dockAtTop: () => boolean;
	readonly settings: PageSettings;
	/** How much of the window's top is covered, which what the page scrolls to is kept clear of. */
	readonly stickyTop: () => number;
	/** The room the dock takes at the window's foot. */
	readonly dockFoot: () => number;
	/** Every move the page makes on its own. */
	readonly mover: PageMover;
	/** Where the window's scroll puts an element at the top of the screen. */
	readonly topOf: (element: HTMLElement) => number;
	/** Draws a Markdown file as its source before going to its lines. */
	readonly sourceForLines: (path: EscapedPath, stillWanted: () => boolean) => Promise<void>;
	/** Fires when the page is left. */
	readonly pageLeft: AbortSignal;
}

export class PageSearch {
	readonly #how: PageSearchHow;
	/** What had focus when the search was opened, to go back to when it closes. */
	#openedFrom: HTMLElement | null = null;
	/** Where the reader was before the search first moved them, to put them back. */
	#before: (ReaderPlace & { readonly byFile: boolean }) | undefined;
	/** Moving to a match is under way: the search says it is busy. */
	moving = $state(false);
	/** Moves under way and asked for, one after another, so a quick Enter is never lost. */
	#moves: Promise<void> = Promise.resolve();
	#movesAsked = 0;

	constructor(how: PageSearchHow) {
		this.#how = how;
	}

	/**
	 * A newer version keeps the search open, with what is in the box, searched
	 * again; where it moved the reader was in the older one, so is forgotten.
	 */
	newViewer(shown: Viewer): void {
		this.#before = undefined;
		// What had focus when it opened was drawn for the older version, and is gone.
		if (this.#openedFrom?.isConnected !== true) this.#openedFrom = null;
		if (shown.search.open && shown.search.text !== '') void shown.search.search();
	}

	/** Closes the search of `shown`, forgetting where it took the reader from. */
	leave(shown: Viewer): void {
		shown.search.close();
		this.#before = undefined;
		this.#openedFrom = null;
	}

	open = async (): Promise<void> => {
		const viewer = this.#how.viewer();
		if (viewer === undefined) return;
		const active = document.activeElement;
		// Where focus goes back to when the search closes: what had it when the search
		// opened, or, when that went with an older version, what has it now.
		if (!viewer.search.open || (this.#openedFrom === null && active?.id !== SEARCH_INPUT)) {
			this.#openedFrom = active instanceof HTMLElement && active !== document.body ? active : null;
			viewer.search.open = true;
		}
		// On a narrow window the dock's body opens down over the page, where the search is
		// drawn: it is put away for now, and whether it is open for the next Delve is left
		// as it was remembered.
		const prefs = this.#how.settings;
		if (this.#how.dockAtTop() && prefs.settings.overallReviewOpen) {
			prefs.apply({ name: 'overall-review-open', value: false });
		}
		await tick();
		const input = document.getElementById(SEARCH_INPUT);
		if (input instanceof HTMLInputElement) {
			input.focus();
			input.select();
		}
	};

	/** Puts the reader back where they were before the search moved them, in the view they were in. */
	async #putReaderBack(): Promise<void> {
		const place = this.#before;
		this.#before = undefined;
		if (place === undefined) return;
		if (place.byFile !== this.#how.byFile()) this.#how.setByFile(place.byFile);
		await tick();
		const anchor = place.anchor === '' ? null : document.getElementById(place.anchor);
		this.#how.mover.move(() =>
			anchor?.isConnected === true
				? window.scrollY + anchor.getBoundingClientRect().top - place.top
				: place.y
		);
	}

	close = async (): Promise<void> => {
		const viewer = this.#how.viewer();
		if (viewer === undefined) return;
		viewer.search.close();
		await this.#putReaderBack();
		const back = this.#openedFrom;
		this.#openedFrom = null;
		(placeToGoBack(back) ?? document.getElementById(DELVE_TITLE))?.focus({
			preventScroll: true
		});
	};

	typed = async (text: string): Promise<void> => {
		const viewer = this.#how.viewer();
		if (viewer === undefined) return;
		if (text !== '') {
			viewer.search.typed(text);
			return;
		}
		viewer.search.text = '';
		await viewer.search.search();
		await this.#putReaderBack();
	};

	/**
	 * Scrolls the current match to the middle of the screen once it is drawn,
	 * and keeps it there while what is above it settles: parts coming near the
	 * screen are laid out and their lines come, which moves everything below.
	 * Nothing, once a newer version's viewer has replaced the one moved in.
	 */
	async #showMatch(shown: Viewer, match: CurrentMatch): Promise<void> {
		const how = this.#how;
		if (how.viewer() !== shown) return;
		// The search has the part's lines already: one turn draws them, and another
		// the chunk of a long hunk that holds the match.
		await tick();
		await tick();
		if (how.viewer() !== shown || !shown.search.open) return;
		const element =
			match.place.kind === 'path'
				? document.getElementById(`part-${String(match.at)}-name`)
				: document.querySelector<HTMLElement>(`#part-${String(match.at)} [data-current-match]`);
		if (element === null) {
			// Never silently: the search box says so, the part at least is shown, and
			// the error is seen.
			console.error(`The match moved to in part ${String(match.at)} was not drawn.`);
			shown.search.notShown(match);
			const part = document.getElementById(`part-${String(match.at)}`);
			if (part !== null) how.mover.move(() => (part.isConnected ? how.topOf(part) : undefined));
			return;
		}
		const part = element.closest('article.part');
		const header = part?.querySelector('header');
		const searchBar = document.querySelector('[role="search"]');
		/** Where the window's scroll puts the match in the middle, or nowhere new. */
		const middleOf = (): number | undefined => {
			if (!element.isConnected) return undefined;
			const box = element.getBoundingClientRect();
			const head = header?.getBoundingClientRect();
			const pathMatch = match.place.kind === 'path';
			const top = how.stickyTop() + (pathMatch ? 0 : (head?.height ?? 0));
			const bottom = window.innerHeight - how.dockFoot();
			const middle = Math.max(top + box.height / 2, (top + bottom) / 2);
			// A sticky path's place in the document is the start of its article.
			const matchTop =
				pathMatch && head !== undefined && part !== null
					? part.getBoundingClientRect().top + box.top - head.top
					: box.top;
			const distance = matchTop + box.height / 2 - middle;
			return Math.abs(distance) >= 1 ? window.scrollY + distance : window.scrollY;
		};
		const move = how.mover.move(middleOf);
		// Centred again while what is above it settles (`keep-in-place.ts`), until
		// no part above still fetches its lines, or the reader moves on: by their
		// own input or to another part, as with j or k.
		const diff = element.closest('.content') ?? document.body;
		await keepInPlace({
			keeping: () =>
				element.isConnected &&
				this.#movesAsked <= 1 &&
				how.viewer() === shown &&
				shown.search.open &&
				shown.current === match.at,
			place: () => {
				// While the move eases, its frames follow the match themselves.
				if (move.running) return true;
				const before = window.scrollY;
				how.mover.follow(middleOf);
				return window.scrollY !== before;
			},
			waiting: () => shown.parts.some((p) => p.index < match.at && p.lines.kind === 'loading'),
			onResize: (resized) => {
				const observer = new ResizeObserver(resized);
				observer.observe(diff);
				if (header != null) observer.observe(header);
				if (searchBar !== null) observer.observe(searchBar);
				return () => {
					observer.disconnect();
				};
			},
			input: window,
			nextFrame,
			signal: how.pageLeft
		});
	}

	/** Moves to the next match, or the previous, once the moves asked before it are made. */
	step = (forward: boolean): Promise<void> => {
		this.#movesAsked += 1;
		this.moving = true;
		this.#moves = this.#moves.then(async () => {
			try {
				await this.#moveToMatch(forward);
			} finally {
				this.#movesAsked -= 1;
				if (this.#movesAsked === 0) this.moving = false;
			}
		});
		return this.#moves;
	};

	/** Moves to the next match, or the previous; nothing once a newer version replaces the viewer. */
	async #moveToMatch(forward: boolean): Promise<void> {
		const how = this.#how;
		const shown = how.viewer();
		if (shown === undefined) return;
		const search = shown.search;
		// Enter pressed before the search that typing started: search now.
		const found = search.found;
		if (search.text !== '' && (found.kind !== 'found' || found.text !== search.text)) {
			await search.search();
		}
		if (how.viewer() !== shown || search.found.kind !== 'found') return;
		if (search.totals.matches === 0) {
			shown.announcement = 'No matches.';
			return;
		}
		this.#before ??= { ...readerPlace(how.stickyTop()), byFile: how.byFile() };
		const moved = await search.step(forward);
		// The part numbers of an older version are not this one's: show nothing.
		if (moved === undefined || how.viewer() !== shown || !search.open) return;
		if (how.byFile()) how.setByFile(false);
		// A match is in the file's source, which a file drawn rendered does not draw.
		// Moves to a match are taken one after another (`step`), so only the search closing,
		// or a newer version, gives this one up.
		const stillMoving = (): boolean => how.viewer() === shown && search.open;
		const matched = shown.parts[moved.at];
		if (matched !== undefined) await how.sourceForLines(matched.part.path, stillMoving);
		if (!stillMoving()) return;
		await this.#showMatch(shown, moved);
	}

	/** Searches the diff or the whole repository, for what is in the box, and puts back what moving to matches did. */
	chooseScope = async (scope: SearchScope): Promise<void> => {
		const viewer = this.#how.viewer();
		if (viewer === undefined) return;
		await viewer.search.choose(scope);
		if (scope === 'repository') await this.#putReaderBack();
	};
}
