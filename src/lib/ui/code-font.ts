/**
 * The typeface code is drawn in and its letter spacing (`codeFont` and
 * `codeSpacing` in `core/settings.ts`), written on the page's root element,
 * where `src/app.css` reads them: by `src/hooks.server.ts` as the page is sent,
 * so it is drawn so from the start, and by a page that changes them or reads
 * the settings again.
 */
import type { CodeFont, CodeSpacing } from '#lib/core/settings.ts';

/** Where src/app.html takes the typeface, as the root element's `data-code-font`. */
export const CODE_FONT_PLACE = '%diff-delver.code-font%';

/** Draws code on this page in the typeface given, at once. */
export function showCodeFont(font: CodeFont): void {
	document.documentElement.dataset['codeFont'] = font;
}

/** Where src/app.html takes the letter spacing, as the root element's `data-code-spacing`. */
export const CODE_SPACING_PLACE = '%diff-delver.code-spacing%';

/** Draws code on this page with the letter spacing given, at once. */
export function showCodeSpacing(spacing: CodeSpacing): void {
	document.documentElement.dataset['codeSpacing'] = spacing;
}
