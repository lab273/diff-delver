/**
 * Where a Delve's page may scroll, and where it puts a part back.
 */
import { describe, expect, it } from 'vitest';
import { cannotReturnWords, restoredOffset, scrollWithin } from './kept-place.ts';

describe('keeping the reader’s place', () => {
	it('scrolls no further than the page goes', () => {
		expect(scrollWithin(300, 2000, 800)).toBe(300);
		expect(scrollWithin(-20, 2000, 800)).toBe(0);
		expect(scrollWithin(1500, 2000, 800)).toBe(1200);
		// A page shorter than the window does not scroll.
		expect(scrollWithin(100, 600, 800)).toBe(0);
	});

	it('puts a part back at the same offset while some of it stays on the screen', () => {
		expect(restoredOffset(120, 400, 800, false)).toBe(120);
		expect(restoredOffset(-300, 400, 800, false)).toBe(-300);
	});

	it('keeps the end of a part in reach that would be wholly above the screen', () => {
		// Shorter now than its offset: its end is put at the window's foot, or its top at the top.
		expect(restoredOffset(-500, 400, 800, false)).toBe(0);
		expect(restoredOffset(-1500, 1000, 800, false)).toBe(-200);
	});

	it('keeps the end of a large part in reach, whatever its offset was', () => {
		expect(restoredOffset(-5000, 3000, 800, true)).toBe(-2200);
		expect(restoredOffset(-100, 3000, 800, true)).toBe(-100);
		expect(restoredOffset(50, 3000, 800, true)).toBe(50);
	});

	it('says why it cannot go back to a file', () => {
		expect(cannotReturnWords('src/a.ts', true)).toBe(
			'The filters hide src/a.ts. Show everything to return to it.'
		);
		expect(cannotReturnWords('src/a.ts', false)).toBe(
			'src/a.ts is no longer in this diff. Bookmark another spot to replace it.'
		);
	});
});
