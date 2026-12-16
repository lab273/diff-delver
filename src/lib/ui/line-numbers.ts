/**
 * Whether lines show their numbers (`lineNumbers` in `core/settings.ts`),
 * written on the page's root element as `data-line-numbers`, where the styles
 * of the diff and the file reader read it: by
 * `src/hooks.server.ts` as the page is sent, and by a page that changes it or
 * reads the settings again, as the typeface is (`code-font.ts`).
 */
import type { LineNumbers } from '#lib/core/settings.ts';

/** Where src/app.html takes the choice, as the root element's `data-line-numbers`. */
export const LINE_NUMBERS_PLACE = '%diff-delver.line-numbers%';

/** Diff signs have their own choice, used only on a narrow window. */
export const DIFF_SIGNS_PLACE = '%diff-delver.narrow-diff-signs%';

/** Draws the chosen numbers and signs at once. */
export function showLineGutter(choice: LineNumbers, signs: boolean): void {
	document.documentElement.dataset['lineNumbers'] = choice;
	document.documentElement.dataset['narrowDiffSigns'] = signs ? 'shown' : 'hidden';
}
