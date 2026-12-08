/**
 * What a Delve's bar says of its last check for changes.
 */
import { describe, expect, it } from 'vitest';
import { ChangeCheckSchema } from '#lib/api/schemas.ts';
import { checkedWords, type Check } from './checked-words.ts';

const changed: Check = ChangeCheckSchema.parse({
	kind: 'changed',
	files: 3,
	reason: 'Your files changed.'
});
const updated: Check = ChangeCheckSchema.parse({ kind: 'updated', version: 2 });

describe('what the bar says of a check for changes', () => {
	it('says nothing of a Delve that is not checked', () => {
		expect(checkedWords({ kind: 'checking' }, false, false, false, 1)).toBe('');
		expect(checkedWords({ kind: 'unchanged' }, false, false, true, 2)).toBe('');
	});

	it('names where it looks: the repository, or GitHub for a pull request', () => {
		expect(checkedWords({ kind: 'checking' }, false, true, false, 1)).toBe(
			'Checking for changes in the repository…'
		);
		expect(checkedWords({ kind: 'checking' }, false, true, true, 1)).toBe(
			'Checking GitHub for new commits to the pull request…'
		);
	});

	it('says no changes since it was opened, or since this version was taken', () => {
		expect(checkedWords({ kind: 'unchanged' }, false, true, false, 1)).toBe(
			'No changes in the repository since you opened it.'
		);
		expect(checkedWords({ kind: 'unchanged' }, false, true, true, 3)).toBe(
			'No changes to the pull request since this version was taken.'
		);
	});

	it('says why a check failed', () => {
		expect(
			checkedWords({ kind: 'failed', message: 'diff delver stopped.' }, false, true, false, 1)
		).toBe('Could not check for changes: diff delver stopped.');
		expect(
			checkedWords({ kind: 'failed', message: 'x' }, true, true, false, 1).startsWith('Could not')
		).toBe(true);
	});

	it('leaves a change waiting to its notice, until the update it asks for is under way', () => {
		expect(checkedWords(changed, false, true, false, 1)).toBe('');
		expect(checkedWords(changed, true, true, false, 1)).toBe(
			'Updating to your files as they are now…'
		);
		expect(checkedWords(changed, true, true, true, 1)).toBe(
			'Updating to the pull request as it is now on GitHub…'
		);
	});

	it('leaves a newer version, a closed Delve and nothing left to their notices', () => {
		expect(checkedWords(updated, true, true, false, 1)).toBe('');
		expect(checkedWords({ kind: 'closed' }, false, true, false, 1)).toBe('');
		const nothingLeft: Check = ChangeCheckSchema.parse({
			kind: 'nothing-left',
			reason: 'The changes were committed.',
			next: null
		});
		expect(checkedWords(nothingLeft, false, true, false, 1)).toBe('');
	});
});
