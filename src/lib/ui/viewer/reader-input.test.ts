/**
 * The reader's own input is told from the page's own scrolling, which fires
 * only `scroll` events, so keeping a match centred stops for the one and not
 * for the other.
 */
import { describe, expect, it } from 'vitest';
import {
	InputMoment,
	isPlainClick,
	keyMayScroll,
	READER_INPUT,
	SCROLL_STARTS_AT_MOST_MS,
	SCROLL_STARTS_WITHIN_FRAMES,
	SCROLL_STARTS_WITHIN_MS,
	whenReaderMoves,
	type KeyHolder
} from './reader-input.ts';

describe('telling the reader’s moving of the page from the page’s', () => {
	it('hears each kind of the reader’s input once, and never the page’s own scrolling', () => {
		for (const type of READER_INPUT) {
			const target = new EventTarget();
			let heard = 0;
			whenReaderMoves(target, () => {
				heard += 1;
			});
			target.dispatchEvent(new Event('scroll'));
			expect(heard, type).toBe(0);
			target.dispatchEvent(new Event(type));
			target.dispatchEvent(new Event(type));
			expect(heard, type).toBe(1);
		}
	});

	it('passes over input that is no moving away, and hears what comes after it', () => {
		const target = new EventTarget();
		let heard = 0;
		whenReaderMoves(
			target,
			() => {
				heard += 1;
			},
			(input) => input.type !== 'keydown'
		);
		target.dispatchEvent(new Event('keydown'));
		expect(heard).toBe(0);
		target.dispatchEvent(new Event('wheel'));
		expect(heard).toBe(1);
	});

	it('hears nothing once it stops listening', () => {
		const target = new EventTarget();
		let heard = 0;
		const stop = whenReaderMoves(target, () => {
			heard += 1;
		});
		stop();
		target.dispatchEvent(new Event('wheel'));
		expect(heard).toBe(0);
	});
});

describe('telling a click that says where the reader is from one that selects text', () => {
	const plain = {
		button: 0,
		detail: 1,
		shiftKey: false,
		altKey: false,
		ctrlKey: false,
		metaKey: false
	};

	it('takes one plain click with nothing selected', () => {
		expect(isPlainClick(plain, false, false)).toBe(true);
	});

	it('leaves a drag, a double click, a selection put away and a modifier to the browser', () => {
		expect(isPlainClick(plain, false, true), 'a drag that selected text').toBe(false);
		expect(isPlainClick(plain, true, false), 'a click that put a selection away').toBe(false);
		expect(isPlainClick({ ...plain, detail: 2 }, false, false), 'a double click').toBe(false);
		expect(isPlainClick({ ...plain, detail: 3 }, false, false), 'a triple click').toBe(false);
		expect(isPlainClick({ ...plain, detail: 0 }, false, false), 'a key’s click').toBe(false);
		expect(isPlainClick({ ...plain, button: 2 }, false, false), 'another button').toBe(false);
		for (const key of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey'] as const) {
			expect(isPlainClick({ ...plain, [key]: true }, false, false), key).toBe(false);
		}
	});

	it('takes a key as scrolling the page only when what it was pressed in leaves it to the page', () => {
		const keys = ['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End', ' '];
		// The keys each holder leaves to the page; tests/browser/key-holder.spec.ts holds
		// them to what the browser does.
		const scrolling: Readonly<Record<KeyHolder, readonly string[]>> = {
			page: keys,
			field: [],
			line: ['PageDown', 'PageUp'],
			// Space on a file's tick box ticks it: a scroll the tick brings is the page's.
			pressed: ['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End'],
			choice: ['PageDown', 'PageUp', 'Home', 'End'],
			slider: [' ']
		};
		const holders: readonly KeyHolder[] = ['page', 'field', 'line', 'pressed', 'choice', 'slider'];
		for (const holder of holders) {
			for (const key of keys) {
				expect(keyMayScroll(key, holder), `${holder} ${key}`).toBe(scrolling[holder].includes(key));
			}
			// The browser scrolls to what Tab moves the keyboard to, wherever it is pressed.
			expect(keyMayScroll('Tab', holder)).toBe(true);
			expect(keyMayScroll('j', holder)).toBe(false);
		}
	});
});

describe('how soon a scroll starts after the reader’s input to be theirs', () => {
	/** A window whose clock and frames the test moves on. */
	function frames(): {
		readonly win: { performance: { now(): number }; requestAnimationFrame(f: () => void): number };
		pass(ms: number): void;
		draw(): void;
	} {
		let now = 0;
		let waiting: (() => void)[] = [];
		return {
			win: {
				performance: { now: () => now },
				requestAnimationFrame: (f) => waiting.push(f)
			},
			pass: (ms) => {
				now += ms;
			},
			draw: () => {
				const due = waiting;
				waiting = [];
				for (const f of due) f();
			}
		};
	}

	it('is soon within the time, the page drawing as it should', () => {
		const page = frames();
		const moment = new InputMoment(page.win);
		for (let i = 0; i < SCROLL_STARTS_WITHIN_FRAMES; i += 1) page.draw();
		page.pass(SCROLL_STARTS_WITHIN_MS - 1);
		expect(moment.scrollIsSoon()).toBe(true);
		page.pass(1);
		expect(moment.scrollIsSoon()).toBe(false);
	});

	it('is still soon past the time while the page, too busy, has drawn too few frames', () => {
		const page = frames();
		const moment = new InputMoment(page.win);
		page.pass(SCROLL_STARTS_WITHIN_MS * 4);
		for (let i = 1; i < SCROLL_STARTS_WITHIN_FRAMES; i += 1) {
			page.draw();
			expect(moment.scrollIsSoon()).toBe(true);
		}
		page.draw();
		expect(moment.scrollIsSoon()).toBe(false);
	});

	it('is no longer soon once the most time has passed, however few frames were drawn, as in a hidden tab', () => {
		const page = frames();
		const moment = new InputMoment(page.win);
		page.pass(SCROLL_STARTS_AT_MOST_MS - 1);
		expect(moment.scrollIsSoon()).toBe(true);
		page.pass(1);
		expect(moment.scrollIsSoon()).toBe(false);
	});
});
