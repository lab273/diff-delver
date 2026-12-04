/**
 * Where the changes since a review can start (DESIGN 6.5, "Since when"), pure:
 * every earlier version and every finished review of a Delve, newest first,
 * each with when, as Compare with offers them and the History page's Compare
 * with now links to them; and whether the line under the bar speaks of the
 * last review. A review finished on the version shown is not among them: nothing
 * changed since it. On a version older than the current one there are none.
 */
import type { ReviewNumber } from '../review-number.tiny.ts';
import type { RevisionNumber } from '../revision-number.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import { describeTimeAgo } from '../time-ago.ts';
import type { Timestamp } from '../timestamp.tiny.ts';
import type { SinceStart } from './since-files.ts';

/** An earlier version or a finished review the changes since can start from, with when. */
export type SinceChoice =
	| { readonly kind: 'version'; readonly version: RevisionNumber; readonly at: Timestamp }
	| {
			readonly kind: 'review';
			readonly review: ReviewNumber;
			/** The version it was finished on. */
			readonly version: RevisionNumber;
			readonly at: Timestamp;
	  };

/** A version of the Delve, with when it arrived. */
export interface VersionTime {
	readonly version: RevisionNumber;
	readonly at: Timestamp;
}

/** A finished review, with the version it was finished on and when. */
export interface ReviewTime {
	readonly review: ReviewNumber;
	readonly version: RevisionNumber;
	readonly at: Timestamp;
}

/**
 * The starts the changes since `shown` can have, newest first: the versions
 * before it, and the reviews finished on them, each review before the version
 * it was finished on, as it came after it. None when `shown` is not the
 * Delve's newest version, since the changes since are shown only for that one.
 */
export function sinceChoices(
	versions: readonly VersionTime[],
	reviews: readonly ReviewTime[],
	shown: RevisionNumber
): readonly SinceChoice[] {
	const out: SinceChoice[] = [];
	if (versions.some((v) => v.version > shown)) return out;
	const earlier = versions
		.filter((v) => v.version < shown)
		.toSorted((a, b) => b.version - a.version);
	for (const version of earlier) {
		const finished = reviews
			.filter((r) => r.version === version.version)
			.toSorted((a, b) => b.review - a.review);
		for (const r of finished)
			out.push({ kind: 'review', review: r.review, version: r.version, at: r.at });
		out.push({ kind: 'version', version: version.version, at: version.at });
	}
	return out;
}

/** Where the changes since start when they start from `choice`. */
export function startOfChoice(choice: SinceChoice): SinceStart {
	return choice.kind === 'review'
		? { kind: 'review', review: choice.review }
		: { kind: 'version', version: choice.version };
}

/**
 * The choice as Compare with lists it: "Review 1, finished 2 days ago",
 * "Version 2, from 3 days ago".
 */
export function describeSinceChoice(choice: SinceChoice, now: Timestamp): ReviewerMessage {
	const when = describeTimeAgo(choice.at, now);
	return reviewerMessage(
		choice.kind === 'review'
			? `Review ${String(choice.review)}, finished ${when} on version ${String(choice.version)}`
			: `Version ${String(choice.version)}, from ${when}`
	);
}

/**
 * The last finished review, when the line under the bar speaks of it: it is
 * among the choices, so the Delve has been updated since it was finished.
 */
export function reviewUpdatedSince(
	choices: readonly SinceChoice[],
	latest: ReviewNumber | null
): Extract<SinceChoice, { kind: 'review' }> | undefined {
	if (latest === null) return undefined;
	for (const choice of choices)
		if (choice.kind === 'review' && choice.review === latest) return choice;
	return undefined;
}
