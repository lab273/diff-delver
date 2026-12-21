import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '#lib/core/highlight/language.ts';
import { LONGEST_LINE_TO_COLOUR, longestLineToColour } from '#lib/core/highlight/limits.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { colourLines } from './highlighter.ts';

function line(text: string): LineText {
	const parsed = parseLineText(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

/** A line of `length` characters made of `unit`, which has something to colour. */
function lineOf(unit: string, length: number): LineText {
	return line(unit.repeat(Math.ceil(length / unit.length)).slice(0, length));
}

describe('colouring that never holds up the daemon for long', () => {
	it('bounds colour runs and leaves lines over the language limit plain', async () => {
		for (const language of LANGUAGES) {
			const longest = longestLineToColour(language);
			expect(longest).toBeLessThanOrEqual(LONGEST_LINE_TO_COLOUR);
			const fits = lineOf('"x" ', longest);
			const over = lineOf('"x" ', longest + 1);
			const [coloured, plain] = await colourLines([fits, over], language);
			expect(plain, language).toEqual([]);
			expect(
				coloured?.every((run) => run.start + run.length <= longest),
				language
			).toBe(true);
		}
	});
	it('keeps multiline state across a long line', async () => {
		const [first, plain, last] = await colourLines(
			[line('/*'), line('x'.repeat(1001)), line('*/')],
			'java'
		);
		expect(first?.[0]?.kind).toBe('comment');
		expect(plain).toEqual([]);
		expect(last?.[0]?.kind).toBe('comment');
	});
});
