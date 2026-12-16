/**
 * How a person likes the diff drawn (DESIGN 1.1 commitment 9: sensible
 * defaults, few settings, out of the way and remembered). They are the
 * person's on this machine: kept in diff delver's database, in its data
 * folder, so they last across diffs and restarts, and each journey, with a
 * data folder of its own, starts from the defaults.
 */

import type { ViewKind } from './diff/slices.ts';
import type { CompareMode } from './image/compare-modes.ts';
import type { MarkdownView } from './markdown/markdown-file.ts';

/** A part's lines one under another, as one column, or old and new side by side. */
export type Layout = 'unified' | 'side-by-side';

/**
 * Tests where the agent put them, with their section, or lifted into a group of
 * their own (DESIGN 4.4).
 */
export type TestsShown = 'with-section' | 'apart';

/**
 * The typeface code is drawn in: Iosevka, narrow and with a wide range of
 * characters, on a narrow window and JetBrains Mono on a wide one
 * (`automatic`), or one of them at every width. Which one `automatic` draws is
 * decided by the window's width in `src/app.css`, so a page is drawn in it from
 * the start.
 */
export const CODE_FONTS = ['automatic', 'iosevka', 'jetbrains-mono'] as const;
export type CodeFont = (typeof CODE_FONTS)[number];

/** What the page says once the person chose a typeface for code. */
export function describeCodeFont(font: CodeFont): string {
	switch (font) {
		case 'automatic':
			return 'Code is drawn in Iosevka on a narrow window and in JetBrains Mono on a wide one.';
		case 'iosevka':
			return 'Code is drawn in Iosevka.';
		case 'jetbrains-mono':
			return 'Code is drawn in JetBrains Mono.';
	}
}

/**
 * The letter spacing of code: a little tighter on a narrow window, so more of
 * a line fits, and as the typeface draws it on a wide one (`automatic`), or
 * one of them at every width, in either typeface. Which one `automatic` draws
 * is decided by the window's width in `src/app.css`, as the typeface is.
 */
export const CODE_SPACINGS = ['automatic', 'tight', 'normal'] as const;
export type CodeSpacing = (typeof CODE_SPACINGS)[number];

/** What the page says once the person chose the letter spacing of code. */
export function describeCodeSpacing(spacing: CodeSpacing): string {
	switch (spacing) {
		case 'automatic':
			return 'Code is drawn with tighter letters on a narrow window and as its typeface draws it on a wide one.';
		case 'tight':
			return 'Code is drawn with tighter letters.';
		case 'normal':
			return 'Code is drawn as its typeface draws it.';
	}
}

/**
 * Whether lines show their numbers, in the diff, the file reader and
 * Declarations changed: hidden on a narrow window, where the code needs the
 * width, and shown on a wide one (`automatic`), or one of them at every width.
 * With numbers hidden, a line's marker takes its number's place. Which one
 * `automatic` draws is decided by the window's width in `src/app.css`, as the
 * typeface is.
 */
export const LINE_NUMBERS = ['automatic', 'shown', 'hidden'] as const;
export type LineNumbers = (typeof LINE_NUMBERS)[number];

/** Whether lines are drawn with their numbers, at a window that is wide or not. */
export function drawsLineNumbers(choice: LineNumbers, wideWindow: boolean): boolean {
	switch (choice) {
		case 'automatic':
			return wideWindow;
		case 'shown':
			return true;
		case 'hidden':
			return false;
	}
}

/** The words the View menu gives a choice of line numbers, at a window that is wide or not. */
export function lineNumbersChoiceWords(choice: LineNumbers, wideWindow: boolean): string {
	switch (choice) {
		case 'automatic':
			return drawsLineNumbers(choice, wideWindow) ? 'Automatic (shown)' : 'Automatic (hidden)';
		case 'shown':
			return 'Shown';
		case 'hidden':
			return 'Hidden';
	}
}

/** What the page says once the person chose whether lines show their numbers. */
export function describeLineNumbers(choice: LineNumbers): string {
	switch (choice) {
		case 'automatic':
			return 'Line numbers are hidden on a narrow window and shown on a wide one.';
		case 'shown':
			return 'Line numbers are shown.';
		case 'hidden':
			return 'Line numbers are hidden.';
	}
}

/** What the page says once the person chose whether Declarations changed is shown. */
export function describeDeclarationsShown(shown: boolean): string {
	return shown
		? 'Declarations changed is shown at the head of each section.'
		: 'Declarations changed is hidden, and no longer counted as something to read.';
}

/** The view of the diff that shows tests so. */
export function viewShowing(tests: TestsShown): ViewKind {
	switch (tests) {
		case 'with-section':
			return 'sections';
		case 'apart':
			return 'tests-separate';
	}
}

