/**
 * Where in the diff the reader is, for the outline to mark: the section, and
 * the file in it, at a line just under what stays at the top of the window. The
 * browser tells which those are as the page scrolls (one `IntersectionObserver`
 * for all of them, on a line one pixel high), so a page of thousands of files
 * measures none of them. Somewhere the page takes the reader, or a file they
 * put the keyboard in, is where they are until they scroll by their own input,
 * even when the page is too short to put it at the line.
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { PartIndex } from '#lib/core/part-index.tiny.ts';

/** A section, by its group's id, or the agent's overview. */
export interface SectionPlace {
	readonly section: string;
	/** The file's part in it, when it is one. */
	readonly part?: PartIndex | undefined;
}

/** The agent's overview, where a section's id would be. */
export const OVERVIEW = 'overview';

/** How far under what stays at the top the line is: in the heading, or the file's header, gone to. */
const UNDER = 36;

const SCROLLING = new Set(['PageDown', 'PageUp', 'Home', 'End', ' ', 'ArrowDown', 'ArrowUp']);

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

	/** Forgets where the reader was, as when another version is shown: where they scroll says it. */
	forget(): void {
		this.#placed = undefined;
		this.#seen = undefined;
	}

	/** Watches with the line `top` pixels down the window, less a little; the function returned stops. */
	start(top: number): () => void {
		const y = Math.round(top + UNDER);
		const line = (): IntersectionObserver => {
			this.#at.clear();
			const observer = new IntersectionObserver(
				(entries) => {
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
		/** Whether the reader's last input was one that scrolls, so a scroll that follows is theirs. */
		let scrolling = false;
		const input = (event: Event): void => {
			scrolling =
				event instanceof KeyboardEvent
					? SCROLLING.has(event.key)
					: // A press on the page itself, not on anything in it, is on its scroll bar.
						event.type !== 'pointerdown' || event.target === document.documentElement;
		};
		const scrolled = (): void => {
			if (scrolling) this.#placed = undefined;
		};
		const options = { capture: true, passive: true } as const;
		const inputs = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;
		window.addEventListener('resize', again);
		window.addEventListener('scroll', scrolled, options);
		for (const type of inputs) window.addEventListener(type, input, options);
		return () => {
			this.#observer?.disconnect();
			this.#observer = undefined;
			window.removeEventListener('resize', again);
			window.removeEventListener('scroll', scrolled, options);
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
			if (place !== undefined && (found === undefined || place.part !== undefined)) found = place;
		}
		// Between two sections the reader is still in the one they left.
		if (found !== undefined) this.#seen = found;
	}
}
