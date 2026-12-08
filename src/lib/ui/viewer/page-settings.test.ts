/**
 * What the Delve's page says of a change of setting, and which setting each
 * of the search's options is.
 */
import { describe, expect, it } from 'vitest';
import {
	coloursSaid,
	layoutSaid,
	notesSaid,
	searchOptionChange,
	whiteSpaceSaid
} from './page-settings.svelte.ts';

describe('the page’s settings', () => {
	it('say side by side waits for a wider window when the window is narrow', () => {
		expect(layoutSaid('side-by-side', true)).toBe(
			'Changes are shown side by side: before on the left, after on the right.'
		);
		expect(layoutSaid('side-by-side', false)).toBe(
			'Changes will be shown side by side when the window is wider; it is too narrow now.'
		);
		expect(layoutSaid('unified', true)).toBe('Changes are shown in one column.');
		expect(layoutSaid('unified', false)).toBe('Changes are shown in one column.');
	});

	it('say what hiding white space, the agent’s notes and colours change', () => {
		expect(whiteSpaceSaid(true)).toContain('drawn as unchanged lines');
		expect(whiteSpaceSaid(false)).toBe('Changes that only change white space are shown.');
		expect(notesSaid(true)).toBe('Agent notes are shown at their lines.');
		expect(notesSaid(false)).toContain('press a to show them again');
		expect(coloursSaid(true)).toBe('Code is coloured by language.');
		expect(coloursSaid(false)).toBe('Code is shown plain.');
	});

	it('save each search option as its own setting', () => {
		expect(searchOptionChange('match-case', true)).toEqual({
			name: 'search-match-case',
			value: true
		});
		expect(searchOptionChange('changed-only', false)).toEqual({
			name: 'search-changed-only',
			value: false
		});
		expect(searchOptionChange('skip-closed', true)).toEqual({
			name: 'search-skip-closed',
			value: true
		});
	});
});
