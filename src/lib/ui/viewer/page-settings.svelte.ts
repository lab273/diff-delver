/**
 * How the person likes a Delve's page drawn, as the page holds it: their
 * settings, changed on the page at once and saved for every diff, with what
 * the page says of each change. The page gives it the viewer it shows, how to
 * keep the reader's place while the diff is drawn again, and the API client.
 */

import { tick } from 'svelte';
import { describeApiError, type ApiClient } from '#lib/api/client.ts';
import { compareModeName, type CompareMode } from '#lib/core/image/compare-modes.ts';
import { markdownViewName, type MarkdownView } from '#lib/core/markdown/markdown-file.ts';
import {
	describeCodeFont,
	describeCodeSpacing,
	describeDeclarationsShown,
	describeLineNumbers,
	viewShowing,
	withSetting,
	type CodeFont,
	type CodeSpacing,
	type Layout,
	type LineNumbers,
	type SettingChange,
	type TestsShown,
	type ViewSettings
} from '#lib/core/settings.ts';
import type { ViewKind } from '#lib/core/diff/slices.ts';
import { LatestSave } from './latest-save.ts';
import type { Viewer } from './viewer.svelte.ts';

/** What the page tells its settings. */
export interface PageSettingsHow {
	/** The viewer the page shows now, if any. */
	readonly viewer: () => Viewer | undefined;
	/** Whether the window is wide enough for two sides. */
	readonly wide: () => boolean;
	/** Changes how the diff is drawn without moving the reader. */
	readonly keepingPlace: (change: () => void) => Promise<void>;
	/** What the page says of how tests are shown in a viewer. */
	readonly describeTestsShown: (shown: Viewer) => string;
	readonly client: () => ApiClient;
}

/** The search options the search bar offers, each a setting. */
export type SearchOption = 'match-case' | 'changed-only' | 'skip-closed';

/** What the page says once the layout is changed to `chosen`. */
export function layoutSaid(chosen: Layout, wide: boolean): string {
	return chosen === 'side-by-side'
		? wide
			? 'Changes are shown side by side: before on the left, after on the right.'
			: 'Changes will be shown side by side when the window is wider; it is too narrow now.'
		: 'Changes are shown in one column.';
}

/** What the page says once changes of white space alone are hidden, or shown. */
export function whiteSpaceSaid(hide: boolean): string {
	return hide
		? 'Changes that only change white space are drawn as unchanged lines. They are still counted, and marking a file reviewed covers them.'
		: 'Changes that only change white space are shown.';
}

/** What the page says once the agent's notes are shown, or hidden. */
export function notesSaid(shown: boolean): string {
	return shown
		? 'Agent notes are shown at their lines.'
		: 'Agent notes are hidden. They are still counted; press a to show them again.';
}

/** What the page says once code is coloured, or shown plain. */
export function coloursSaid(colours: boolean): string {
	return colours ? 'Code is coloured by language.' : 'Code is shown plain.';
}

/** The setting a search option is. */
export function searchOptionChange(option: SearchOption, on: boolean): SettingChange {
	switch (option) {
		case 'match-case':
			return { name: 'search-match-case', value: on };
		case 'changed-only':
			return { name: 'search-changed-only', value: on };
		case 'skip-closed':
			return { name: 'search-skip-closed', value: on };
	}
}

export class PageSettings {
	/** How the person likes diffs shown, remembered by diff delver for every diff. */
	settings: ViewSettings;
	/**
	 * The view this page shows, by how it shows tests: its own, whatever another
	 * tab shows, so a version loaded again is loaded in it.
	 */
	get view(): ViewKind {
		return viewShowing(this.settings.tests);
	}
	/**
	 * How changed images are compared, the same on every image of the page: the
	 * person's setting, so it lasts across Delves and restarts.
	 */
	get imageMode(): CompareMode {
		return this.settings.imageCompare;
	}
	/** Whether the way images are compared is being saved; the images say they are busy meanwhile. */
	imageModeSaving = $state(false);
	/**
	 * How changed Markdown files are drawn, the same for every one on the page
	 * (DESIGN 8.4): the person's setting, saved as the way images are compared is.
	 */
	get markdownView(): MarkdownView {
		return this.settings.markdownView;
	}
	markdownViewSaving = $state(false);
	/** Why how tests are shown will not be remembered, to say once they are shown so. */
	notRemembered = '';

