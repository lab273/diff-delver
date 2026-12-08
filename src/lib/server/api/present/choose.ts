/** The choose page's answers: branches, commits, the size of a run, remotes asked and open pull requests. */
import type { RepositoryBranches, RepositoryPullRequests } from '../../reports/index.ts';
import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
import type {
	HistoryView,
	CommitsView,
	CommitView,
	RunSizeView,
	PullRequestsView,
	RemoteCheckView
} from '#lib/api/schemas.ts';
import { gitHubRepositoryText } from '#lib/core/github/github-repository.ts';
import type { CommitPage, CommitSize, RemoteOutcome } from '../../sources/git/index.ts';
import { describeBinaryFiles } from '#lib/core/reports/diff-size.ts';
import {
	describePullRequestList,
	describeListedTitle,
	describeListedDetails
} from '#lib/core/github/listed-pull-request.ts';
import { formatSourceSpec } from '#lib/core/sources/source-spec.ts';
import { describeRemoteCheckError } from '#lib/core/history/remote-check.ts';

/** The choose page's view of a repository: its branches and when it last fetched. */
export function historyView(found: RepositoryBranches, now: Timestamp): HistoryView {
	const { branches } = found;
	return {
		now,
		repository: found.repository,
		main: branches.main ?? null,
		branches: branches.shown.map((b) => ({
			ref: b.ref,
			committedAt: b.committedAt ?? null,
			current: b.current,
			main: b.main,
			ahead: b.ahead ?? null
		})),
		matching: branches.matching,
		noCommits: found.noCommits,
		remotes: [...branches.remotes],
		gitHub:
			found.gitHub === undefined
				? null
				: {
						remote: found.gitHub.remote,
						repository: gitHubRepositoryText(found.gitHub.repository)
					},
		lastFetch:
			found.lastFetch.kind === 'no-remote'
				? { kind: 'no-remote' }
				: { ...found.lastFetch, remotes: [...found.lastFetch.remotes] }
	};
}

export function commitsView(page: CommitPage): CommitsView {
	return {
		commits: page.commits.map((c) => ({
			commit: c.commit,
			parent: c.parent,
			merge: c.merge,
			subject: c.subject,
			author: c.author,
			committedAt: c.committedAt ?? null,
			size: c.size === undefined ? null : commitSizeView(c.size),
			onMain: c.onMain
		})),
		next: page.next ?? null
	};
}

/** A commit's or a run's size as the API gives it, its binary files in words as a Delve's are. */
function commitSizeView(size: CommitSize): CommitView['size'] {
	return {
		files: size.files,
		added: size.added,
		removed: size.removed,
		tests: size.tests,
		binary: size.binary ?? null,
		binaryText: (size.binary === undefined ? undefined : describeBinaryFiles(size.binary)) ?? null
	};
}

export function runSizeView(size: CommitSize | undefined): RunSizeView {
	return { size: size === undefined ? null : commitSizeView(size) };
}

export function pullRequestsView(found: RepositoryPullRequests, now: Timestamp): PullRequestsView {
	const { repository, pulls } = found;
	return {
		repository: gitHubRepositoryText(repository),
		summary: describePullRequestList(
			pulls.pulls.length,
			pulls.more,
			gitHubRepositoryText(repository)
		),
		pulls: pulls.pulls.map((pull) => ({
			source: formatSourceSpec({
				kind: 'pull-request',
				pullRequest: { repository, number: pull.number }
			}),
			number: pull.number,
			title: describeListedTitle(pull),
			details: describeListedDetails(pull, now),
			draft: pull.draft
		})),
		more: pulls.more
	};
}

export function remoteCheckView(outcomes: readonly RemoteOutcome[]): RemoteCheckView {
	return {
		remotes: outcomes.map((outcome) =>
			outcome.kind === 'compared'
				? {
						kind: 'compared',
						remote: outcome.comparison.remote,
						changed: [...outcome.comparison.changed],
						added: [...outcome.comparison.added]
					}
				: {
						kind: 'failed',
						remote: outcome.error.remote,
						problem: describeRemoteCheckError(outcome.error)
					}
		)
	};
}
