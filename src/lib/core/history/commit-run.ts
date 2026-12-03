/**
 * A run of commits as a diff's title names it (DESIGN 8.5): how many commits
 * it is, and the subjects of its oldest and newest, such as `3 commits: “Add a
 * discount rate” to “Say which code was used”`.
 *
 * A run is what ticking commits on the choose page opens (`commit-selection.ts`):
 * a single commit id, a range between two commit ids, or from git's empty tree to one. Ids never
 * come to name other commits, so what a run is made of is read once, when its
 * report is opened, and kept with the report. A single commit opened by a name,
 * such as `HEAD~1`, is a run of one too, of the commit its version shows, read
 * again when an update finds the name means another commit.
 *
 * One commit is titled by its short id and subject, `Commit abc1234: “Add
 * prices”`, so two Delves of one repository never read alike and a name that
 * has moved on is never shown as if it still meant that commit.
 */
import { visibleText } from '../hidden-characters.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import { formatCount } from '../viewer/words.ts';
import type { CommitId } from '../commit-id.tiny.ts';
import type { CommitCount } from './commit-count.tiny.ts';
import type { RunSubject } from './run-subject.tiny.ts';
import type { SubjectLine } from './subject-line.tiny.ts';

/** What is kept of a run of commits: enough to name it. */
export interface CommitRun {
	/** How many commits it is, along first parents from its newest to its oldest: at least one. */
	readonly commits: CommitCount;
	/** The subject of its oldest commit; of its only commit when it is one. */
	readonly oldest: RunSubject;
	readonly newest: RunSubject;
	/** Its newest commit; undefined for a run kept before diff delver kept it. */
	readonly newestCommit: CommitId | undefined;
}

/** A commit id as a title shows it: its first seven characters, as git shows one by default. */
export function shortCommitId(commit: CommitId): string {
	return commit.slice(0, 7);
}

/** How long a subject may be in a sentence or a title before it is cut short. */
const SUBJECT_IN_SENTENCE = 60;

/** A subject as a sentence quotes it: with what cannot be seen written out, and cut short if long. */
export function quotedSubject(subject: SubjectLine | RunSubject): string {
	if (subject.trim() === '') return 'a commit with no message';
	const shown = visibleText(subject);
	let kept = '';
	let count = 0;
	for (const character of shown) {
		count += 1;
		if (count < SUBJECT_IN_SENTENCE) kept += character;
	}
	const cut = count > SUBJECT_IN_SENTENCE ? `${kept}…` : shown;
	return `“${cut}”`;
}

/**
 * A run of commits as a title: `3 commits: “Add a discount rate” to “Say which
 * code was used”`, two as `2 commits: “A” and “B”`, one as `Commit abc1234:
 * “A”` (`Commit abc1234, with no message` when it has none), or `1 commit: “A”`
 * when its id was not kept. With `fromFirst`, the run
 * starts at the repository's first commit, and says so: `The first 3 commits:
 * “Start the shop” to “Add prices”`, and `The first commit: “Start the shop”`.
 */
export function describeCommitRun(run: CommitRun, fromFirst: boolean): ReviewerMessage {
	const oldest = quotedSubject(run.oldest);
	const newest = quotedSubject(run.newest);
	if (run.commits <= 1) {
		if (fromFirst) return reviewerMessage(`The first commit: ${newest}`);
		const commit = run.newestCommit;
		const named = commit === undefined ? '1 commit' : `Commit ${shortCommitId(commit)}`;
		if (run.newest.trim() === '') return reviewerMessage(`${named}, with no message`);
		return reviewerMessage(`${named}: ${newest}`);
	}
	const count = formatCount(run.commits);
	const many = fromFirst ? `The first ${count} commits` : `${count} commits`;
	return reviewerMessage(`${many}: ${oldest} ${run.commits === 2 ? 'and' : 'to'} ${newest}`);
}
