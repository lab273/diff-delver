import { describe, expect, it } from 'vitest';
import { COMPARE_MODES } from './image/compare-modes.ts';
import { CODE_FONTS, DEFAULT_SETTINGS, describeCodeFont, withSetting } from './settings.ts';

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

describe('asking for a newer release', () => {
	it('is on until the person turns it off', () => {
		expect(DEFAULT_SETTINGS.checkReleases).toBe(true);
		expect(withSetting(DEFAULT_SETTINGS, { name: 'check-releases', value: false })).toEqual({
			...DEFAULT_SETTINGS,
			checkReleases: false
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
