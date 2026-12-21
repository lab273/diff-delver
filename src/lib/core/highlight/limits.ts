/**
 * When a file is too much to colour (DESIGN 8.3), and is shown plain: it is
 * large, or looks generated or minified, where colours help little and
 * working them out would hold up everything else. The same for every file,
 * so a file is coloured, or not, the same way every time.
 */
import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';
import type { LineCount } from '../line-count.tiny.ts';
import type { Language } from './language.ts';

/** A file of more than this many bytes is shown plain. */
export const MOST_BYTES_TO_COLOUR: ByteSize = (() => {
	const size = parseByteSize(1_000_000);
	if (!size.ok) throw new RangeError('1,000,000 is a byte size');
	return size.value;
})();

/** A file of more lines than this is shown plain. */
export const MOST_LINES_TO_COLOUR = 30_000;

/** A file whose lines are this long on average looks minified, and is shown plain. */
export const LONGEST_AVERAGE_LINE = 300;

/**
 * Long lines still provide context for the parser, but the viewer leaves
 * them plain to bound the number of spans it draws per line.
 */
export const LONGEST_LINE_TO_COLOUR = 1_000;

/** Keep the viewer's existing tighter limits for dense source lines. */
const LONGEST_LINE_FOR: Partial<Readonly<Record<Language, number>>> = {
	cpp: 800,
	shellscript: 500,
	svelte: 600
};

/** The longest line of `language` that is coloured; a longer one is plain, every time. */
export function longestLineToColour(language: Language): number {
	return LONGEST_LINE_FOR[language] ?? LONGEST_LINE_TO_COLOUR;
}

/** Why a file whose language is known is shown plain, or undefined when it can be coloured. */
export function tooMuchToColour(
	bytes: ByteSize,
	lines: LineCount
): 'large' | 'minified' | undefined {
	if (bytes > MOST_BYTES_TO_COLOUR || lines > MOST_LINES_TO_COLOUR) return 'large';
	if (lines > 0 && bytes / lines > LONGEST_AVERAGE_LINE) return 'minified';
	return undefined;
}
