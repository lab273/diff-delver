/**
 * The typeface code is drawn in (`codeFont` in `core/settings.ts`), written on
 * the page's root element, where `src/app.css` reads it: by `src/hooks.server.ts`
 * as the page is sent, so it is drawn in it from the start, and by a page that
 * changes it or reads the settings again.
 */
import type { CodeFont } from '#lib/core/settings.ts';

/** Where src/app.html takes the typeface, as the root element's `data-code-font`. */
export const CODE_FONT_PLACE = '%diff-delver.code-font%';

/** Draws code on this page in the typeface given, at once. */
export function showCodeFont(font: CodeFont): void {
	document.documentElement.dataset['codeFont'] = font;
}
