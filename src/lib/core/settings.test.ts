import { describe, expect, it } from 'vitest';
import { COMPARE_MODES } from './image/compare-modes.ts';
import { DEFAULT_SETTINGS, withSetting } from './settings.ts';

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
