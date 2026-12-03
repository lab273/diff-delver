import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * A GitHub account, a person's or an organisation's, as it names a
 * repository's owner: `octo-org`, or `octo_acme`. GitHub compares them in
 * any case. It goes into the address git fetches from (`gitHubCloneAddress`),
 * so it is never more than GitHub allows in an account's name; an underscore
 * is as safe there as a hyphen. A pull request's author, whatever login
 * GitHub gives and never put in an address, is a `GitHubAuthor`.
 */
export type GitHubOwner = Tiny<string, 'GitHubOwner'>;

export interface InvalidGitHubOwner {
	readonly kind: 'InvalidGitHubOwner';
	readonly value: string;
}

/**
 * Accepts what GitHub allows in an account's name: letters, digits,
 * hyphens and underscores, starting with a letter or a digit, at most 39
 * characters. An underscore is only in the name of an Enterprise Managed
 * User, whose account ends with its enterprise's short code: `octo_acme`.
 */
export function parseGitHubOwner(value: string): Result<GitHubOwner, InvalidGitHubOwner> {
	return /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/.test(value)
		? ok(value as GitHubOwner)
		: err({ kind: 'InvalidGitHubOwner', value });
}
