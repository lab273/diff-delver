/**
 * Where in the diff the reader is, for the outline to mark: the section, and
 * the file in it, at a line just under what stays at the top of the window. The
 * browser tells which those are as the page scrolls (one `IntersectionObserver`
 * for all of them, on a line one pixel high), so a page of thousands of files
 * measures none of them. Somewhere the page takes the reader, or a file they
 * put the keyboard in, is where they are until they scroll by their own input,
 * even when the page is too short to put it at the line. A scroll is theirs
 * when it starts just after their input (`reader-input.ts`), never the page's
 * own later on. At the top of the page, with the line above every section, as
 * under a hint, the reader is at the start of the first.
 *
 * `tests/browser/reading-line.spec.ts` checks it in the browser, and
 * `tests/browser/key-holder.spec.ts` the keys a control keeps, which never move
 * the reader (`keyMayScroll` in `reader-input.ts`).
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { PartIndex } from '#lib/core/part-index.tiny.ts';
import { InputMoment, keyHolderOf, keyMayScroll } from './reader-input.ts';

/** A section, by its group's id, or the agent's overview. */
export interface SectionPlace {
	readonly section: string;
	readonly declarations?: boolean;
	/** The file's part in it, when it is one. */
	readonly part?: PartIndex | undefined;
}

/** The agent's overview, where a section's id would be. */
export const OVERVIEW = 'overview';

/** How far under what stays at the top the line is: in the heading, or the file's header, gone to. */
const UNDER = 36;

export class ReadingLine {
	#seen = $state.raw<SectionPlace>();
	#placed = $state.raw<SectionPlace>();
	readonly #watched = new SvelteMap<Element, SectionPlace>();
	readonly #at = new SvelteSet<Element>();
	#observer: IntersectionObserver | undefined;

	/** Where the reader is, once anything is known. */
	get place(): SectionPlace | undefined {
		return this.#placed ?? this.#seen;
	}

	/** The page took the reader somewhere, or they put the keyboard there. */
	goTo(place: SectionPlace): void {
		this.#placed = place;
	}

	/** Forgets where the reader was, as when another version is shown: what the line crosses now, or where they scroll, says it. */
	forget(): void {
		this.#placed = undefined;
		this.#seen = undefined;
		this.#look();
	}

	/** Watches with the line `top` pixels down the window, less a little; the function returned stops. */
	start(top: number): () => void {
		const y = Math.round(top + UNDER);
		const line = (): IntersectionObserver => {
			// What the line crossed stays known until the new line says what it crosses.
			let first = true;
			const observer = new IntersectionObserver(
				(entries) => {
					if (first) this.#at.clear();
					first = false;
					for (const entry of entries) {
						if (entry.isIntersecting) this.#at.add(entry.target);
						else this.#at.delete(entry.target);
					}
					this.#look();
				},
				{ rootMargin: `${String(-y)}px 0px ${String(y + 1 - window.innerHeight)}px 0px` }
			);
			for (const element of this.#watched.keys()) observer.observe(element);
			return observer;
		};
		this.#observer = line();
		const again = (): void => {
			this.#observer?.disconnect();
			this.#observer = line();
		};
		/** When the reader last gave input that scrolls, and for a key the key and where the window was, until a scroll starts from it. */
		let asked:
			| { readonly at: InputMoment }
			| { readonly at: InputMoment; readonly key: KeyboardEvent; readonly y: number }
			| undefined;
		/** Whether the reader's own scroll is under way: until it ends, every frame of it is theirs. */
		let theirs = false;
		const input = (event: Event): void => {
			// A key whose scroll has moved the window, its event not come yet, as when the next
			// input comes within the same frame: the move was that key's, so it is settled now as
			// its event would have settled it, not taken later for the next input's, which has not
			// moved the window since. Which comes first, the next input or the event, then changes
			// nothing. The move was made at once, so no later frame of it is left to be theirs, and
			// its event, come after a press that moved the keyboard, leaves the keyboard's place.
			if (asked !== undefined && 'key' in asked && asked.y !== window.scrollY) {
				if (!asked.key.defaultPrevented && asked.at.scrollIsSoon()) this.#placed = undefined;
				asked = undefined;
			}
			if (event instanceof KeyboardEvent) {
				// A key typed into a field is the field's, and Space on a button or a tick box presses it.
				asked = keyMayScroll(event.key, keyHolderOf(event.target))
					? { at: new InputMoment(window), key: event, y: window.scrollY }
					: undefined;
				return;
			}
			// A press on the page itself, not on anything in it, is on its scroll bar.
			const scrolls = event.type !== 'pointerdown' || event.target === document.documentElement;
			asked = scrolls ? { at: new InputMoment(window) } : undefined;
		};
		// Only a scroll that starts just after the reader's input is theirs: the page's own, as when
		// it keeps their place through a regroup, leaves where they were put. A key's scroll follows
		// it, so one that has not moved the window since the key is the page's, its event come after;
		// and a key the page took for itself scrolls nothing, which is known once its listeners ran.
		const scrolled = (): void => {
			// No move since the latest key, as for the event of a scroll settled when that key came:
			// nothing to say, so what the key did, such as moving the keyboard into a file, stays.
			if (asked !== undefined && 'key' in asked && asked.y === window.scrollY) return;
			if (asked !== undefined) {
				const taken = 'key' in asked && asked.key.defaultPrevented;
				if (!taken && asked.at.scrollIsSoon()) theirs = true;
				asked = undefined;
			}
			if (theirs) this.#placed = undefined;
		};
		const ended = (): void => {
			theirs = false;
		};
		const options = { capture: true, passive: true } as const;
		const inputs = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;
		window.addEventListener('resize', again);
		window.addEventListener('scroll', scrolled, options);
		window.addEventListener('scrollend', ended, options);
		for (const type of inputs) window.addEventListener(type, input, options);
		return () => {
			this.#observer?.disconnect();
			this.#observer = undefined;
			window.removeEventListener('resize', again);
			window.removeEventListener('scroll', scrolled, options);
			window.removeEventListener('scrollend', ended, options);
			for (const type of inputs) window.removeEventListener(type, input, options);
		};
	}

	/** An action that watches an element as a place. */
	watch = (element: Element, place: SectionPlace): { destroy: () => void } => {
		this.#watched.set(element, place);
		this.#observer?.observe(element);
		return {
			destroy: () => {
				this.#watched.delete(element);
				this.#at.delete(element);
				this.#observer?.unobserve(element);
			}
		};
	};

	#look(): void {
		let found: SectionPlace | undefined;
		// A part says more than the section it is in.
		for (const element of this.#at) {
			const place = this.#watched.get(element);
			if (
				place !== undefined &&
				(found === undefined || place.part !== undefined || place.declarations === true)
			)
				found = place;
		}
		// At the top of the page, above every section, as under a hint or a notice, the
		// reader is at the start of the first.
		if (found === undefined && window.scrollY <= 0) found = this.#first();
		// Between two sections the reader is still in the one they left.
		if (found !== undefined) this.#seen = found;
	}

	/** The place watched first on the page, which holds any other it starts with. */
	#first(): SectionPlace | undefined {
		let first: Element | undefined;
		for (const element of this.#watched.keys()) {
			const before =
				first === undefined ||
				(element.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
			if (before) first = element;
		}
		return first === undefined ? undefined : this.#watched.get(first);
	}
}
