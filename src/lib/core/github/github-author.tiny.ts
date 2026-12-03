import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * The login of the GitHub account that opened a pull request, as GitHub gives
 * it: usually a person's, such as `octo` or an Enterprise Managed User's
 * `octo_acme`, or one GitHub runs itself, such as `dependabot[bot]`, but held
 * to no rule of GitHub's, since a GitHub Enterprise server or a later GitHub
 * may allow others. Text from GitHub, so it is shown with what cannot be seen
 * written out, and it never goes into an address, a command or a title. A
 * repository's owner, which goes into addresses, is a `GitHubOwner`, held to
 * GitHub's rules.
 */
export type GitHubAuthor = Tiny<string, 'GitHubAuthor'>;

/** The most characters of a login kept: far more than any GitHub allows, enough for any sane one. */
export const GITHUB_AUTHOR_LENGTH = 256;

export interface InvalidGitHubAuthor {
	readonly kind: 'InvalidGitHubAuthor';
	readonly value: string;
}

/**
 * Accepts well-formed text that is not blank, of at most
 * `GITHUB_AUTHOR_LENGTH` characters, whatever else it holds.
 */
export function parseGitHubAuthor(value: string): Result<GitHubAuthor, InvalidGitHubAuthor> {
	const valid =
		value.trim() !== '' && value.isWellFormed() && Array.from(value).length <= GITHUB_AUTHOR_LENGTH;
	return valid ? ok(value as GitHubAuthor) : err({ kind: 'InvalidGitHubAuthor', value });
}

/**
 * Any text as a login: made well formed and cut to its first
 * `GITHUB_AUTHOR_LENGTH` characters; undefined when it is blank, as a login
 * GitHub left empty.
 */
export function gitHubAuthorOf(value: string): GitHubAuthor | undefined {
	const kept = Array.from(value.toWellFormed()).slice(0, GITHUB_AUTHOR_LENGTH).join('');
	return kept.trim() === '' ? undefined : (kept as GitHubAuthor);
}

/**
 * Who opened a pull request, as GitHub says: an account by its login; an
 * account GitHub gave without a login it could be read by; or, when GitHub
 * gives no account at all, one that has been deleted.
 */
export type PullRequestAuthor =
	| { readonly kind: 'account'; readonly login: GitHubAuthor }
	| { readonly kind: 'unnamed' }
	| { readonly kind: 'deleted' };
