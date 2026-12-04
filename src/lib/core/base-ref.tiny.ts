import { isFullRefName } from './ref-name.ts';
import { err, ok, type Result } from './result.ts';
import type { Revision } from './revision.tiny.ts';
import type { Tiny } from './tiny.ts';

/**
 * The full name of the ref a version's base was named by when it was taken
 * (DESIGN 6.5): a local branch, `refs/heads/main`, a remote-tracking branch,
 * `refs/remotes/origin/main`, or a tag, `refs/tags/v1`. Always starts with
 * `refs/`, so git never reads one as an option, and has no `..`, so it is a
 * revision too.
 */
export type BaseRef = Tiny<string, 'BaseRef'>;

export interface InvalidBaseRef {
	readonly kind: 'InvalidBaseRef';
	readonly value: string;
}

const PREFIXES = ['refs/heads/', 'refs/remotes/', 'refs/tags/'] as const;

/** Accepts a full branch, remote branch or tag name as git prints it, and nothing else. */
export function parseBaseRef(value: string): Result<BaseRef, InvalidBaseRef> {
	return isFullRefName(value, PREFIXES)
		? ok(value as BaseRef)
		: err({ kind: 'InvalidBaseRef', value });
}

/** The base ref as a revision, which every full ref name is. */
export function baseRefRevision(ref: BaseRef): Revision {
	const text: string = ref;
	return text as Revision;
}