export interface ViewSettings {
	/** Code coloured by language, or plain. */
	readonly colours: boolean;
	readonly layout: Layout;
	readonly tests: TestsShown;
	/** Changes that only change white space drawn as unchanged lines, or shown as changes. */
	readonly hideWhiteSpace: boolean;
	/** How a search reads: upper and lower case told apart. */
	readonly searchMatchCase: boolean;
	/** A search of the diff reads changed lines only, besides paths. */
	readonly searchChangedOnly: boolean;
	/** A search of the diff passes over files that are closed. */
	readonly searchSkipClosed: boolean;
	/**
	 * The overall review's bar at the foot of a Delve's page open, with its box,
	 * or put away, showing only its first words and the count of comments.
	 */
	readonly overallReviewOpen: boolean;
	/** The agent's notes drawn at their lines, or hidden all at once (they are still counted). */
	readonly agentNotes: boolean;
	/** How a changed image is compared, the same for every image (`image/compare-modes.ts`). */
	readonly imageCompare: CompareMode;
	/** How a changed Markdown file is drawn, the same for every one (`markdown/markdown-file.ts`). */
	readonly markdownView: MarkdownView;
	/** The typeface code is drawn in. */
	readonly codeFont: CodeFont;
	/** The letter spacing of code. */
	readonly codeSpacing: CodeSpacing;
	/** Whether lines show their numbers. */
	readonly lineNumbers: LineNumbers;
	/** Whether to show + and − on diff lines in narrow windows. */
	readonly narrowDiffSigns: boolean;
	/**
	 * Whether each group shows Declarations changed (DESIGN 8.7), a panel and
	 * a step to read, or none, nothing counting them.
	 */
	readonly declarations: boolean;
	/**
	 * Whether a release asks GitHub, at most once a day, whether a newer release
	 * is out, and the pages and the command say so (`releases/newer-release.ts`).
	 */
	readonly checkReleases: boolean;
	/**
	 * Whether a Delve with code diff delver reads says once, quietly, how to
	 * see where a name is defined (DESIGN 8.7), until the person puts it away.
	 */
	readonly namesHint: boolean;
}

export const DEFAULT_SETTINGS: ViewSettings = {
	colours: true,
	layout: 'unified',
	tests: 'with-section',
	hideWhiteSpace: false,
	searchMatchCase: false,
	searchChangedOnly: false,
	searchSkipClosed: false,
	// Put away, the bar still says what is written and how many comments there
	// are, and the diff keeps the room an open box would take.
	overallReviewOpen: false,
	agentNotes: true,
	imageCompare: 'side-by-side',
	markdownView: 'source',
	codeFont: 'automatic',
	codeSpacing: 'automatic',
	lineNumbers: 'automatic',
	narrowDiffSigns: true,
	declarations: true,
	checkReleases: true,
	namesHint: true
};

/** One setting changed: its name and its new value. */
export type SettingChange =
	| { readonly name: 'colours'; readonly value: boolean }
	| { readonly name: 'layout'; readonly value: Layout }
	| { readonly name: 'tests'; readonly value: TestsShown }
	| { readonly name: 'hide-white-space'; readonly value: boolean }
	| { readonly name: 'search-match-case'; readonly value: boolean }
	| { readonly name: 'search-changed-only'; readonly value: boolean }
	| { readonly name: 'search-skip-closed'; readonly value: boolean }
	| { readonly name: 'overall-review-open'; readonly value: boolean }
	| { readonly name: 'agent-notes'; readonly value: boolean }
	| { readonly name: 'image-compare'; readonly value: CompareMode }
	| { readonly name: 'markdown-view'; readonly value: MarkdownView }
	| { readonly name: 'code-font'; readonly value: CodeFont }
	| { readonly name: 'code-spacing'; readonly value: CodeSpacing }
	| { readonly name: 'line-numbers'; readonly value: LineNumbers }
	| { readonly name: 'narrow-diff-signs'; readonly value: boolean }
	| { readonly name: 'declarations'; readonly value: boolean }
	| { readonly name: 'check-releases'; readonly value: boolean }
	| { readonly name: 'names-hint'; readonly value: boolean };

/** The settings with one changed. */
export function withSetting(settings: ViewSettings, change: SettingChange): ViewSettings {
	switch (change.name) {
		case 'colours':
			return { ...settings, colours: change.value };
		case 'layout':
			return { ...settings, layout: change.value };
		case 'tests':
			return { ...settings, tests: change.value };
		case 'hide-white-space':
			return { ...settings, hideWhiteSpace: change.value };
		case 'search-match-case':
			return { ...settings, searchMatchCase: change.value };
		case 'search-changed-only':
			return { ...settings, searchChangedOnly: change.value };
		case 'search-skip-closed':
			return { ...settings, searchSkipClosed: change.value };
		case 'overall-review-open':
			return { ...settings, overallReviewOpen: change.value };
		case 'agent-notes':
			return { ...settings, agentNotes: change.value };
		case 'image-compare':
			return { ...settings, imageCompare: change.value };
		case 'markdown-view':
			return { ...settings, markdownView: change.value };
		case 'code-font':
			return { ...settings, codeFont: change.value };
		case 'code-spacing':
			return { ...settings, codeSpacing: change.value };
		case 'narrow-diff-signs':
			return { ...settings, narrowDiffSigns: change.value };
		case 'line-numbers':
			return { ...settings, lineNumbers: change.value };
		case 'declarations':
			return { ...settings, declarations: change.value };
		case 'check-releases':
			return { ...settings, checkReleases: change.value };
		case 'names-hint':
			return { ...settings, namesHint: change.value };
	}
}
