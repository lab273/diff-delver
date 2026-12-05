/**
 * Whether a newer release of diff delver is out (DESIGN 2, "Upgrades"), pure:
 * when a release asks GitHub again, which release is newer than the one
 * running, and the words the command and the pages say it in.
 *
 * Only a release asks: a build that is no release cannot be put in order with
 * one. It asks at most once every `RELEASE_CHECK_EVERY_MS` by the daemon's
 * clock, whether the last ask was answered or not, and the data folder
 * remembers when it last asked, so a restart does not ask again sooner.
 */
import type { CodeVersion } from '../code-version.tiny.ts';
import { UPGRADING_ADDRESS } from '../cli/replaced-daemon.ts';
import { copyKindOf, UPGRADE_COMMAND } from '../cli/upgrade.ts';
import {
	compareReleases,
	releaseOfCodeVersion,
	releaseTag,
	type ReleaseVersion
} from '../release-version.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import type { Timestamp } from '../timestamp.tiny.ts';

/** How long a release waits between asking GitHub for the newest release: a day. */
export const RELEASE_CHECK_EVERY_MS = 86_400_000;

/** The repository whose releases are asked about. */
export const RELEASES_REPOSITORY = 'lab273/diff-delver';

/** What the data folder remembers of asking. */
export interface ReleaseRecord {
	/** When it last asked, answered or not; undefined when it never has. */
	readonly askedAt: Timestamp | undefined;
	/** The newest release GitHub last named; undefined when it has named none. */
	readonly newest: ReleaseVersion | undefined;
}

export const NOTHING_ASKED: ReleaseRecord = { askedAt: undefined, newest: undefined };

/**
 * Whether it is time to ask again: never asked, a day or more since, or asked
 * at a time after now, as when the clock was set back, which would otherwise
 * hold the next ask off for as long.
 */
export function releaseCheckDue(record: ReleaseRecord, now: Timestamp): boolean {
	if (record.askedAt === undefined || record.askedAt > now) return true;
	return now - record.askedAt >= RELEASE_CHECK_EVERY_MS;
}

/** The newest release when it is newer than the running one; undefined otherwise, and for a build that is no release. */
export function newerRelease(
	running: CodeVersion,
	newest: ReleaseVersion | undefined
): ReleaseVersion | undefined {
	const ours = releaseOfCodeVersion(running);
	if (ours === undefined || newest === undefined) return undefined;
	return compareReleases(newest, ours) > 0 ? newest : undefined;
}

/** Where GitHub shows a release, made from its version, never taken from GitHub's answer. */
export function releasePageAddress(version: ReleaseVersion): string {
	return `https://github.com/${RELEASES_REPOSITORY}/releases/tag/${releaseTag(version)}`;
}

/** What the pages say, quietly, beside the build: "diff delver 0.3.0 is out". */
export function newerReleaseWords(version: ReleaseVersion): string {
	return `diff delver ${version} is out`;
}

/**
 * The one line the command prints when the daemon knows of a newer release,
 * with what moves this copy to it: `upgrade` for the copy npx keeps, the
 * README otherwise.
 */
export function describeNewerRelease(
	newer: ReleaseVersion,
	running: CodeVersion,
	commandPath: string
): ReviewerMessage {
	const ours = releaseOfCodeVersion(running);
	const how =
		copyKindOf(commandPath).kind === 'npx'
			? `To move to it, run ${UPGRADE_COMMAND}`
			: `To move to it, see "Upgrading" in the README (${UPGRADING_ADDRESS})`;
	return reviewerMessage(
		`${newerReleaseWords(newer)}${ours === undefined ? '' : `; this is ${ours}`}. ${how}.`
	);
}

/** What the daemon's log says when asking failed; it is said nowhere else. */
export function describeReleaseCheckFailed(reason: string): string {
	return `diff delver could not ask GitHub for its newest release (${reason}); it asks again in a day.`;
}
