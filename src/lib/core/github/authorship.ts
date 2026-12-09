/**
 * Whether the person signed in to GitHub opened the pull request a Delve
 * follows (DESIGN 8.6), pure. GitHub does not let anyone approve their own
 * pull request, or request changes on it, so the review panel offers neither
 * there. Where it cannot be known, as when the person is signed out or GitHub
 * cannot be reached, both are offered, and GitHub's refusal says why.
 */
import type { GitHubAuthor, PullRequestAuthor } from './github-author.tiny.ts';

/** `you` when the signed-in account opened it, `another` when someone else did, `unknown` otherwise. */
export type PullRequestAuthorship = 'you' | 'another' | 'unknown';

export const PULL_REQUEST_AUTHORSHIPS = [
	'you',
	'another',
	'unknown'
] as const satisfies readonly PullRequestAuthorship[];

/**
 * Who opened the pull request, against the login of the account signed in,
 * if it is known. GitHub's logins are the same in any case, so they are
 * compared so. An author with no login cannot be compared; a deleted one is
 * never the person signed in.
 */
export function authorshipOf(
	author: PullRequestAuthor,
	signedIn: GitHubAuthor | undefined
): PullRequestAuthorship {
	switch (author.kind) {
		case 'deleted':
			return 'another';
		case 'unnamed':
			return 'unknown';
		case 'account':
			if (signedIn === undefined) return 'unknown';
			return author.login.toLowerCase() === signedIn.toLowerCase() ? 'you' : 'another';
		default: {
			const never: never = author;
			return never;
		}
	}
}

/** Why the panel offers no approval on one's own pull request, in its words. */
export const OWN_PULL_REQUEST_WORDS = 'GitHub does not let you approve your own pull request.';
