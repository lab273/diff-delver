import { describe, expect, it } from 'vitest';
import { compactAfter } from './bar-fold.svelte.ts';

const PAST = 100;

describe('compactAfter', () => {
	it('draws the bar in when the reader scrolls down past it, and opens it when they scroll up', () => {
		expect(compactAfter(false, 200, 300, PAST, 'reader')).toBe(true);
		expect(compactAfter(true, 300, 280, PAST, 'reader')).toBe(false);
	});

	it('keeps it full until the reader is past it, and at the top', () => {
		expect(compactAfter(false, 0, 60, PAST, 'reader')).toBe(false);
		expect(compactAfter(true, 400, 0, PAST, 'kept')).toBe(false);
		expect(compactAfter(true, 400, 20, PAST, 'page')).toBe(false);
	});

	it('draws it in for a move of the page down, and leaves it for one up', () => {
		expect(compactAfter(false, 200, 900, PAST, 'page')).toBe(true);
		expect(compactAfter(false, 900, 200, PAST, 'page')).toBe(false);
		expect(compactAfter(true, 900, 200, PAST, 'page')).toBe(true);
	});

	it('changes nothing while the page keeps the reader’s place', () => {
		expect(compactAfter(false, 200, 900, PAST, 'kept')).toBe(false);
		expect(compactAfter(true, 900, 200, PAST, 'kept')).toBe(true);
	});
});
