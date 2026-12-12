import { describe, expect, it } from 'vitest';
import { COMPARE_MODES } from './image/compare-modes.ts';
import {
	CODE_FONTS,
	CODE_SPACINGS,
	DEFAULT_SETTINGS,
	describeCodeFont,
	describeCodeSpacing,
	withSetting
} from './settings.ts';

describe('how changed images are compared', () => {
	it('is side by side until the person chooses another way', () => {
		expect(DEFAULT_SETTINGS.imageCompare).toBe('side-by-side');
	});

	it('changes alone when the person chooses another way', () => {
		for (const mode of COMPARE_MODES) {
			expect(withSetting(DEFAULT_SETTINGS, { name: 'image-compare', value: mode })).toEqual({
				...DEFAULT_SETTINGS,
				imageCompare: mode
			});
		}
	});
});

describe('how changed Markdown files are drawn', () => {
	it('is their source until the person chooses rendered', () => {
		expect(DEFAULT_SETTINGS.markdownView).toBe('source');
		expect(withSetting(DEFAULT_SETTINGS, { name: 'markdown-view', value: 'rendered' })).toEqual({
			...DEFAULT_SETTINGS,
			markdownView: 'rendered'
		});
	});
});

describe('asking for a newer release', () => {
	it('is on until the person turns it off', () => {
		expect(DEFAULT_SETTINGS.checkReleases).toBe(true);
		expect(withSetting(DEFAULT_SETTINGS, { name: 'check-releases', value: false })).toEqual({
			...DEFAULT_SETTINGS,
			checkReleases: false
		});
	});
});

describe('the hint on going to a definition', () => {
	it('is shown until the person puts it away', () => {
		expect(DEFAULT_SETTINGS.namesHint).toBe(true);
		expect(withSetting(DEFAULT_SETTINGS, { name: 'names-hint', value: false })).toEqual({
			...DEFAULT_SETTINGS,
			namesHint: false
		});
	});
});

describe('the typeface code is drawn in', () => {
	it('is chosen by the width of the window until the person chooses one', () => {
		expect(DEFAULT_SETTINGS.codeFont).toBe('automatic');
	});

	it('changes alone when the person chooses one', () => {
		for (const font of CODE_FONTS) {
			expect(withSetting(DEFAULT_SETTINGS, { name: 'code-font', value: font })).toEqual({
				...DEFAULT_SETTINGS,
				codeFont: font
			});
		}
	});

	it('says which typeface code is drawn in once one is chosen', () => {
		expect(describeCodeFont('automatic')).toBe(
			'Code is drawn in Iosevka on a narrow window and in JetBrains Mono on a wide one.'
		);
		expect(describeCodeFont('iosevka')).toBe('Code is drawn in Iosevka.');
	});
});

describe('the letter spacing of code', () => {
	it('is chosen by the width of the window until the person chooses one', () => {
		expect(DEFAULT_SETTINGS.codeSpacing).toBe('automatic');
	});

	it('changes alone when the person chooses one', () => {
		for (const spacing of CODE_SPACINGS) {
			expect(withSetting(DEFAULT_SETTINGS, { name: 'code-spacing', value: spacing })).toEqual({
				...DEFAULT_SETTINGS,
				codeSpacing: spacing
			});
		}
	});

	it('says how code is spaced once it is chosen', () => {
		expect(describeCodeSpacing('automatic')).toBe(
			'Code is drawn with tighter letters on a narrow window and as its typeface draws it on a wide one.'
		);
		expect(describeCodeSpacing('tight')).toBe('Code is drawn with tighter letters.');
		expect(describeCodeSpacing('normal')).toBe('Code is drawn as its typeface draws it.');
	});
});
