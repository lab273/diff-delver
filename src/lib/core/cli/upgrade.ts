/**
 * `diff-delver upgrade` (DESIGN 2, "Upgrades"), pure: which kind of copy of
 * diff delver is running, from the real path of the file it was run by, and
 * what the command says in each case.
 *
 * npx keeps the copy it installed first in `<cache>/_npx/<hash>` and runs it
 * again whatever the release address now gives, so upgrading such a copy is
 * removing that one folder and having npx fetch the address again. Any other
 * copy is left as it is, with what to do instead: a clone is pulled and built,
 * `pnpm dlx` keeps its copy in a folder of its own, and a global install is
 * installed again.
 */
import { RELEASE_ADDRESS } from '../agent-setup/agent-server.ts';
import { copyFolderOf } from '../instance-list.ts';
import { parseAbsolutePath } from '../absolute-path.tiny.ts';
import type { ProcessId } from '../process-id.tiny.ts';
import type { ReleaseVersion } from '../release-version.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';

/** The command a newcomer runs in a repository: it runs the newest release (README, "Use it"). */
export const RUN_COMMAND = `npx ${RELEASE_ADDRESS}`;

/** The one command that moves the copy npx keeps to the newest release. */
export const UPGRADE_COMMAND = `${RUN_COMMAND} upgrade`;

/** The arguments `diff-delver upgrade` runs npx with, to fetch the newest release and ask its version. */
export const FETCH_NEWEST_ARGUMENTS: readonly string[] = ['--yes', RELEASE_ADDRESS, '--version'];

/** Which kind of copy of diff delver is running, by where its file is. */
export type CopyKind =
	/** A copy npx keeps: `folder` is its own `<cache>/_npx/<hash>`, which holds nothing else of ours. */
	| { readonly kind: 'npx'; readonly folder: string }
	/** Under npx's cache, but not in the form npx keeps this package in: `npx` is that cache's `_npx` folder. */
	| { readonly kind: 'npx-unclear'; readonly path: string; readonly npx: string }
	/** A copy `pnpm dlx` keeps, in `folder`. */
	| { readonly kind: 'pnpm-dlx'; readonly folder: string }
	/** Installed with `npm install --global`, in `folder`. */
	| { readonly kind: 'npm-global'; readonly folder: string }
	/** A copy of its own, such as a clone's build, in `folder` when that can be told. */
	| { readonly kind: 'own'; readonly folder: string | undefined };

const NPX_COPY = /^(\/.*\/_npx\/[0-9a-f]{16})\/node_modules\/diff-delver\/bin\/diff-delver\.js$/;
const PNPM_DLX = /^(\/.*\/pnpm\/dlx\/[^/]+)\/.*\/node_modules\/diff-delver\/bin\/diff-delver\.js$/;
const NPM_GLOBAL = /^(\/.*\/lib\/node_modules\/diff-delver)\/bin\/diff-delver\.js$/;

/**
 * The kind of copy whose command file is at `realEntry`, a path with every
 * link resolved: npx's only in exactly the form npx installs a package from an
 * address, `<cache>/_npx/<16 hex digits>/node_modules/diff-delver/bin/diff-delver.js`.
 */
export function copyKindOf(realEntry: string): CopyKind {
	const npx = NPX_COPY.exec(realEntry)?.[1];
	if (npx !== undefined) return { kind: 'npx', folder: npx };
	const unclear = realEntry.indexOf('/_npx/');
	if (unclear !== -1) {
		return {
			kind: 'npx-unclear',
			path: realEntry,
			npx: realEntry.slice(0, unclear + '/_npx'.length)
		};
	}
	const dlx = PNPM_DLX.exec(realEntry)?.[1];
	if (dlx !== undefined) return { kind: 'pnpm-dlx', folder: dlx };
	const global = NPM_GLOBAL.exec(realEntry)?.[1];
	if (global !== undefined) return { kind: 'npm-global', folder: global };
	const entry = parseAbsolutePath(realEntry);
	return { kind: 'own', folder: entry.ok ? copyFolderOf(entry.value) : undefined };
}

