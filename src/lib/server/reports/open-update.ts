/**
 * Opening a source as a report and bringing a report up to date, for the
 * report service (DESIGN 3, 6.1, 6.2): the no-argument start, opening a
 * source or a pull request, resuming its open report or making a new one,
 * checking whether its source has moved on, with the snapshot a check took
 * kept for the update that follows, and making the next revision with
 * everything carried over to it.
 */
import type { PullRequestDetails } from '../sources/github/index.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { CommitId } from '#lib/core/commit-id.tiny.ts';
import { autoIgnore } from '#lib/core/diff/auto-ignore.ts';
import type { Diff } from '#lib/core/diff/diff.ts';
import { filePaths } from '#lib/core/diff/file-diff.ts';
import { initialState, type AssignmentState } from '#lib/core/diff/state.ts';
import type { FileCount } from '#lib/core/file-count.tiny.ts';
import { preferredGitHubRemote, sameGitHubRepository } from '#lib/core/github/github-repository.ts';
import { pullRequestTitleOf } from '#lib/core/github/pull-request-title.tiny.ts';
import {
	describePullRequest,
	describePullRequestNothingToReview,
	pullRequestNothingLeft,
	pullRequestStatus,
	type PullBranches,
	type PullRequestChange,
	type PullRequestRef
} from '#lib/core/github/pull-request.ts';
import type { CommitRun } from '#lib/core/history/commit-run.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { ReportIdentity } from '#lib/core/report-identity.tiny.ts';
import { repositoryNameOf } from '#lib/core/repository-name.tiny.ts';
import {
	describeNothingToReview,
	reportTitle,
	repositoryLabel
} from '#lib/core/reports/describe-report.ts';
import { diffSizeOf, type BinaryFiles } from '#lib/core/reports/diff-size.ts';
import {
	nothingLeft,
	type CommitsSince,
	type NothingLeft
} from '#lib/core/reports/nothing-left.ts';
import { asUnitSets, effectiveOrders, fromUnitSets } from '#lib/core/reports/reading-order.ts';
import { gitReportIdentity, pullRequestReportIdentity } from '#lib/core/reports/report-identity.ts';
import { sourceSpecOf, type Report, type Revision } from '#lib/core/reports/report.ts';
import { andThen, err, ok, type Result } from '#lib/core/result.ts';
import { reviewProgress, unitProgressOf } from '#lib/core/review/progress.ts';
import { NO_MARKS, type ReviewedMarks } from '#lib/core/review/reviewed-marks.ts';
import {
	FIRST_REVISION,
	nextRevisionNumber,
	type RevisionNumber
} from '#lib/core/revision-number.tiny.ts';
import type { SnapshotId } from '#lib/core/snapshot-id.tiny.ts';
import type { SourceIdentity } from '#lib/core/source-identity.tiny.ts';
import type { GitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import type { SourceSpec } from '#lib/core/sources/source-spec.ts';
import { assignmentRowsOf, reviewedRowsOf, unitRowsOf } from '#lib/core/storage/stored-units.ts';
import type { StoreId } from '#lib/core/store-id.tiny.ts';
import { carryNotes } from '#lib/core/update/carry-notes.ts';
import { carryOver, carryUnitSets } from '#lib/core/update/carry-over.ts';
import type { TreeChanges } from '#lib/core/update/line-map.ts';
import type { UpdateSummary } from '#lib/core/update/update-summary.ts';
import type { Queries } from '../db/index.ts';
import { agentNotesOf, insertCarriedNote } from '../db/tables/agent-notes.ts';
import { insertCommitRun, replaceCommitRun } from '../db/tables/commit-runs.ts';
import { insertNewUnitRows } from '../db/tables/new-units.ts';
import { overviewOf, setOverview as storeOverview } from '../db/tables/overviews.ts';
import { writePullRequestInfo } from '../db/tables/pull-requests.ts';
import {
	linkReport,
	insertReport,
	openReportFor,
	reportById,
	setReportRepository,
	setReportState,
	touchReport
} from '../db/tables/reports.ts';
import { replaceReviewedRows } from '../db/tables/reviewed-marks.ts';
import { insertRevisionUpdate } from '../db/tables/revision-updates.ts';
import { insertRevision, linkRevision } from '../db/tables/revisions.ts';
import { sectionsOf } from '../db/tables/sections.ts';
import { insertUnmarkedUnitRows } from '../db/tables/unmarked-units.ts';
import {
	commitsSince,
	locateRepository,
	readCommitRun,
	snapshotGitSource,
	sourceHasChanges,
	sourceIdentity,
	suggestSource,
	type GitSnapshot,
	type LocalRepository
} from '../sources/git/index.ts';
import {
	gitHubRemotesOf,
	pullRequestFingerprint,
	snapshotPullRequest
} from '../sources/github/index.ts';
import {
	checkStoreUsable,
	generatedPaths,
	openSnapshotRef,
	readTreeDiffAround
} from '../store/index.ts';
import { asComparison } from './changes-since.ts';
import { referenceRowsOf, referencesOf } from './cross-references.ts';
import { current, currentAsSeen, currentOpen, type Current } from './current-revision.ts';
import type { DiskUsage } from './disk-usage.ts';
import type { Housekeeping } from './housekeeping.ts';
import type { GitHubAsking, PullRequestChecks } from './pull-request-checks.ts';
import { readingOrdersOf, stepsToStore } from './reading-orders.ts';
import type { ReportError } from './report-error.ts';
import { summaryOf } from './report-summary.ts';
import { stateOf } from './revision-state.ts';
import type { ServiceContext } from './service-context.ts';
import type {
	ChangeCheck,
	OpenOutcome,
	ReportSummary,
	SourceCheck,
	StartOutcome,
	UpdateOutcome
} from './service-types.ts';
import type { SortingWrites } from './sorting-writes.ts';
import { binaryOf, worktreeOf } from './source-reads.ts';
import type { Threads } from './threads.ts';

/** How many times a write is tried again when a new revision appeared while its diff was read. */
const RETRIES = 3;

/** A new snapshot of a report's source and what carrying over to it needs, read from the store. */
interface Prepared {
	readonly taken: GitSnapshot;
	readonly diff: Diff;
	/**
	 * The paths of the files of the current version's diff and of this one,
	 * which `heads` and `bases` are limited to (`readTreeDiffAround`): all the
	 * carry-over looks up.
	 */
	readonly paths: ReadonlySet<RepoPath>;
	readonly heads: TreeChanges;
	readonly bases: TreeChanges;
	readonly generated: ReadonlySet<RepoPath>;
	readonly binary: BinaryFiles;
}

/** What a look at the source found, against the report's current revision. */
type Probe =
	| { readonly kind: 'unchanged' }
	| ({ readonly kind: 'nothing-left' } & NothingLeft)
	| { readonly kind: 'changed'; readonly prepared: Prepared };

/**
 * The last check of a report's source, for its current revision and the
 * fingerprint it saw. For a change it keeps the snapshot it took, so the
 * update that follows uses it instead of taking another.
 */
interface Remembered {
	readonly revision: Revision['id'];
	readonly fingerprint: SourceIdentity;
	readonly outcome: SourceCheck;
	readonly prepared: Prepared | undefined;
}

/** What a look at a report's source before any snapshot found: its fingerprint, or that nothing is left. */
type Look = { readonly refreshed?: Report['source'] } & (
	| { readonly kind: 'fingerprint'; readonly fingerprint: SourceIdentity }
	| ({ readonly kind: 'nothing-left' } & NothingLeft)
);

/**
 * Whether the repository is a clone of the pull request's repository on
 * GitHub, whose objects opening it may borrow; `NotACloneOf` when it is not.
 */
async function cloneOf(
	repo: LocalRepository,
	pullRequest: PullRequestRef
): Promise<Result<void, ReportError>> {
	const remotes = await gitHubRemotesOf(repo);
	if (!remotes.ok) return remotes;
	if (remotes.value.some((r) => sameGitHubRepository(r.repository, pullRequest.repository))) {
		return ok(undefined);
	}
	return err({
		kind: 'NotACloneOf',
		directory: worktreeOf(repo),
		wanted: pullRequest.repository,
		found: preferredGitHubRemote(remotes.value)?.repository
	});
}

/** What writing an update did: made the next revision, or found the current one had changed. */
type Written =
	| 'stale'
	| {
			readonly report: ReportSummary;
			readonly revision: Revision;
			readonly summary: UpdateSummary;
	  };

/** What `carryOver` needs, from the current revision and the snapshot prepared for the next. */
function carryOverInput(
	diff: Diff,
	state: AssignmentState,
	marks: ReviewedMarks,
	prepared: Prepared
): Parameters<typeof carryOver>[0] {
	return {
		previous: { diff, state, marks },
		diff: prepared.diff,
		heads: prepared.heads,
		bases: prepared.bases,
		autoIgnore: { markedGenerated: prepared.generated }
	};
}

function branchesOf(details: PullRequestDetails): PullBranches {
	return { base: details.base.branch, head: details.fromFork ? null : details.head.branch };
}

export class OpenUpdate {
	readonly #context: ServiceContext;
	/** Every write of a revision's sorting, counted. */
	readonly #sorting: SortingWrites;
	/** What each Delve takes on disk, measured again when a store changes. */
	readonly #disk: DiskUsage;
	/** What GitHub last said of each pull request, and its refusals. */
	readonly #pullRequestChecks: PullRequestChecks;
	/** Tidying the stores: the snapshots held from it, and those discarded. */
	readonly #housekeeping: Housekeeping;
	/** The threads of earlier reviews, followed to each version an update makes. */
	readonly #threads: Threads;
	readonly #checks = new Map<ReportId, Remembered>();
	/** Checks under way, by report and revision, so callers at the same time share one. */
	readonly #checking = new Map<string, Promise<Result<SourceCheck, ReportError>>>();

	constructor(
		context: ServiceContext,
		sorting: SortingWrites,
		disk: DiskUsage,
		pullRequestChecks: PullRequestChecks,
		housekeeping: Housekeeping,
		threads: Threads
	) {
		this.#context = context;
		this.#sorting = sorting;
		this.#disk = disk;
		this.#pullRequestChecks = pullRequestChecks;
		this.#housekeeping = housekeeping;
		this.#threads = threads;
	}

	/**
	 * The no-argument start (DESIGN 3): opens what a person most plausibly wants
	 * to review in `directory`, or says what to choose between, or why there is
	 * nothing.
	 */
	async start(directory: AbsolutePath): Promise<Result<StartOutcome, ReportError>> {
		const suggested = await suggestSource(directory, this.#context.repository);
		if (!suggested.ok) return suggested;
		const { repository, suggestion } = suggested.value;
		switch (suggestion.kind) {
			case 'one': {
				const opened = await this.#openIn(repository, suggestion.candidate.spec);
				return ok(
					opened.ok
						? { kind: 'opened', opened: opened.value, others: suggestion.others }
						: {
								kind: 'failed',
								tried: suggestion.candidate,
								problem: opened.error,
								others: suggestion.others
							}
				);
			}
			case 'choose':
				return ok({
					kind: 'choose',
					repository: repositoryLabel(worktreeOf(repository)),
					candidates: suggestion.candidates
				});
			case 'nothing':
				return ok({
					kind: 'nothing',
					reason: suggestion.reason,
					candidates: suggestion.candidates
				});
		}
	}

	/**
	 * Whether a source can be opened in the repository at `directory`, without
	 * making a report: for the page that says why it could not be opened, which
	 * may be reloaded any number of times. Says what is wrong as `open` would,
	 * such as a branch git does not know, or else whether the source has changes
	 * to review. Cheap: no snapshot is taken, nothing is written to the store, and
	 * the repository is only read (`sourceHasChanges`).
	 */
	async checkSource(
		directory: AbsolutePath,
		spec: GitSourceSpec
	): Promise<Result<'changes' | 'nothing', ReportError>> {
		const repo = await locateRepository(directory, this.#context.repository);
		if (!repo.ok) return repo;
		const changes = await sourceHasChanges(repo.value, spec);
		if (!changes.ok) return changes;
		// Opening it would also need its store: say so if that cannot be made.
		const usable = await checkStoreUsable(this.#context.dataDirectory, repo.value.storeId);
		if (!usable.ok) return usable;
		return ok(changes.value ? 'changes' : 'nothing');
	}

	/**
	 * Opens a source in the repository at `directory`: resumes its open report,
	 * or takes a snapshot and makes a new report with revision 1, everything
	 * uncategorised except what the built-in rules ignore.
	 */
	async open(directory: AbsolutePath, spec: SourceSpec): Promise<Result<OpenOutcome, ReportError>> {
		const repo = await locateRepository(directory, this.#context.repository);
		if (!repo.ok) return repo;
		if (spec.kind === 'pull-request') {
			// A pull request is opened from a clone of its repository, whose objects it borrows.
			const clone = await cloneOf(repo.value, spec.pullRequest);
			if (!clone.ok) return clone;
		}
		return this.#openIn(repo.value, spec);
	}

	/** Follow a pull request without making a new version. Both saved trees must
	 * match, even when the local version was taken before its changes were committed.
	 * Recheck the source, version and unique open report inside the final write. */
	async linkPullRequest(
		id: ReportId,
		seen: RevisionNumber,
		pullRequest: PullRequestRef
	): Promise<Result<ReportSummary, ReportError>> {
		const identity = pullRequestReportIdentity(pullRequest);
		const check = (q: Queries): Result<Current, ReportError> => {
			const found = currentAsSeen(q, id, seen);
			if (!found.ok) return found;
			const { report } = found.value;
			if (report.identity === identity) return found;
			if (report.source.kind === 'github')
				return err({ kind: 'CannotLinkPullRequest', reason: 'linked' });
			const other = openReportFor(q, identity);
			if (!other.ok) return other;
			if (other.value !== undefined)
				return err({ kind: 'CannotLinkPullRequest', reason: 'duplicate' });
			return found;
		};
		const found = this.#context.db.read(check);
		if (!found.ok) return found;
		const { report } = found.value;
		if (report.identity === identity) return ok(summaryOf(report, found.value.revision));
		const saved = await this.#context.snapshotOf(report, found.value.revision);
		if (!saved.ok) return saved;
		const repo = await this.repositoryOf(report);
		if (!repo.ok) return repo;
		const clone = await cloneOf(repo.value, pullRequest);
		if (!clone.ok) return clone;
		const details = await this.#pullRequestChecks.details(pullRequest, 'person');
		if (!details.ok) return details;
		const { state, title, description } = details.value;
		if (state !== 'open') return err({ kind: 'CannotLinkPullRequest', reason: state });
		const taken = await this.#takeSnapshot(
			repo.value,
			{ kind: 'pull-request', pullRequest },
			report.store
		);
		if (!taken.ok) return taken;
		const { snapshot, baseCommit, headCommit, baseRef, identity: fingerprint } = taken.value;
		const written = this.#context.db.write((q): Result<ReportSummary, ReportError> => {
			const now = check(q);
			if (!now.ok) return now;
			const { report, revision } = now.value;
			if (report.identity === identity) return ok(summaryOf(report, revision));
			if (fingerprint !== pullRequestFingerprint(details.value))
				return err({ kind: 'CannotLinkPullRequest', reason: 'moved' });
			if (snapshot.base !== revision.baseTree)
				return err({ kind: 'CannotLinkPullRequest', reason: 'base' });
			if (snapshot.head !== revision.headTree)
				return err({ kind: 'CannotLinkPullRequest', reason: 'head' });
			const source: Extract<Report['source'], { kind: 'github' }> = {
				kind: 'github',
				pullRequest,
				status: pullRequestStatus(details.value),
				branches: branchesOf(details.value),
				title,
				description
			};
			const linked = { ...report, identity, source, lastActivityAt: this.#context.clock.now() };
			const matched = { ...revision, baseCommit, headCommit, baseRef, fingerprint };
			replaceCommitRun(q, id, undefined);
			linkReport(q, linked);
			this.#disk.storeChanged(revision.store);
			linkRevision(q, matched);
			return ok(summaryOf(linked, matched));
		});
		await this.#housekeeping.discard(snapshot.store, snapshot.id);
		if (written.ok) await this.forget(id);
		return written;
	}

	/**
	 * Whether the report's source has moved on since its current revision
	 * (DESIGN 6.2). The fingerprint is checked first; only when it differs is a
	 * snapshot taken, and its trees compared, before saying yes. A source with
	 * nothing left to review is reported with where its changes most likely
	 * went; the report is not closed, so it never closes under its reader
	 * (DESIGN 6.1). The repository is only read.
	 */
	async checkForChanges(
		id: ReportId,
		seen?: RevisionNumber
	): Promise<Result<ChangeCheck, ReportError>> {
		const found = this.#context.db.read((q) => current(q, id));
		if (!found.ok) return found;
		const { report, revision } = found.value;
		// A page showing an older revision must say so before anything else.
		if (seen !== undefined && seen !== revision.number) {
			return ok({ kind: 'updated', revision: revision.number });
		}
		if (report.state.kind === 'closed') return ok({ kind: 'report-closed' });
		// Several pages, or one that got the focus and became visible at once, share one look.
		const key = `${report.id}/${revision.id}/${report.identity}`;
		const under = this.#checking.get(key);
		if (under !== undefined) return under;
		const checking = (async (): Promise<Result<SourceCheck, ReportError>> => {
			const repo = await this.repositoryOf(report);
			return repo.ok ? this.#check(found.value, repo.value) : repo;
		})();
		this.#checking.set(key, checking);
		try {
			return await checking;
		} finally {
			this.#checking.delete(key);
		}
	}

	/**
	 * Brings an open report up to date with its source, when asked (DESIGN 6.2):
	 * takes a new snapshot, or uses the one `checkForChanges` took when it is
	 * still the one needed, and when its trees differ from the current
	 * revision's, makes the next revision with the sections, the sorting and the
	 * reviewed marks carried over, in one transaction. Makes nothing when the
	 * source has not changed, or has nothing left to review. A closed report is
	 * not updated. The repository is only read.
	 */
	async update(id: ReportId): Promise<Result<UpdateOutcome, ReportError>> {
		const found = this.#context.db.read((q) => currentOpen(q, id));
		if (!found.ok) return found;
		const repo = await this.repositoryOf(found.value.report);
		if (!repo.ok) return repo;
		return this.#update(id, repo.value);
	}

	/**
	 * Takes a snapshot of a source, held from tidying until a revision refers to
	 * it or it is discarded. A git source's goes into its repository's store; a
	 * pull request's into `store`, its Delve's own, which may be another clone's
	 * (`#pullRequestRepository`), so every version of the Delve is in one store.
	 */
	async #takeSnapshot(
		repo: LocalRepository,
		spec: SourceSpec,
		store: StoreId
	): Promise<Result<GitSnapshot, ReportError>> {
		let take: (id: SnapshotId) => Promise<Result<GitSnapshot, ReportError>>;
		let into = repo.storeId;
		if (spec.kind === 'pull-request') {
			// Of what GitHub said just before, which every caller has asked.
			const details = await this.#pullRequestChecks.details(spec.pullRequest, 'just-asked');
			if (!details.ok) return details;
			into = store;
			take = (id) =>
				snapshotPullRequest(
					this.#context.dataDirectory,
					repo,
					store,
					details.value,
					this.#context.github,
					id
				);
		} else {
			take = (id) => snapshotGitSource(this.#context.dataDirectory, repo, spec, id);
		}
		const id = this.#context.ids.snapshotId();
		this.#housekeeping.hold(into, id);
		const taken = await take(id);
		if (!taken.ok) this.#housekeeping.release(into, id);
		return taken;
	}

	/**
	 * The source of a new report of `spec`, with what it is named by; `head` is
	 * the commit its snapshot took, which names one commit.
	 */
	async #reportSourceOf(
		repo: LocalRepository,
		spec: SourceSpec,
		head: CommitId | undefined
	): Promise<Report['source']> {
		if (spec.kind !== 'pull-request') {
			return { kind: 'git', spec, run: await readCommitRun(repo, spec, head) };
		}
		const kept = this.#pullRequestChecks.kept(spec.pullRequest);
		return {
			kind: 'github',
			pullRequest: spec.pullRequest,
			branches: kept && branchesOf(kept),
			status: kept === undefined ? undefined : pullRequestStatus(kept),
			title: kept?.title ?? pullRequestTitleOf(''),
			description: kept?.description
		};
	}

	/**
	 * A look at the report's source before any snapshot: its fingerprint now,
	 * or, for a pull request that has been merged or closed, that nothing is
	 * left. A pull request is asked of GitHub as `asking` says; a new status, title or
	 * description is kept.
	 */
	async #lookAt(
		report: Report,
		repo: LocalRepository,
		asking: GitHubAsking
	): Promise<Result<Look, ReportError>> {
		const { source } = report;
		if (source.kind === 'git') {
			const fingerprint = await sourceIdentity(repo, source.spec);
			return fingerprint.ok
				? ok({ kind: 'fingerprint', fingerprint: fingerprint.value })
				: fingerprint;
		}
		const details = await this.#pullRequestChecks.details(source.pullRequest, asking);
		if (!details.ok) return details;
		const { title, description, state } = details.value;
		const status = pullRequestStatus(details.value);
		const branches = branchesOf(details.value);
		const refreshed = { ...source, title, description, status, branches };
		if (
			branches.base !== source.branches?.base ||
			branches.head !== source.branches.head ||
			status !== source.status ||
			title !== source.title ||
			description !== source.description
		) {
			const kept = this.#context.db.write((q) => {
				writePullRequestInfo(q, report.id, refreshed);
				return ok(undefined);
			});
			if (!kept.ok) return kept;
		}
		if (state !== 'open')
			return ok({
				kind: 'nothing-left',
				refreshed,
				...pullRequestNothingLeft(source.pullRequest, state)
			});
		return ok({
			kind: 'fingerprint',
			refreshed,
			fingerprint: pullRequestFingerprint(details.value)
		});
	}

	async #openIn(
		repo: LocalRepository,
		spec: SourceSpec
	): Promise<Result<OpenOutcome, ReportError>> {
		const identity =
			spec.kind === 'pull-request'
				? pullRequestReportIdentity(spec.pullRequest)
				: gitReportIdentity({ store: repo.storeId, spec, worktree: worktreeOf(repo) });
		const existing = this.#context.db.read((q) =>
			andThen(openReportFor(q, identity), (report) =>
				report === undefined ? ok(undefined) : current(q, report.id)
			)
		);
		if (!existing.ok) return existing;
		if (existing.value === undefined) return this.#create(repo, spec, identity, undefined);
		const { report, revision } = existing.value;
		const readable = await this.#context.snapshotOf(report, revision);
		if (readable.ok) {
			if (report.source.kind === 'git') return this.#resume(existing.value, repo);
			const own = await this.#pullRequestRepository(report, repo);
			return own.ok ? this.#resume(own.value.found ?? existing.value, own.value.repo) : own;
		}
		if (readable.error.kind !== 'SnapshotGone') return readable;
		// Its snapshot is gone, so it can never be shown: close it and start again.
		const closed = this.#context.db.write((q) => {
			setReportState(
				q,
				report.id,
				{ kind: 'closed', reason: 'snapshot-gone' },
				this.#context.clock.now()
			);
			return ok(undefined);
		});
		if (!closed.ok) return closed;
		await this.forget(report.id);
		return this.#create(repo, spec, identity, report.id);
	}

	/**
	 * Resumes the source's open report, bringing it up to date first, since
	 * opening a source is a request to see its files as they are now (DESIGN
	 * 6.2); when its source has nothing left to review, closes it instead
	 * (DESIGN 6.1: it closes when its source is next opened and has nothing to
	 * review) and says so.
	 */
	async #resume(found: Current, repo: LocalRepository): Promise<Result<OpenOutcome, ReportError>> {
		const updated = await this.#update(found.report.id, repo);
		if (!updated.ok) return updated;
		switch (updated.value.kind) {
			case 'unchanged':
				return ok({ kind: 'resumed', report: updated.value.report, update: undefined });
			case 'updated':
				return ok({
					kind: 'resumed',
					report: updated.value.report,
					update: updated.value.summary
				});
			case 'nothing-left': {
				const { next } = updated.value;
				const closed = this.#context.db.write((q) =>
					andThen(reportById(q, found.report.id), (report): Result<void, ReportError> => {
						// A local source that became empty can have been linked while we checked it.
						if (report !== undefined && report.identity !== found.report.identity)
							return err({ kind: 'RevisionChangedWhileSaving', report: report.id });
						if (report?.state.kind === 'open') {
							setReportState(
								q,
								found.report.id,
								{ kind: 'closed', reason: 'source-empty' },
								this.#context.clock.now()
							);
						}
						return ok(undefined);
					})
				);
				if (!closed.ok) return closed;
				await this.forget(found.report.id);
				return ok({
					kind: 'nothing-to-review',
					source: reportTitle(found.report.source),
					reason:
						found.report.source.kind === 'git'
							? describeNothingToReview(found.report.source.spec)
							: updated.value.reason,
					leftOut: [],
					closed: found.report.id,
					next
				});
			}
		}
	}

	/** A new report of the source; `replacing` is the open report just closed for it, if any. */
	async #create(
		repo: LocalRepository,
		spec: SourceSpec,
		identity: ReportIdentity,
		replacing: ReportId | undefined
	): Promise<Result<OpenOutcome, ReportError>> {
		if (spec.kind === 'pull-request') {
			// Asked now, since opening it is a request to see it as it is.
			const details = await this.#pullRequestChecks.details(spec.pullRequest, 'person');
			if (!details.ok) return details;
			const { state, title } = details.value;
			if (state !== 'open') {
				return ok({
					kind: 'nothing-to-review',
					source: describePullRequest(spec.pullRequest, title),
					reason: describePullRequestNothingToReview(state),
					leftOut: [],
					closed: replacing,
					next: undefined
				});
			}
		}
		const taken = await this.#takeSnapshot(repo, spec, repo.storeId);
		if (!taken.ok) return taken;
		const { snapshot } = taken.value;
		const discard = async <T>(result: Result<T, ReportError>): Promise<Result<T, ReportError>> => {
			await this.#housekeeping.discard(snapshot.store, snapshot.id);
			return result;
		};
		const diff = await this.#context.diffOf(snapshot);
		if (!diff.ok) return discard(diff);
		// A run of commits, or one commit, is named by its commits, read now and kept with the report.
		const source = await this.#reportSourceOf(repo, spec, taken.value.headCommit);
		if (diff.value.files.length === 0) {
			return discard(
				ok({
					kind: 'nothing-to-review',
					source: reportTitle(source),
					reason:
						spec.kind === 'pull-request'
							? describePullRequestNothingToReview('open')
							: describeNothingToReview(spec),
					leftOut: taken.value.leftOut,
					closed: replacing,
					next: undefined
				})
			);
		}
		const generated = await generatedPaths(
			snapshot,
			diff.value.files.map((f) => f.file.path)
		);
		if (!generated.ok) return discard(generated);
		const sorted = autoIgnore(diff.value, initialState(diff.value), {
			markedGenerated: generated.value
		});
		const binary = await binaryOf(snapshot, diff.value);
		if (!binary.ok) return discard(binary);
		const now = this.#context.clock.now();
		const report: Report = {
			id: this.#context.ids.reportId(),
			identity,
			source,
			store: repo.storeId,
			repositoryName: repositoryNameOf(repo.commonDir),
			repositoryPath: worktreeOf(repo),
			state: { kind: 'open' },
			createdAt: now,
			lastActivityAt: now
		};
		const revision: Revision = {
			id: this.#context.ids.revisionId(),
			report: report.id,
			number: FIRST_REVISION,
			store: snapshot.store.id,
			snapshot: snapshot.id,
			baseTree: snapshot.base,
			headTree: snapshot.head,
			fingerprint: taken.value.identity,
			baseCommit: taken.value.baseCommit,
			headCommit: taken.value.headCommit,
			baseRef: taken.value.baseRef,
			leftOut: taken.value.leftOut,
			takenAt: now,
			size: diffSizeOf(diff.value, sorted.state),
			binary: binary.value,
			progress: unitProgressOf(reviewProgress(diff.value, sorted.state, NO_MARKS, 'sections'))
		};
		const written = this.#context.db.write((q) =>
			andThen(openReportFor(q, identity), (raced): Result<ReportId | undefined, ReportError> => {
				// Another copy of diff delver opened the same source first: use its report.
				if (raced !== undefined) return ok(raced.id);
				insertReport(q, report);
				insertRevision(q, revision);
				this.#disk.storeChanged(revision.store);
				this.#sorting.replaceAssignmentRows(
					q,
					revision.id,
					'all',
					assignmentRowsOf(diff.value, sorted.state)
				);
				return ok(undefined);
			})
		);
		if (!written.ok) return discard(written);
		if (written.value !== undefined) {
			const other = written.value;
			const found = this.#context.db.read((q) => current(q, other));
			if (!found.ok) return discard(found);
			return discard(await this.#resume(found.value, repo));
		}
		// Its revision refers to it now.
		this.#housekeeping.release(snapshot.store.id, snapshot.id);
		return ok({
			kind: 'created',
			report: summaryOf(report, revision),
			autoIgnored: sorted.ignored,
			closed: replacing
		});
	}

	/**
	 * The report's repository, if it is still the one the report was opened in:
	 * for a git source, the same repository; for a pull request, still a clone
	 * of its repository on GitHub.
	 */
	async repositoryOf(report: Report): Promise<Result<LocalRepository, ReportError>> {
		const repo = await locateRepository(report.repositoryPath, this.#context.repository);
		if (!repo.ok) return repo;
		const same =
			report.source.kind === 'github'
				? (await cloneOf(repo.value, report.source.pullRequest)).ok
				: repo.value.storeId === report.store;
		return same ? repo : err({ kind: 'RepositoryReplaced', path: report.repositoryPath });
	}

	/**
	 * The clone a pull request's Delve is updated through when it is opened from
	 * `opened`: its own repository while that is there, so the page's checks and
	 * every update use the same one; or else `opened`, which it then moves to,
	 * with `found` its report as moved. The snapshots stay in the Delve's store
	 * either way, so what was sorted and ticked is carried over.
	 */
	async #pullRequestRepository(
		report: Report,
		opened: LocalRepository
	): Promise<Result<{ repo: LocalRepository; found: Current | undefined }, ReportError>> {
		const own = await this.repositoryOf(report);
		if (own.ok) return ok({ repo: own.value, found: undefined });
		const moved = this.#context.db.write((q) => {
			setReportRepository(q, report.id, {
				name: repositoryNameOf(opened.commonDir),
				path: worktreeOf(opened)
			});
			return current(q, report.id);
		});
		return moved.ok ? ok({ repo: opened, found: moved.value }) : moved;
	}

	async #check(found: Current, repo: LocalRepository): Promise<Result<SourceCheck, ReportError>> {
		const { report, revision } = found;
		const look = await this.#lookAt(report, repo, 'check');
		if (!look.ok) return look;
		if (look.value.kind === 'nothing-left') {
			const { reason, next } = look.value;
			return ok({ kind: 'nothing-left', reason, next });
		}
		const { fingerprint } = look.value;
		if (fingerprint === revision.fingerprint) return ok({ kind: 'unchanged' });
		const remembered = this.#checks.get(report.id);
		if (remembered?.revision === revision.id && remembered.fingerprint === fingerprint) {
			return ok(remembered.outcome);
		}
		const probe = await this.#probe(found, repo, fingerprint);
		if (!probe.ok) return probe;
		const remember = async (
			outcome: SourceCheck,
			prepared: Prepared | undefined
		): Promise<Result<SourceCheck, ReportError>> => {
			await this.#remember(report.id, {
				revision: revision.id,
				fingerprint,
				outcome,
				prepared
			});
			return ok(outcome);
		};
		switch (probe.value.kind) {
			case 'unchanged':
				return remember({ kind: 'unchanged' }, undefined);
			case 'nothing-left':
				return remember(probe.value, undefined);
			case 'changed': {
				const { prepared } = probe.value;
				const files = await this.#filesChanged(found, prepared);
				if (!files.ok) {
					await this.#housekeeping.discard(
						prepared.taken.snapshot.store,
						prepared.taken.snapshot.id
					);
					return files;
				}
				const pullRequest: PullRequestChange | undefined =
					report.source.kind === 'git'
						? undefined
						: prepared.taken.headCommit === revision.headCommit
							? 'base'
							: 'pushed';
				return remember(
					{
						kind: 'changed',
						files: files.value,
						...(pullRequest === undefined ? {} : { pullRequest })
					},
					prepared
				);
			}
		}
	}

	/**
	 * Looks at the source against the current revision, with a new snapshot or
	 * the one the last check kept when it is still the one needed (which it
	 * then hands over): unchanged, nothing left to review, or changed, with what
	 * carrying over needs. A snapshot that is not handed over is deleted.
	 */
	async #probe(
		found: Current,
		repo: LocalRepository,
		fingerprint: SourceIdentity
	): Promise<Result<Probe, ReportError>> {
		const { report, revision } = found;
		const kept = await this.#keptProbe(report.id, revision.id, fingerprint);
		if (kept !== undefined) return ok({ kind: 'changed', prepared: kept });
		const spec = sourceSpecOf(report.source);
		const taken = await this.#takeSnapshot(repo, spec, report.store);
		if (!taken.ok) return taken;
		const { snapshot } = taken.value;
		const discard = async <T>(result: Result<T, ReportError>): Promise<Result<T, ReportError>> => {
			await this.#housekeeping.discard(snapshot.store, snapshot.id);
			return result;
		};
		if (snapshot.base === revision.baseTree && snapshot.head === revision.headTree) {
			return discard(ok({ kind: 'unchanged' }));
		}
		const diff = await this.#context.diffOf(snapshot);
		if (!diff.ok) return discard(diff);
		if (diff.value.files.length === 0) {
			if (spec.kind === 'pull-request') {
				return discard(
					ok({ kind: 'nothing-left', ...pullRequestNothingLeft(spec.pullRequest, 'open') })
				);
			}
			const uncommitted = spec.kind === 'working-tree' || spec.kind === 'staged';
			const since: CommitsSince = uncommitted
				? await commitsSince(repo, revision.baseCommit)
				: { kind: 'unknown' };
			return discard(ok({ kind: 'nothing-left', ...nothingLeft(spec, since) }));
		}
		// The carry-over looks up only the files of the two versions' diffs, so
		// only theirs are read, however far the main branch moved elsewhere.
		const previous = await this.#context.contentOf(report, revision);
		if (!previous.ok) return discard(previous);
		const paths = new Set<RepoPath>();
		for (const version of [previous.value.diff, diff.value]) {
			for (const file of version.files) for (const path of filePaths(file.file)) paths.add(path);
		}
		const related = revision.store === snapshot.store.id;
		const changes = async (from: Revision['headTree'], to: Revision['headTree']) => {
			if (!related) return ok<TreeChanges>({ kind: 'unrelated' });
			const files = await readTreeDiffAround(
				snapshot.store,
				from,
				to,
				paths,
				this.#context.mostDiffBytes
			);
			return files.ok ? ok<TreeChanges>({ kind: 'diff', files: files.value }) : files;
		};
		const heads = await changes(revision.headTree, snapshot.head);
		if (!heads.ok) return discard(asComparison(heads, 'update', report.id));
		const bases = await changes(revision.baseTree, snapshot.base);
		if (!bases.ok) return discard(asComparison(bases, 'update', report.id));
		const generated = await generatedPaths(
			snapshot,
			diff.value.files.map((f) => f.file.path)
		);
		if (!generated.ok) return discard(generated);
		const binary = await binaryOf(snapshot, diff.value);
		if (!binary.ok) return discard(binary);
		return ok({
			kind: 'changed',
			prepared: {
				taken: taken.value,
				diff: diff.value,
				paths,
				heads: heads.value,
				bases: bases.value,
				generated: generated.value,
				binary: binary.value
			}
		});
	}

	/** How many files an update to `prepared` would change, from the current revision's state. */
	async #filesChanged(found: Current, prepared: Prepared): Promise<Result<FileCount, ReportError>> {
		const previous = await this.#context.contentOf(found.report, found.revision);
		if (!previous.ok) return previous;
		const { diff } = previous.value;
		return this.#context.db.read((q) =>
			andThen(stateOf(q, found.revision, diff), ({ state, marks }) =>
				ok(carryOver(carryOverInput(diff, state, marks, prepared)).summary.filesChanged)
			)
		);
	}

	/**
	 * The snapshot the last check kept for this revision and fingerprint, taken
	 * out of the memory so nothing else uses or deletes it; undefined when there
	 * is none, or it has gone from the store since.
	 */
	async #keptProbe(
		id: ReportId,
		revision: Revision['id'],
		fingerprint: SourceIdentity
	): Promise<Prepared | undefined> {
		const remembered = this.#checks.get(id);
		const prepared = remembered?.prepared;
		if (
			remembered?.revision !== revision ||
			remembered.fingerprint !== fingerprint ||
			prepared === undefined
		) {
			return undefined;
		}
		this.#checks.set(id, { ...remembered, prepared: undefined });
		const still = await openSnapshotRef(this.#context.dataDirectory, {
			store: prepared.taken.snapshot.store.id,
			snapshot: prepared.taken.snapshot.id
		});
		return still.ok ? prepared : undefined;
	}

	/** Remembers a check, deleting the snapshot an earlier one kept unless it is the same. */
	async #remember(id: ReportId, entry: Remembered): Promise<void> {
		const earlier = this.#checks.get(id)?.prepared;
		this.#checks.set(id, entry);
		if (earlier !== undefined && earlier.taken.snapshot.id !== entry.prepared?.taken.snapshot.id) {
			await this.#housekeeping.discard(earlier.taken.snapshot.store, earlier.taken.snapshot.id);
		}
	}

	/** Forgets a report's last check, deleting the snapshot it kept. */
	async forget(id: ReportId): Promise<void> {
		const prepared = this.#checks.get(id)?.prepared;
		this.#checks.delete(id);
		if (prepared !== undefined) {
			await this.#housekeeping.discard(prepared.taken.snapshot.store, prepared.taken.snapshot.id);
		}
	}

	/** See `update`; the repository is the report's, already checked. */
	async #update(id: ReportId, repo: LocalRepository): Promise<Result<UpdateOutcome, ReportError>> {
		const titled = await this.#keepCommitTitle(id, repo);
		if (!titled.ok) return titled;
		for (let attempt = 0; ; attempt += 1) {
			const found = this.#context.db.read((q) => currentOpen(q, id));
			if (!found.ok) return found;
			const { revision } = found.value;
			// Asked for by a person, so GitHub is asked again.
			const look = await this.#lookAt(found.value.report, repo, 'person');
			if (!look.ok) return look;
			const report = {
				...found.value.report,
				source: look.value.refreshed ?? found.value.report.source
			};
			const unchanged = (): Result<UpdateOutcome, ReportError> =>
				ok({ kind: 'unchanged', report: summaryOf(report, revision) });
			if (look.value.kind === 'nothing-left') {
				const { reason, next } = look.value;
				return ok({ kind: 'nothing-left', report: summaryOf(report, revision), reason, next });
			}
			const { fingerprint } = look.value;
			if (fingerprint === revision.fingerprint) return unchanged();
			const probe = await this.#probe(found.value, repo, fingerprint);
			if (!probe.ok) return probe;
			if (probe.value.kind === 'unchanged') {
				await this.#remember(id, {
					revision: revision.id,
					fingerprint,
					outcome: { kind: 'unchanged' },
					prepared: undefined
				});
				return unchanged();
			}
			if (probe.value.kind === 'nothing-left') {
				const { reason, next } = probe.value;
				return ok({ kind: 'nothing-left', report: summaryOf(report, revision), reason, next });
			}
			const { prepared } = probe.value;
			const { snapshot } = prepared.taken;
			// One commit opened by a name now means another, read for its title.
			const source = report.source;
			const run =
				source.kind === 'git' && source.spec.kind === 'commit'
					? { run: await readCommitRun(repo, source.spec, prepared.taken.headCommit) }
					: undefined;
			const written = await this.#writeUpdate(found.value, prepared, run);
			if (!written.ok || written.value === 'stale') {
				await this.#housekeeping.discard(snapshot.store, snapshot.id);
				if (!written.ok) return written;
				if (attempt + 1 >= RETRIES) return err({ kind: 'RevisionChangedWhileSaving', report: id });
				continue;
			}
			const made = written.value;
			await this.#threads.followOrLog(found.value.report, made.revision, {
				from: revision.id,
				paths: prepared.paths,
				heads: prepared.heads,
				bases: prepared.bases
			});
			// Its revision refers to it now.
			this.#housekeeping.release(snapshot.store.id, snapshot.id);
			await this.#remember(id, {
				revision: made.revision.id,
				fingerprint: prepared.taken.identity,
				outcome: { kind: 'unchanged' },
				prepared: undefined
			});
			return ok({ kind: 'updated', report: made.report, summary: made.summary });
		}
	}

	/**
	 * Gives a report of one commit opened by an earlier diff delver, which kept
	 * nothing to title it by, the commit its current version shows: one short
	 * read of the repository, once, so it is titled as one opened now is. Says
	 * nothing when it cannot be read: the report keeps the words of its source.
	 */
	async #keepCommitTitle(id: ReportId, repo: LocalRepository): Promise<Result<void, ReportError>> {
		const found = this.#context.db.read((q) => currentOpen(q, id));
		if (!found.ok) return found;
		const { report, revision } = found.value;
		const { source } = report;
		if (source.kind !== 'git' || source.spec.kind !== 'commit' || source.run !== undefined) {
			return ok(undefined);
		}
		const run = await readCommitRun(repo, source.spec, revision.headCommit);
		if (run === undefined) return ok(undefined);
		return this.#context.db.write((q) =>
			andThen(currentOpen(q, id), (now): Result<void, ReportError> => {
				// Only on what was read: another call may have kept one, or made a version, since.
				const still = now.report.source;
				if (still.kind === 'git' && still.run === undefined && now.revision.id === revision.id) {
					insertCommitRun(q, id, run);
				}
				return ok(undefined);
			})
		);
	}

	/**
	 * Makes the next revision from `prepared`, in one transaction: reads the
	 * current revision's sections, state and marks, carries them over, and
	 * stores the new revision with them. `stale` when the current revision is
	 * no longer the one the update started from.
	 */
	async #writeUpdate(
		found: Current,
		prepared: Prepared,
		retitled: { readonly run: CommitRun | undefined } | undefined
	): Promise<Result<Written, ReportError>> {
		const previous = await this.#context.contentOf(found.report, found.revision);
		if (!previous.ok) return previous;
		const before = previous.value.diff;
		const { taken, diff } = prepared;
		const id = found.report.id;
		return this.#context.db.write((q) =>
			andThen(currentOpen(q, id), (now): Result<Written, ReportError> => {
				if (now.report.identity !== found.report.identity)
					return err({ kind: 'RevisionChangedWhileSaving', report: id });
				if (now.revision.id !== found.revision.id) return ok('stale');
				return andThen(sectionsOf(q, now.revision.id), (sections) =>
					andThen(stateOf(q, now.revision, before), ({ state, marks }) => {
						const references = referencesOf(q, now.revision.id, before);
						if (!references.ok) return references;
						const orders = readingOrdersOf(q, now.revision.id, before);
						if (!orders.ok) return orders;
						const overview = overviewOf(q, now.revision.id);
						if (!overview.ok) return overview;
						const notes = agentNotesOf(q, now.revision.id);
						if (!notes.ok) return notes;
						const input = carryOverInput(before, state, marks, prepared);
						const carried = carryOver(input);
						const at = this.#context.clock.now();
						const revision: Revision = {
							id: this.#context.ids.revisionId(),
							report: id,
							number: nextRevisionNumber(now.revision.number),
							store: taken.snapshot.store.id,
							snapshot: taken.snapshot.id,
							baseTree: taken.snapshot.base,
							headTree: taken.snapshot.head,
							fingerprint: taken.identity,
							baseCommit: taken.baseCommit,
							headCommit: taken.headCommit,
							baseRef: taken.baseRef,
							leftOut: taken.leftOut,
							takenAt: at,
							size: diffSizeOf(diff, carried.state),
							binary: prepared.binary,
							progress: unitProgressOf(
								reviewProgress(diff, carried.state, carried.marks, 'sections')
							)
						};
						insertRevision(q, revision);
						this.#disk.storeChanged(revision.store);
						this.#sorting.replaceSections(q, revision.id, sections);
						this.#sorting.replaceReferenceRows(
							q,
							revision.id,
							referenceRowsOf(carryUnitSets(input, references.value))
						);
						if (orders.value.size > 0) {
							const carriedOrders = effectiveOrders(
								diff,
								carried.state,
								fromUnitSets(orders.value, carryUnitSets(input, asUnitSets(orders.value)))
							);
							this.#sorting.replaceReadingSteps(q, revision.id, stepsToStore(carriedOrders));
						}
						if (overview.value !== undefined) storeOverview(q, revision.id, overview.value);
						for (const { note, anchor } of carryNotes(input, notes.value)) {
							insertCarriedNote(q, revision.id, { ...note, anchor });
						}
						this.#sorting.replaceAssignmentRows(
							q,
							revision.id,
							'all',
							assignmentRowsOf(diff, carried.state)
						);
						replaceReviewedRows(q, revision.id, 'all', reviewedRowsOf(carried.marks));
						insertNewUnitRows(q, revision.id, unitRowsOf(carried.fresh));
						insertUnmarkedUnitRows(q, revision.id, unitRowsOf(carried.unmarked));
						insertRevisionUpdate(q, revision.id, carried.summary);
						touchReport(q, id, at);
						let source = now.report.source;
						if (retitled !== undefined && source.kind === 'git') {
							replaceCommitRun(q, id, retitled.run);
							source = { ...source, run: retitled.run };
						}
						return ok({
							report: summaryOf({ ...now.report, source, lastActivityAt: at }, revision),
							revision,
							summary: carried.summary
						});
					})
				);
			})
		);
	}
}
