/**
 * What the outline beside a diff says (DESIGN 8.2), short: how much is
 * reviewed, how far each section and file has got, and each file by the
 * shortest name that tells it from the others listed with it.
 */
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import type { PartTally } from './parts.ts';
import { describeChanges, formatCount } from './words.ts';

export interface ProgressWords {
	/** As the outline shows it: "6 of 14 reviewed". */
	readonly short: ReviewerMessage;
	/** In full, read out: "6 of 14 changes reviewed". */
	readonly full: ReviewerMessage;
}

/**
 * How much of what is counted is reviewed. In the changes since a review
 * (DESIGN 6.5), `since` says since when, "review 1", and the words count only
 * what changed since: "4 of 9 changes since review 1 reviewed".
 */
export function describeProgress(reviewed: number, units: number, since?: string): ProgressWords {
	if (since !== undefined) return describeProgressSince(reviewed, units, since);
	if (units === 0) {
		return {
			short: reviewerMessage('Nothing to review'),
			full: reviewerMessage('Nothing to review: every change is ignored')
		};
	}
	const done = reviewed === units;
	return {
		short: reviewerMessage(
			done ? 'Everything reviewed' : `${formatCount(reviewed)} of ${formatCount(units)} reviewed`
		),
		full: reviewerMessage(
			done
				? `Everything reviewed: ${describeChanges(units)}`
				: reviewed === 0
					? `Not started: ${describeChanges(units)} to review`
					: `${formatCount(reviewed)} of ${describeChanges(units)} reviewed`
		)
	};
}

function describeProgressSince(reviewed: number, units: number, since: string): ProgressWords {
	if (units === 0) {
		return {
			short: reviewerMessage(`Nothing to tick since ${since}`),
			full: reviewerMessage(`Nothing changed since ${since} is a change of this version to tick`)
		};
	}
	if (reviewed === units) {
		return {
			short: reviewerMessage(`Everything since ${since} reviewed`),
			full: reviewerMessage(
				`Everything changed since ${since} is reviewed: ${describeChanges(units)}`
			)
		};
	}
	const words = reviewerMessage(
		`${formatCount(reviewed)} of ${describeChanges(units)} since ${since} reviewed`
	);
	return { short: words, full: words };
}

/** How far something has got, for its mark and the words read out with it. */
export type ReviewState = 'done' | 'part' | 'none';

export function reviewState(tally: PartTally): ReviewState {
	if (tally.units > 0 && tally.reviewed === tally.units) return 'done';
	return tally.reviewed > 0 ? 'part' : 'none';
}

/**
 * Each path by its file's name, with as many of its folders before it as tell
 * it from another path with the same name; the same path twice is the same name.
 */
export function shortNames(paths: readonly string[]): readonly string[] {
	const split = paths.map((path) => path.split('/'));
	const takes = paths.map(() => 1);
	const nameOf = (at: number): string =>
		(split[at] ?? []).slice(-Math.max(1, takes[at] ?? 1)).join('/');
	for (;;) {
		const byName = new Map<string, Set<string>>();
		for (const [at, path] of paths.entries()) {
			const name = nameOf(at);
			const known = byName.get(name);
			if (known === undefined) byName.set(name, new Set([path]));
			else known.add(path);
		}
		let longer = false;
		for (const at of paths.keys()) {
			const folders = split[at]?.length ?? 0;
			const taken = takes[at] ?? 1;
			if ((byName.get(nameOf(at))?.size ?? 0) > 1 && taken < folders) {
				takes[at] = taken + 1;
				longer = true;
			}
		}
		if (!longer) return paths.map((_, at) => nameOf(at));
	}
}
