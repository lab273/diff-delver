import { err, ok, type Result } from '../result.ts';
import { isFullRefName } from '../ref-name.ts';
import type { Tiny } from '../tiny.ts';

/**
 * A branch as git names it in full: a local branch, `refs/heads/feature-x`, or
 * a remote-tracking branch, `refs/remotes/origin/feature-x`. Always starts with
 * `refs/`, so git never reads one as an option, and has no `..`, so it is a
 * revision that can be one end of a range.
 */
export type BranchRef = Tiny<string, 'BranchRef'>;

export interface InvalidBranchRef {
	readonly kind: 'InvalidBranchRef';
	readonly value: string;
}

const PREFIXES = ['refs/heads/', 'refs/remotes/'] as const;

/**
 * Accepts a full branch name as `git for-each-ref` prints it: one of the two
 * prefixes and a name after it, with no control character, space, `..`, or any
 * character git does not allow in a ref (`~ ^ : ? * [ \`), well-formed text.
 */
export function parseBranchRef(value: string): Result<BranchRef, InvalidBranchRef> {
	return isFullRefName(value, PREFIXES)
		? ok(value as BranchRef)
		: err({ kind: 'InvalidBranchRef', value });
}

/** Whether a branch is a remote-tracking one, such as `origin/feature-x`. */
export function isRemoteBranch(branch: BranchRef): boolean {
	return branch.startsWith('refs/remotes/');
}

/** The branch as people name it: `feature-x` for a local branch, `origin/feature-x` for a remote one. */
export function branchName(branch: BranchRef): string {
	return branch.slice(isRemoteBranch(branch) ? 'refs/remotes/'.length : 'refs/heads/'.length);
}