/** What `upgrade` says of a copy it leaves as it is, with what to do instead. */
export function describeNotUpgraded(copy: Exclude<CopyKind, { kind: 'npx' }>): ReviewerMessage {
	switch (copy.kind) {
		case 'npx-unclear':
			return reviewerMessage(
				`This copy of diff delver runs from ${copy.path}, which is not plainly a copy npx keeps of diff delver, so diff-delver upgrade removed nothing. To move to the newest release, delete npx's copies with rm -rf ${copy.npx}, then run ${RUN_COMMAND} again.`
			);
		case 'pnpm-dlx':
			return reviewerMessage(
				`This copy of diff delver was run by pnpm dlx, which keeps it in ${copy.folder}, so diff-delver upgrade changed nothing. Delete that folder, then run the same pnpm dlx command again to download the newest release.`
			);
		case 'npm-global':
			return reviewerMessage(
				`This copy of diff delver was installed with npm install --global, so diff-delver upgrade changed nothing. To move to the newest release, run the same install again: npm install --global ${RELEASE_ADDRESS}`
			);
		case 'own':
			return reviewerMessage(
				`This copy of diff delver${copy.folder === undefined ? '' : `, in ${copy.folder},`} is not one npx keeps, so diff-delver upgrade changed nothing. If it is a clone of diff delver, run git pull there, then pnpm install and pnpm build. To use the newest release instead, run ${RUN_COMMAND}.`
			);
	}
}

/** Why a folder that looks like npx's copy was not removed. */
export function describeNotPlainlyNpx(folder: string, why: string): ReviewerMessage {
	return reviewerMessage(
		`diff delver did not remove ${folder}: it looks like the copy npx keeps, but ${why}. Nothing was changed. To move to the newest release, delete that folder yourself if it is npx's, then run ${RUN_COMMAND} again.`
	);
}

/**
 * Why npx's copy was left alone when npx installed it from another address
 * than the release's, such as a pinned release or a fork's: upgrading it would
 * download something else.
 */
export function describeOtherAddress(folder: string, packages: readonly string[]): ReviewerMessage {
	return reviewerMessage(
		`diff delver did not remove ${folder}: npx installed this copy from ${packages.length === 0 ? 'no address it recorded' : packages.join(', ')}, not ${RELEASE_ADDRESS}, so diff-delver upgrade changed nothing. To move to the newest release, run ${RUN_COMMAND}.`
	);
}

/**
 * What `upgrade` says when it stopped the daemon that was running from npx's
 * copy, before removing the copy from under it.
 */
export const STOPPED_DAEMON = reviewerMessage(
	'Stopped diff delver, which was running from that copy; the next diff-delver command starts the newest release.'
);

/** What `upgrade` says when the daemon running from npx's copy would not stop, so nothing was removed. */
export function describeDaemonWouldNotStop(folder: string, pid: ProcessId): ReviewerMessage {
	return reviewerMessage(
		`diff delver is running from ${folder} and did not stop when asked, so diff-delver upgrade removed nothing. End its process, number ${String(pid)}, then run ${UPGRADE_COMMAND} again.`
	);
}

/** What `upgrade` says when it could not remove npx's copy. */
export function describeNotRemoved(folder: string, reason: string): ReviewerMessage {
	return reviewerMessage(
		`diff delver could not remove the copy npx keeps, ${folder} (${reason}). Remove that folder yourself, then run ${RUN_COMMAND} again to download the newest release.`
	);
}

/** What `upgrade` says when it removed npx's copy and npx could not fetch the newest release. */
export function describeNotFetched(folder: string, detail: string): ReviewerMessage {
	return reviewerMessage(
		`diff delver removed the copy npx kept, ${folder}, but npx could not download the newest release: ${detail} The next time you run ${RUN_COMMAND}, with the network, npx downloads it.`
	);
}

/**
 * What `upgrade` says once npx has fetched the newest release: which version
 * that is, when it said, against the one that was running, and what uses it.
 */
export function describeUpgraded(
	was: ReleaseVersion | undefined,
	now: ReleaseVersion | undefined
): ReviewerMessage {
	const uses =
		'The next diff-delver command runs it and replaces an older diff delver that is still running, whose open pages offer to reload; an agent’s diff delver server runs it the next time the agent starts it.';
	if (now === undefined) {
		return reviewerMessage(`npx has downloaded the newest release of diff delver again. ${uses}`);
	}
	if (now === was) {
		return reviewerMessage(
			`diff delver ${now} is still the newest release; npx has downloaded it again.`
		);
	}
	return reviewerMessage(
		`diff delver ${now} is installed now${was === undefined ? '' : `, in place of ${was}`}. ${uses}`
	);
}
