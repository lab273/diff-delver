/**
 * What a run of commits is made of, for its diff's title (`core/history/commit-run.ts`):
 * how many commits it is and the subjects of its oldest and newest.
 *
 * A run is one commit, or a range between two commit ids, `from` the first parent of its
 * oldest commit (or git's empty tree, from the repository's first commit) and
 * `to` its newest: what ticking commits on the choose page opens. A range
 * between two ids written by hand may not be one: `from` may lie off `to`'s
 * first parents, or share no history with it. Then there is no run, and the
 * diff is titled by its source alone.
 *
 * Read once, when the report is opened: ids never come to name other commits.
 * One commit opened by a name, such as `HEAD~1`, is read as the commit its
 * snapshot took (`head`), so an update to another commit reads it again.
 * Only reads the repository; at most three short commands, none of which prints more
 * than a line.
 */
import { parseCommitId, type CommitId } from '#lib/core/commit-id.tiny.ts';
import { commitCountOf } from '#lib/core/history/commit-count.tiny.ts';
import type { CommitRun } from '#lib/core/history/commit-run.ts';
import { runSubjectOf } from '#lib/core/history/run-subject.tiny.ts';
import { subjectLineOf } from '#lib/core/history/subject-line.tiny.ts';
import { isEmptyTreeRevision, type GitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import { gitCwd, gitIn, type LocalRepository } from './local-repository.ts';

const FULL_ID = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;

/** What `log` writes of one commit: its parents, a NUL, and its subject. */
const PARENTS_AND_SUBJECT = '--format=%P%x00%s';

/**
 * Reads the title data for one commit or a first-parent range. One commit is
 * `head`, the commit its snapshot took, or, without it, the commit id it was
 * opened with; a name alone is never read, since it may mean another commit by
 * then. For a range, `from` must be the first parent of the oldest selected
 * commit, or the empty tree when the selection starts at the root. Returns
 * undefined if git cannot read it.
 */
export async function readCommitRun(
	repo: LocalRepository,
	spec: GitSourceSpec,
	head?: CommitId
): Promise<CommitRun | undefined> {
	if (spec.kind === 'commit') {
		const pinned = parseCommitId(spec.revision);
		const commit = head ?? (pinned.ok ? pinned.value : undefined);
		if (commit === undefined) return undefined;
		const logged = await gitIn(repo, gitCwd(repo), [
			'log',
			'--max-count=1',
			'--encoding=UTF-8',
			'--no-show-signature',
			'--format=%s',
			'--end-of-options',
			commit,
			'--'
		]);
		if (!logged.ok) return undefined;
		const subject = runSubjectOf(
			subjectLineOf(logged.value.stdout.toString('utf8').replace(/\n$/, ''))
		);
		return { commits: commitCountOf(1), oldest: subject, newest: subject, newestCommit: commit };
	}
	if (spec.kind !== 'range') return undefined;
	const to = parseCommitId(spec.to);
	if (!to.ok) return undefined;
	const fromNothing = isEmptyTreeRevision(spec.from);
	if (!fromNothing && !FULL_ID.test(spec.from)) return undefined;
	// The commits on `to`'s first parents that `from` does not have.
	const commits = [
		'--first-parent',
		'--end-of-options',
		spec.to,
		...(fromNothing ? [] : [`^${spec.from}`]),
		'--'
	];
	const counted = await gitIn(repo, gitCwd(repo), ['rev-list', '--count', ...commits]);
	if (!counted.ok) return undefined;
	const count = Number(counted.value.stdout.toString('utf8').trim());
	if (!Number.isSafeInteger(count) || count < 1) return undefined;
	const one = async (skip: number): Promise<{ parents: string[]; subject: string } | undefined> => {
		const logged = await gitIn(repo, gitCwd(repo), [
			'log',
			`--skip=${String(skip)}`,
			'--max-count=1',
			'--encoding=UTF-8',
			'--no-show-signature',
			PARENTS_AND_SUBJECT,
			...commits
		]);
		if (!logged.ok) return undefined;
		const [parents, subject] = logged.value.stdout.toString('utf8').replace(/\n$/, '').split('\0');
		if (parents === undefined || subject === undefined) return undefined;
		return { parents: parents.split(' ').filter((p) => p !== ''), subject };
	};
	const oldest = await one(count - 1);
	if (oldest === undefined) return undefined;
	// A run stops where `from` is: at the commit whose first parent it is, or the first commit of all.
	const below = oldest.parents[0];
	if (fromNothing ? below !== undefined : below !== spec.from) return undefined;
	const newest = count === 1 ? oldest : await one(0);
	if (newest === undefined) return undefined;
	return {
		commits: commitCountOf(count),
		oldest: runSubjectOf(subjectLineOf(oldest.subject)),
		newest: runSubjectOf(subjectLineOf(newest.subject)),
		newestCommit: to.value
	};
}