	readonly #how: PageSettingsHow;
	/**
	 * Saves the way chosen last, one save at a time, so pressing `i` several
	 * times in a row leaves the last way remembered.
	 */
	readonly #imageModeSave: LatestSave<CompareMode, Awaited<ReturnType<ApiClient['changeSetting']>>>;
	readonly #markdownViewSave: LatestSave<
		MarkdownView,
		Awaited<ReturnType<ApiClient['changeSetting']>>
	>;

	constructor(start: ViewSettings, how: PageSettingsHow) {
		this.settings = $state(start);
		this.#how = how;
		this.#imageModeSave = new LatestSave({
			send: (mode: CompareMode) =>
				how.client().changeSetting({ name: 'image-compare', value: mode }),
			busy: (saving) => {
				this.imageModeSaving = saving;
			},
			answered: (mode, saved, latest) => {
				const viewer = how.viewer();
				if (!saved.ok && latest && this.settings.imageCompare === mode && viewer !== undefined) {
					viewer.announcement = `Images compared: ${compareModeName(mode)}. It could not be remembered for next time: ${describeApiError(saved.error)}`;
				}
			}
		});
		this.#markdownViewSave = new LatestSave({
			send: (view: MarkdownView) =>
				how.client().changeSetting({ name: 'markdown-view', value: view }),
			busy: (saving) => {
				this.markdownViewSaving = saving;
			},
			answered: (view, saved, latest) => {
				const viewer = how.viewer();
				if (!saved.ok && latest && this.settings.markdownView === view && viewer !== undefined) {
					viewer.announcement = `Markdown drawn: ${markdownViewName(view)}. It could not be remembered for next time: ${describeApiError(saved.error)}`;
				}
			}
		});
	}

	/** Changes a setting on the page alone, saving nothing. */
	apply(change: SettingChange): void {
		this.settings = withSetting(this.settings, change);
	}

	/** Compares every image of the page in this way at once, and has diff delver remember it. */
	setImageMode = (mode: CompareMode): void => {
		this.apply({ name: 'image-compare', value: mode });
		const viewer = this.#how.viewer();
		if (viewer !== undefined) viewer.announcement = `Images compared: ${compareModeName(mode)}`;
		this.#imageModeSave.save(mode);
	};

	/**
	 * Draws every Markdown file of the page this way and has diff delver
	 * remember it. The keyboard, in a Markdown file whose lines or blocks go,
	 * goes to the button of the way now chosen.
	 */
	setMarkdownView = async (view: MarkdownView): Promise<void> => {
		const inPart = document.activeElement?.closest<HTMLElement>('article.part') ?? null;
		this.apply({ name: 'markdown-view', value: view });
		const viewer = this.#how.viewer();
		if (viewer !== undefined) {
			viewer.markdownRendered = view === 'rendered';
			viewer.announcement = `Markdown drawn: ${markdownViewName(view)}`;
		}
		this.#markdownViewSave.save(view);
		await tick();
		const focused = document.activeElement;
		if (
			inPart !== null &&
			(focused === null || focused === document.body || !focused.isConnected)
		) {
			inPart
				.querySelector<HTMLElement>(`[id$="-markdown-${view}"]`)
				?.focus({ preventScroll: true });
		}
	};

	/** Changes a setting on the page at once, and has diff delver remember it for every diff. */
	changeSetting = async (change: SettingChange, said: string): Promise<void> => {
		await this.#how.keepingPlace(() => {
			this.apply(change);
		});
		const viewer = this.#how.viewer();
		if (viewer !== undefined) {
			viewer.colouring = this.settings.colours;
			viewer.hideWhiteSpace = this.settings.hideWhiteSpace;
			viewer.showNotes = this.settings.agentNotes;
			viewer.showDeclarationsNow(this.settings.declarations);
			viewer.announcement = said;
		}
		const saved = await this.#how.client().changeSetting(change);
		const after = this.#how.viewer();
		if (!saved.ok && after !== undefined) {
			after.announcement = `${said} It could not be remembered for next time: ${describeApiError(saved.error)}`;
		}
	};

	setLayout = (chosen: Layout): void => {
		void this.changeSetting(
			{ name: 'layout', value: chosen },
			layoutSaid(chosen, this.#how.wide())
		);
	};

	/**
	 * Puts tests apart, or with their sections, once their parts are drawn again
	 * (the page's `readReview`), which says so then.
	 */
	setTests = (tests: TestsShown): void => {
		const shown = this.#how.viewer();
		if (shown?.hasTests !== true || tests === this.settings.tests) return;
		const change: SettingChange = { name: 'tests', value: tests };
		this.apply(change);
		this.notRemembered = '';
		// Asked before the last change was shown: they are shown so already.
		if (shown.view === viewShowing(tests)) {
			shown.announcement = this.#how.describeTestsShown(shown);
		}
		void this.#how
			.client()
			.changeSetting(change)
			.then((saved) => {
				const viewer = this.#how.viewer();
				if (saved.ok || this.settings.tests !== tests || viewer === undefined) return;
				const words = `It could not be remembered for next time: ${describeApiError(saved.error)}`;
				if (viewer.view === this.view) {
					viewer.announcement = `${this.#how.describeTestsShown(viewer)} ${words}`;
				} else this.notRemembered = words;
			});
	};

	setHideWhiteSpace = (hide: boolean): void => {
		void this.changeSetting({ name: 'hide-white-space', value: hide }, whiteSpaceSaid(hide));
	};

	setShowNotes = (shown: boolean): void => {
		void this.changeSetting({ name: 'agent-notes', value: shown }, notesSaid(shown));
	};

	setCodeFont = (font: CodeFont): void => {
		void this.changeSetting({ name: 'code-font', value: font }, describeCodeFont(font));
	};

	setCodeSpacing = (spacing: CodeSpacing): void => {
		void this.changeSetting({ name: 'code-spacing', value: spacing }, describeCodeSpacing(spacing));
	};

	setShowDeclarations = (shown: boolean): void => {
		void this.changeSetting(
			{ name: 'declarations', value: shown },
			describeDeclarationsShown(shown)
		);
	};

	setLineNumbers = (choice: LineNumbers): void => {
		void this.changeSetting({ name: 'line-numbers', value: choice }, describeLineNumbers(choice));
	};

	setNarrowDiffSigns = (shown: boolean): void => {
		void this.changeSetting(
			{ name: 'narrow-diff-signs', value: shown },
			shown
				? 'Plus and minus signs are shown.'
				: 'Plus and minus signs are hidden on narrow screens.'
		);
	};

	setColours = (colours: boolean): void => {
		void this.changeSetting({ name: 'colours', value: colours }, coloursSaid(colours));
	};

	/** Changes one of the search's options, searches again with it, and has diff delver remember it. */
	setSearchOption = (option: SearchOption, on: boolean): void => {
		const viewer = this.#how.viewer();
		if (viewer === undefined) return;
		const search = viewer.search;
		const change = searchOptionChange(option, on);
		this.apply(change);
		search.matchCase = this.settings.searchMatchCase;
		search.changedOnly = this.settings.searchChangedOnly;
		search.skipClosed = this.settings.searchSkipClosed;
		if (search.text !== '') void search.search();
		void this.#how
			.client()
			.changeSetting(change)
			.then((saved) => {
				const now = this.#how.viewer();
				if (!saved.ok && now !== undefined) {
					now.announcement = `The option could not be remembered for next time: ${describeApiError(saved.error)}`;
				}
			});
	};

	/** Opens or puts away the overall review's bar, and has diff delver remember it for every Delve. */
	setOverallOpen = (open: boolean): void => {
		const change: SettingChange = { name: 'overall-review-open', value: open };
		this.apply(change);
		void this.#how
			.client()
			.changeSetting(change)
			.then((saved) => {
				const viewer = this.#how.viewer();
				if (!saved.ok && viewer !== undefined) {
					viewer.announcement = `Whether the overall review is open could not be remembered for next time: ${describeApiError(saved.error)}`;
				}
			});
	};
}
