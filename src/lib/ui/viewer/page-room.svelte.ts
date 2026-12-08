/**
 * How much of a Delve's page the bars, the search and the dock keep, and
 * where the dock is: along the window's foot or, on a narrow window, where
 * the outline is put away behind Sections, under the bars at the top
 * (dd-daq.99). It moves the one dock between its two places as the window's
 * width crosses the outline's, and sets the scroll padding that keeps what
 * takes the keyboard clear of what covers the window's top and foot. The
 * page binds the heights it draws, and gives it the viewer it shows.
 */

import { MediaQuery } from 'svelte/reactivity';
import type { Viewer } from './viewer.svelte.ts';

/** What the page tells the room it keeps. */
export interface PageRoomHow {
	/** The viewer the page shows now, if any. */
	readonly viewer: () => Viewer | undefined;
}

export class PageRoom {
	readonly #how: PageRoomHow;
	/** How tall the search is, while it is open. */
	searchHeight = $state(0);
	/** How tall the bar is, full or drawn in. */
	barHeight = $state(0);
	/** How tall the bar is full, which it keeps in the page's flow even when drawn in. */
	barFullHeight = $state(0);
	/** How tall the Sections row is, on a narrow window. */
	sectionsBarHeight = $state(0);
	/** How tall the overall review's bar is in the page: its line, and at the foot its open body too. */
	overallHeight = $state(0);
	/** How tall its open body is. */
	overallBodyHeight = $state(0);
	readonly #dockBeside = new MediaQuery('(width > 60rem)', true);
	/** Whether the dock is under the bars at the top, as on a narrow window, rather than along the foot. */
	readonly dockAtTop = $derived(!this.#dockBeside.current);
	/** The room the dock takes at the window's foot. */
	readonly dockFoot = $derived(this.dockAtTop ? 0 : this.overallHeight);
	/** How much of the window's top the bar, the Sections row and, on a narrow window, the dock's line keep. */
	readonly barsHeight = $derived(
		this.barHeight + this.sectionsBarHeight + (this.dockAtTop ? this.overallHeight : 0)
	);
	/**
	 * Where what sticks under the bars is held, a file's head among them: under the bars and,
	 * when it is open, the search. The dock's body, open over the page on a narrow window,
	 * does not move it, so opening the dock leaves the page as it is.
	 */
	readonly stuckTop = $derived.by(
		() => this.barsHeight + (this.#how.viewer()?.search.open === true ? this.searchHeight : 0)
	);
	/**
	 * How much of the window's top is covered, which what the page scrolls to is kept clear
	 * of: what sticks there, and over it, on a narrow window, the dock's body when it is open.
	 */
	readonly stickyTop = $derived(
		Math.max(this.stuckTop, this.barsHeight + (this.dockAtTop ? this.overallBodyHeight : 0))
	);
	/** Where the outline's reading line is: under the bar as it is full, so it stays put as the bar draws in and opens out. */
	readonly readingTop = $derived(this.stuckTop + this.barFullHeight - this.barHeight);

	/** The dock's place under the Sections row, used on a narrow window. */
	topSlot = $state<HTMLElement>();
	/** The dock's place along the foot, after the diff. */
	footSlot = $state<HTMLElement>();
	/** What holds the dock, moved between the two places. */
	place = $state<HTMLElement>();
	/** Whether the page has put the dock in its place for the window's width yet. */
	placed = $state(false);
	/** Counts the times the dock's modal dialogs were all closed, so a move put off for one is made. */
	#dialogsClosed = $state(0);

	constructor(how: PageRoomHow) {
		this.#how = how;
	}

	/**
	 * Puts the dock in its place for the window's width, run as an effect. One dock,
	 * moved between its two places as the window's width crosses the outline's, so
	 * nothing typed or under way in it is lost, and the keyboard reaches it in the order
	 * it is drawn: at the foot after the diff, on a narrow window after the Sections row.
	 * The server draws it at the foot, not knowing the width; on a narrow window that
	 * place is hidden, and the place under the Sections row keeps the dock line's room,
	 * until the page has moved it (`placed`), so nothing moves when it comes.
	 * Moving it takes a modal dialog in it, such as the question before deleting a
	 * comment, out of the browser's top layer, so the move waits until that dialog
	 * closes or goes. Its body scrolls within itself, and a move would take it back to
	 * its top, so it is kept.
	 */
	placeDock = (): (() => void) | undefined => {
		// Runs again once the dialogs a move waits on are closed.
		if (this.#dialogsClosed < 0) return undefined;
		const place = this.place;
		const slot = this.dockAtTop ? this.topSlot : this.footSlot;
		if (place === undefined || slot === undefined) return undefined;
		if (place.parentElement === slot) {
			this.placed = true;
			return undefined;
		}
		if (place.querySelector('dialog:modal') !== null) {
			// Closed, or taken out of the page with what asked it.
			const watch = new MutationObserver(() => {
				if (place.querySelector('dialog:modal') === null) this.#dialogsClosed += 1;
			});
			watch.observe(place, {
				subtree: true,
				childList: true,
				attributes: true,
				attributeFilter: ['open']
			});
			return () => {
				watch.disconnect();
			};
		}
		const focused = document.activeElement;
		const keep = focused instanceof HTMLElement && place.contains(focused) ? focused : undefined;
		const body = place.querySelector<HTMLElement>('[data-footer-body]');
		const scrolled = body?.scrollTop ?? 0;
		slot.append(place);
		if (body !== null) body.scrollTop = scrolled;
		keep?.focus({ preventScroll: true });
		this.placed = true;
		return undefined;
	};

	// What takes the keyboard is scrolled clear of the bar, and the search, at the top, and
	// of the draft's footer at the foot, with 16 pixels of room above it; on a narrow window
	// the footer is under the bars instead, and counts with them.
	// The bars at the top are always on the screen, so what is in them is never scrolled
	// to: a scroll margin on everything in them takes back the room kept for them
	// (`--bars-height`), and a scroller of their own, such as a menu, gives it back.
	// Counted, every control in them would seem hidden behind them, and the page would
	// scroll up to show it. It is not left out on focus, as it once was: Tab scrolls to
	// what it reaches before any focus event says where it went.
	// The footer's head, along the foot and always on the screen too, has the same margin at
	// its end (`--dock-room`), so Tab from the diff to its toggle leaves the page where it is.
	// While the keyboard is in the footer, the room for its body is left out, at the foot or,
	// on a narrow window, at the top, or a browser might scroll the page to show what is in its
	// body, which scrolls within itself, as Chromium did while the footer was sticky at the
	// page's end: that is set on focus, and keys within the footer are put back by the
	// footer, kept for a browser that still might.
	#setScrollPadding = (): void => {
		const footer = document.querySelector('[data-overall-review]');
		const inFooter = footer !== null && footer.contains(document.activeElement);
		const root = document.documentElement.style;
		root.scrollPaddingBottom = `${String((inFooter ? 0 : this.dockFoot) + 16)}px`;
		root.scrollPaddingTop = `${String(inFooter && this.dockAtTop ? this.barsHeight : this.stickyTop)}px`;
		root.setProperty('--bars-height', `${String(this.stickyTop)}px`);
		root.setProperty('--dock-room', `${String(this.dockFoot + 16)}px`);
	};

	/** Keeps the scroll padding up to date, run as an effect: it gives back what takes it away. */
	padScroll = (): (() => void) => {
		// Reads the heights, so it runs again when they change.
		this.#setScrollPadding();
		// Focus that leaves for nothing, as on a click on the page, is known only after.
		const afterFocusOut = (): void => {
			queueMicrotask(this.#setScrollPadding);
		};
		document.addEventListener('focusin', this.#setScrollPadding, true);
		document.addEventListener('focusout', afterFocusOut, true);
		return () => {
			document.removeEventListener('focusin', this.#setScrollPadding, true);
			document.removeEventListener('focusout', afterFocusOut, true);
			document.documentElement.style.scrollPaddingBottom = '';
			document.documentElement.style.scrollPaddingTop = '';
			document.documentElement.style.removeProperty('--bars-height');
			document.documentElement.style.removeProperty('--dock-room');
		};
	};
}
