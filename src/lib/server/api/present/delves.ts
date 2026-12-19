/**
 * A Delve as the API lists and opens it: its size and summary, what diff
 * delver takes on disk, starting, opening and the start page's choice, and a
 * check for changes or an update.
 */
import {
	type DiffSize,
	describeDiffSize,
	describeBinaryFiles
} from '#lib/core/reports/diff-size.ts';
import type {
	DiffSizeView,
	DiffSummary,
	Storage as StorageView,
	UpdateView,
	ListedDiff,
	Candidate,
	NextSourceOffer,
	OpenResponse,
	StartResponse,
	SuggestResponse,
	ChangeCheckResponse,
	UpdateResponse
} from '#lib/api/schemas.ts';
import type {
	ReportSummary,
	Storage,
	ListedReport,
	OpenOutcome,
	StartOutcome,
	ChangeCheck,
	UpdateOutcome
} from '../../reports/index.ts';
import {
	describeClosedReason,
	describeUnitProgress,
	repositoryLabel
} from '#lib/core/reports/describe-report.ts';
import { pullRequestAddress } from '#lib/core/github/pull-request-address.tiny.ts';
import {
	describePullRequestOnGitHub,
	describePullRequestChange
} from '#lib/core/github/pull-request.ts';
import {
	describeDiskUsage,
	describeDiskUsageInFull,
	describeWhatDeletingFrees,
	describeMeasuredSize
} from '#lib/core/disk-usage/disk-words.ts';
import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { type UpdateSummary, describeUpdate } from '#lib/core/update/update-summary.ts';
import type { SourceCandidate, SuggestedSource } from '../../sources/git/index.ts';
import { formatGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import type { NextSource } from '#lib/core/reports/nothing-left.ts';
// Its errors' messages from their own module, so the app's build does not take in
// the report service, which runs in the daemon.
import { describeReportError } from '../../reports/report-error.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';

/** A diff's size as the API gives it. */
export function diffSizeView(size: DiffSize): DiffSizeView {
	return {
		files: size.files,
		added: size.addedLines,
		removed: size.deletedLines,
		tests: size.testLines
	};
}

export function summaryView(summary: ReportSummary): DiffSummary {
	return {
		id: summary.id,
		title: summary.title,
		repository: summary.repository,
		directory: summary.repositoryPath,
		state:
			summary.state.kind === 'open'
				? { kind: 'open' }
				: { kind: 'closed', reason: describeClosedReason(summary.state.reason) },
		lastActivityAt: summary.lastActivityAt,
		size: diffSizeView(summary.size),
		sizeText: describeDiffSize(summary.size),
		binary: summary.binary ?? null,
		binaryText:
			(summary.binary === undefined ? undefined : describeBinaryFiles(summary.binary)) ?? null,
		progress: summary.progress,
		progressText: describeUnitProgress(summary.progress),
		leftOut: summary.leftOut,
		version: summary.revision,
		pullRequest:
			summary.pullRequest === undefined
				? null
				: {
						address: pullRequestAddress(summary.pullRequest),
						status: summary.pullRequest.status ?? null,
						text: describePullRequestOnGitHub(summary.pullRequest)
					},
		disk:
			summary.disk === undefined
				? null
				: {
						own: summary.disk.own,
						shared: summary.disk.shared,
						text: describeDiskUsage(summary.disk),
						inFull: describeDiskUsageInFull(summary.disk),
						deleting: describeWhatDeletingFrees(summary.disk)
					}
	};
}

/** What diff delver takes on disk, for the Storage page, as last measured. */
export function storageView(storage: Storage, now: Timestamp): StorageView {
	return {
		databaseText: describeMeasuredSize(storage.database, now),
		codeText: describeMeasuredSize(storage.code, now),
		stores: storage.stores.map((store) => ({
			repository: store.repository,
			sizeText: describeMeasuredSize(store.size, now),
			delves: store.delves.map(({ summary, usage }) => summaryView({ ...summary, disk: usage }))
		}))
	};
}

/** What an update that made `version` did, with its words. */
export function updateView(version: RevisionNumber, summary: UpdateSummary): UpdateView {
	return { version, ...summary, text: describeUpdate(summary) };
}

export function listedView(listed: ListedReport): ListedDiff {
	switch (listed.kind) {
		case 'report':
			return {
				kind: 'diff',
				...summaryView(listed),
				branches: listed.pullRequest?.branches ?? null
			};
		case 'damaged':
			return { kind: 'damaged', id: listed.id ?? null, problem: listed.problem };
	}
}

function candidateView(candidate: SourceCandidate): Candidate {
	return { source: formatGitSourceSpec(candidate.spec), description: candidate.description };
}

function nextView(next: NextSource | undefined): NextSourceOffer | null {
	return next === undefined ? null : { source: formatGitSourceSpec(next.spec), offer: next.offer };
}

export function openView(
	outcome: OpenOutcome,
	candidates: readonly SourceCandidate[] = []
): OpenResponse {
	switch (outcome.kind) {
		case 'created':
			return { kind: 'opened', diff: summaryView(outcome.report), resumed: false, update: null };
		case 'resumed':
			return {
				kind: 'opened',
				diff: summaryView(outcome.report),
				resumed: true,
				update:
					outcome.update === undefined ? null : updateView(outcome.report.revision, outcome.update)
			};
		case 'nothing-to-review':
			return {
				kind: 'nothing',
				source: outcome.source,
				reason: outcome.reason,
				leftOut: [...outcome.leftOut],
				next: nextView(outcome.next),
				candidates: candidates.map(candidateView)
			};
	}
}

export function startView(outcome: StartOutcome): StartResponse {
	switch (outcome.kind) {
		case 'opened':
			return openView(outcome.opened, outcome.others);
		case 'choose':
			return {
				kind: 'choose',
				repository: outcome.repository,
				candidates: outcome.candidates.map(candidateView)
			};
		case 'nothing':
			return {
				kind: 'nothing',
				source: null,
				reason: outcome.reason,
				leftOut: [],
				next: null,
				candidates: outcome.candidates.map(candidateView)
			};
		case 'failed':
			return {
				kind: 'failed',
				source: formatGitSourceSpec(outcome.tried.spec),
				description: outcome.tried.description,
				problem: describeReportError(outcome.problem),
				candidates: outcome.others.map(candidateView)
			};
	}
}

export function suggestView(
	suggested: SuggestedSource,
	asked: SuggestResponse['asked'] = null
): SuggestResponse {
	const repo = suggested.repository;
	const repository = repositoryLabel(repo.workTree ?? repo.gitDir);
	const s = suggested.suggestion;
	switch (s.kind) {
		case 'one':
			return {
				repository,
				asked,
				suggestion: {
					kind: 'one',
					candidate: candidateView(s.candidate),
					others: s.others.map(candidateView)
				}
			};
		case 'choose':
			return {
				repository,
				asked,
				suggestion: { kind: 'choose', candidates: s.candidates.map(candidateView) }
			};
		case 'nothing':
			return {
				repository,
				asked,
				suggestion: {
					kind: 'nothing',
					reason: s.reason,
					candidates: s.candidates.map(candidateView)
				}
			};
	}
}

export function changeView(check: ChangeCheck): ChangeCheckResponse {
	switch (check.kind) {
		case 'unchanged':
			return { kind: 'unchanged' };
		case 'changed':
			return {
				kind: 'changed',
				files: check.files,
				reason:
					check.pullRequest === undefined
						? reviewerMessage('What you see here is how they were before.')
						: describePullRequestChange(check.pullRequest)
			};
		case 'updated':
			return { kind: 'updated', version: check.revision };
		case 'nothing-left':
			return { kind: 'nothing-left', reason: check.reason, next: nextView(check.next) };
		case 'report-closed':
			return { kind: 'closed' };
	}
}

export function updateResponseView(outcome: UpdateOutcome): UpdateResponse {
	switch (outcome.kind) {
		case 'updated':
			return {
				kind: 'updated',
				diff: summaryView(outcome.report),
				update: updateView(outcome.report.revision, outcome.summary)
			};
		case 'unchanged':
			return { kind: 'unchanged', diff: summaryView(outcome.report) };
		case 'nothing-left':
			return { kind: 'nothing-left', reason: outcome.reason, next: nextView(outcome.next) };
	}
}
