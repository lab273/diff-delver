/**
 * Which commits about to be pushed were made with an identity not on the
 * allow-list (`scripts/issue-tracker-identity.ts`), as their author, their
 * committer or both (docs/DEVELOPING.md, "Committing as the agent").
 * `pnpm push:check` runs it, `pnpm verify` warns with it and `.githooks/pre-push`
 * stops a push with it. A flag for honest mistakes, as `pnpm bd push` is for
 * beads: an address in pushed history cannot be taken back.
 *
 * What it says never holds an address: a commit is named by its short id and
 * subject, with anything in the subject that looks like an address hidden, so
 * nothing personal reaches a log.
 */
import { execFileSync } from 'node:child_process';
import { ALLOWED_EMAILS } from './issue-tracker-identity.ts';
import { EMAIL } from './private-data-scan.ts';

/** The branch that is pushed, and the remote's copy of it. */
const MAIN = 'main';
const UPSTREAM = 'origin/main';

/** A commit whose author, committer or both are not on the allow-list. */
export interface FlaggedCommit {
	readonly shortId: string;
	readonly subject: string;
	readonly who: 'author' | 'committer' | 'author and committer';
}

export type IdentityCheck =
	| { readonly kind: 'checked'; readonly flagged: readonly FlaggedCommit[] }
	/** The default range was asked for and there is no `origin/main` to measure from. */
	| { readonly kind: 'no-upstream' }
	| { readonly kind: 'failed'; readonly why: string };

const allowed = new Set(ALLOWED_EMAILS.map((email) => email.toLowerCase()));

/** Whether an address is on the allow-list, ignoring case. */
export function isAllowedEmail(email: string): boolean {
	return allowed.has(email.trim().toLowerCase());
}

/** A subject with anything that looks like an address not on the allow-list hidden. */
export function hideAddresses(text: string): string {
	return text.replaceAll(EMAIL, (found) => (isAllowedEmail(found) ? found : '<address>'));
}

/**
 * The commit id that ends a `%h` field. Anything git put before it, such as a
 * signature check that names its signer, is left out; a field that does not end
 * in an id is said with its addresses hidden.
 */
function shortIdIn(field: string): string {
	const trimmed = field.trim();
	return /[0-9a-f]{4,}$/.exec(trimmed)?.[0] ?? hideAddresses(trimmed);
}

/**
 * The flagged commits in `git log -z --format=%h%x00%ae%x00%ce%x00%s` output:
 * four fields to a commit, every field ended by NUL.
 */
export function flaggedIn(log: string): readonly FlaggedCommit[] {
	const fields = log.split('\0');
	const flagged: FlaggedCommit[] = [];
	for (let i = 0; i + 3 < fields.length; i += 4) {
		const [shortId = '', author = '', committer = '', subject = ''] = fields.slice(i, i + 4);
		const badAuthor = !isAllowedEmail(author);
		const badCommitter = !isAllowedEmail(committer);
		if (!badAuthor && !badCommitter) continue;
		const who =
			badAuthor && badCommitter ? 'author and committer' : badAuthor ? 'author' : 'committer';
		flagged.push({ shortId: shortIdIn(shortId), subject: hideAddresses(subject), who });
	}
	return flagged;
}

function git(cwd: string, args: readonly string[]): string {
	return execFileSync('git', args, {
		cwd,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe'],
		maxBuffer: 64 * 1024 * 1024
	});
}

function refExists(cwd: string, ref: string): boolean {
	try {
		git(cwd, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
		return true;
	} catch {
		return false;
	}
}

/**
 * The revisions checked when none are given: `HEAD`, and `main` where there is
 * a local `main` (jj's bookmark is one in a colocated repository), less what
 * `origin/main` has. Undefined when there is no `origin/main`.
 */
export function defaultRevisions(cwd: string): readonly string[] | undefined {
	if (!refExists(cwd, `refs/remotes/${UPSTREAM}`)) return undefined;
	const heads = refExists(cwd, `refs/heads/${MAIN}`) ? ['HEAD', MAIN] : ['HEAD'];
	return [...heads, '--not', UPSTREAM];
}

/**
 * Checks the commits `revisions` name, as `git log` reads them (a range such as
 * `origin/main..HEAD`, or commits and `--not`), or by default those of
 * `defaultRevisions`. Options other than `--not` and `--remotes` are refused,
 * so nothing but the list of commits is passed to git.
 */
export function checkCommitIdentities(
	cwd: string,
	revisions: readonly string[] = []
): IdentityCheck {
	const option = revisions.find((r) => r.startsWith('-') && r !== '--not' && r !== '--remotes');
	if (option !== undefined) {
		return {
			kind: 'failed',
			why: `${option} is not a revision. Give commits or ranges, such as origin/main..HEAD, --not and --remotes.`
		};
	}
	let chosen = revisions;
	if (chosen.length === 0) {
		const fallback = defaultRevisions(cwd);
		if (fallback === undefined) return { kind: 'no-upstream' };
		chosen = fallback;
	}
	try {
		const log = git(cwd, [
			'log',
			'-z',
			'--no-mailmap',
			// A signature check, which log.showSignature turns on, names its signer.
			'--no-show-signature',
			'--format=%h%x00%ae%x00%ce%x00%s',
			...chosen,
			'--'
		]);
		return { kind: 'checked', flagged: flaggedIn(log.length === 0 ? '' : `${log}\0`) };
	} catch (error) {
		const stderr =
			error instanceof Error && 'stderr' in error && typeof error.stderr === 'string'
				? error.stderr.trim()
				: '';
		return {
			kind: 'failed',
			why: hideAddresses(stderr === '' ? 'git log failed.' : stderr)
		};
	}
}

/** One flagged commit as a line, with no address in it. */
export function describeFlagged(commit: FlaggedCommit): string {
	return `${commit.shortId} ${commit.subject} (${commit.who}: an address not on the allow-list)`;
}

/** What to do about flagged commits, said after them. */
export const HOW_TO_FIX =
	'Rewrite each with the agent identity before pushing, for example ' +
	'git rebase --exec "git commit --amend --no-edit --reset-author" origin/main, with the ' +
	'identity set as docs/DEVELOPING.md says under "Committing as the agent". ' +
	'To allow another address, add it to scripts/issue-tracker-identity.ts.';
