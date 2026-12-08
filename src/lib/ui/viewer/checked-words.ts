/**
 * What a Delve's page holds of its last check for changes to its source, and
 * what it says of it in its bar while nothing more pressing is to be said.
 */

import type { ChangeCheckResponse } from '#lib/api/schemas.ts';

/** A check under way, its answer, or why none came. */
export type Check =
	| { readonly kind: 'checking' }
	| ChangeCheckResponse
	| { readonly kind: 'failed'; readonly message: string };

/**
 * What the last check for changes found, or what is under way, in words;
 * nothing where nothing is checked (`open` false, as for a closed Delve or one
 * as of a finished review) or where a notice says it instead. `busy` is an
 * action under way; `pull` whether the Delve follows a pull request;
 * `version` the version shown.
 */
export function checkedWords(
	check: Check,
	busy: boolean,
	open: boolean,
	pull: boolean,
	version: number
): string {
	if (!open) return '';
	if (busy && check.kind === 'changed') {
		return pull
			? 'Updating to the pull request as it is now on GitHub…'
			: 'Updating to your files as they are now…';
	}
	switch (check.kind) {
		case 'checking':
			return pull
				? 'Checking GitHub for new commits to the pull request…'
				: 'Checking for changes in the repository…';
		case 'unchanged':
			return `No changes ${pull ? 'to the pull request' : 'in the repository'} since ${version === 1 ? 'you opened it' : 'this version was taken'}.`;
		case 'failed':
			return `Could not check for changes: ${check.message}`;
		case 'updated':
		case 'changed':
		case 'closed':
		case 'nothing-left':
			return '';
	}
}
