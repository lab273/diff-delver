/**
 * Keeping something in its place while the diff settles ends once two frames
 * pass still, when the reader moves on, when it is stopped and at its bound,
 * and lets go of what it listens to each time.
 */
import { describe, expect, it } from 'vitest';
import { keepInPlace, type KeepInPlace } from './keep-in-place.ts';

/** Frames the test lets pass one at a time, and what the keeping is told. */
function world(overrides: Partial<KeepInPlace> = {}) {
	const frames: (() => void)[] = [];
	let resizeListener: (() => void) | undefined;
	const input = new EventTarget();
	const seen = { places: 0, frames: 0 };
	const how: KeepInPlace = {
		keeping: () => true,
		place: () => {
			seen.places += 1;
			return false;
		},
		waiting: () => false,
		onResize: (resized) => {
			resizeListener = resized;
			return () => {
				resizeListener = undefined;
			};
		},
		input,
		nextFrame: () =>
			new Promise((resolve) => {
				frames.push(resolve);
			}),
		...overrides
	};
	/** Lets the next frame come, and what follows it run. */
	const frame = async (): Promise<void> => {
		const next = frames.shift();
		if (next === undefined) throw new Error('No frame was asked for.');
		seen.frames += 1;
		next();
		await new Promise((resolve) => setTimeout(resolve, 0));
	};
	return {
		how,
		frame,
		input,
		seen,
		resize: () => resizeListener?.(),
		listening: () => resizeListener !== undefined
	};
}

describe('keeping something in its place while the diff settles', () => {
	it('settles once two frames in a row pass with nothing moved, waited for or resized', async () => {
		let waiting = true;
		let moves = 1;
		const w = world({
			waiting: () => waiting,
			place: () => {
				moves -= 1;
				return moves >= 0;
			}
		});
		let until: string | undefined;
		void keepInPlace(w.how).then((why) => (until = why));
		await w.frame(); // still waiting, and moved
		await w.frame(); // still waiting
		waiting = false;
		await w.frame(); // one still frame
		w.resize();
		await w.frame(); // resized: counted again
		await w.frame();
		expect(until).toBeUndefined();
		await w.frame();
		expect(until).toBe('settled');
		expect(w.seen.frames).toBe(6);
		expect(w.listening()).toBe(false);
	});

	it('puts it back whenever what is watched changes size', async () => {
		const w = world();
		void keepInPlace(w.how);
		w.resize();
		w.resize();
		expect(w.seen.places).toBe(2);
		await w.frame();
		expect(w.seen.places).toBe(3);
	});

	it('stops at once, without putting it back, once the reader moves the page', async () => {
		const w = world({ waiting: () => true });
		let until: string | undefined;
		void keepInPlace(w.how).then((why) => (until = why));
		await w.frame();
		const places = w.seen.places;
		w.input.dispatchEvent(new Event('wheel'));
		w.resize();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(until).toBe('reader');
		expect(w.seen.places).toBe(places);
		expect(w.listening()).toBe(false);
	});

	it('never takes the page’s own scrolling for the reader’s', async () => {
		const w = world({ waiting: () => true });
		let until: string | undefined;
		void keepInPlace(w.how).then((why) => (until = why));
		w.input.dispatchEvent(new Event('scroll'));
		await w.frame();
		expect(until).toBeUndefined();
	});

	it('stops at its bound when something never comes', async () => {
		const w = world({ waiting: () => true, framesAtMost: 5 });
		let until: string | undefined;
		void keepInPlace(w.how).then((why) => (until = why));
		for (let i = 0; i < 4; i += 1) await w.frame();
		expect(until).toBeUndefined();
		await w.frame();
		expect(until).toBe('bound');
		expect(w.listening()).toBe(false);
	});

	it('stops when the caller no longer keeps it', async () => {
		let keeping = true;
		const w = world({ keeping: () => keeping, waiting: () => true });
		let until: string | undefined;
		void keepInPlace(w.how).then((why) => (until = why));
		await w.frame();
		keeping = false;
		await w.frame();
		expect(until).toBe('stopped');
	});

	it('ends at once when its signal fires, with no frame to come, as in a hidden tab', async () => {
		const stop = new AbortController();
		const w = world({ signal: stop.signal, waiting: () => true });
		let until: string | undefined;
		void keepInPlace(w.how).then((why) => (until = why));
		stop.abort();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(until).toBe('stopped');
		expect(w.listening()).toBe(false);
		expect(w.seen.frames).toBe(0);
	});
});
