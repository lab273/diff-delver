/**
 * Whether lines show their numbers (`lineNumbers` in `core/settings.ts`),
 * written on the page's root element as `data-line-numbers`, where the styles
 * of the diff's lines, the file reader and Declarations changed read it: by
 * `src/hooks.server.ts` as the page is sent, and by a page that changes it or
 * reads the settings again, as the typeface is (`code-font.ts`).
 */
import type { LineNumbers } from '#lib/core/settings.ts';

/** Where src/app.html takes the choice, as the root element's `data-line-numbers`. */
export const LINE_NUMBERS_PLACE = '%diff-delver.line-numbers%';

/** Draws lines on this page with or without their numbers, as chosen, at once. */
export function showLineNumbers(choice: LineNumbers): void {
	document.documentElement.dataset['lineNumbers'] = choice;
}
