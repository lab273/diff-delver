/**
 * The report service: every operation on reports that the daemon's HTTP routes
 * and, later, the MCP tools call (DESIGN 6, 7.1, 5). Import it from `index.ts`.
 *
 * What it keeps where:
 *
 * - The database holds reports, revisions, sections, assignments and reviewed
 *   marks. Every change is one transaction, so a failure leaves the database as
 *   it was.
 * - The store holds each revision's snapshot. The diff is read from it, never
 *   from the reviewed repository, so a report stays readable after the
 *   repository has moved on or gone. Only opening a source and checking it for
 *   changes look at the repository, and they never write to it.
 * - Diffs are cached in memory per snapshot, which never changes.
 *
 * A report is the same source followed over time (`report-identity.ts`). It is
 * open until the reviewer closes it, or its source is opened again with nothing
 * left to review; it never closes under the person reading it (DESIGN 6.1).
 * Opening an open report's source resumes it, and opening a source whose last
 * report is closed starts a new one.
 *
 * A report is brought up to date only when asked (DESIGN 6.2): `update`, or
 * opening its source again, which is a request to see the files as they are
 * now. Either takes a new snapshot (or the one `checkForChanges` took to see
 * the change, when it is still the one needed), carries the sections, the
 * agent's sorting and the reviewer's marks over to it (`#lib/core/update`),
 * and makes the next revision in one transaction. Earlier revisions stay
 * stored, with their snapshots.
 */
import type { ThreadToday, TimelineVersion } from '#lib/core/reports/timeline.ts';
import { Buffer, isUtf8 } from 'node:buffer';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import {
	byFile,
	MOST_MATCHING_LINES,
	pathspecBatches,
	MOST_OUTPUT_BYTES,
	SEARCH_TIME_LIMIT_SECONDS,
	shownMatchLine,
	type GrepLine,
	type MatchingFile,
	type SearchStopped,
	type ShownMatchLine
} from '#lib/core/search/repository-search.ts';
import { FILE_MATCHES, MOST_FILE_BYTES, fileMatchScore } from '#lib/core/viewer/file-reader.ts';
import { MOST_BYTES_TO_COLOUR } from '#lib/core/highlight/limits.ts';
import type { FileMatch, FileReaderView } from '#lib/api/schemas.ts';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { Clock } from '#lib/core/clock.ts';
import type { CommitId } from '#lib/core/commit-id.tiny.ts';
import type { CommitRun } from '#lib/core/history/commit-run.ts';
import type { BranchRef } from '#lib/core/history/branch-ref.tiny.ts';
import type { LastFetch } from '#lib/core/history/history-words.ts';
import {
	assign,
	NO_FILES_BESIDE,
	type AssignOutcome,
	type AssignRequest,
	type FilesBesideDiff
} from '#lib/core/diff/assign.ts';
import { autoIgnore, type AutoIgnored } from '#lib/core/diff/auto-ignore.ts';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { makeDiff, type Diff, type DiffFile } from '#lib/core/diff/diff.ts';
import {
	comparisonTooLarge,
	MOST_DIFF_BYTES,
	type ComparedFor
} from '#lib/core/diff/diff-too-large.ts';
import { filePaths, type FileVersion } from '#lib/core/diff/file-diff.ts';
import type { BlobId } from '#lib/core/blob-id.tiny.ts';
import { describeFileChange } from '#lib/core/diff/file-unit.ts';
import { fileModeKind } from '#lib/core/file-mode.tiny.ts';
import {
	imageFormatOf,
	MAX_IMAGE_SIZE,
	namedAsImage,
	type ImageFormat,
	type NotImageKind
} from '#lib/core/image/image-format.ts';
import { bytesToKnowDimensions, imageDimensionsOf } from '#lib/core/image/image-dimensions.ts';
import type { Dimensions } from '#lib/core/image/image-words.ts';
import { fileSlices, placeId, type GroupKey, type ViewKind } from '#lib/core/diff/slices.ts';
import { lineCountOf, type LineCount } from '#lib/core/line-count.tiny.ts';
import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { partBlocks, type LineSpan, type PartBlock } from '#lib/core/viewer/part-lines.ts';
import { frameOf, NO_PART_MARKS } from '#lib/core/viewer/parts.ts';
import {
	DiffSearchIndex,
	searchedLines,
	type DiffSearchOptions
} from '#lib/core/search/diff-search.ts';
import type { MatchCount } from '#lib/core/search/match-count.tiny.ts';
import type { SearchText } from '#lib/core/search/search-text.tiny.ts';
import { shownRepoPath } from '#lib/core/shown-path.tiny.ts';
import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
import { knownByFirstLine, languageOf, type Language } from '#lib/core/highlight/language.ts';
import { linesOf, looksBinary } from '#lib/core/file-text.ts';
import { MOST_MARKDOWN_BYTES } from '#lib/core/markdown/markdown-file.ts';
import { colouredFences } from '#lib/core/markdown/fences.ts';
import { parseLineText } from '#lib/core/line-text.tiny.ts';
import {
	ColourCache,
	type FileColours,
	type PlainReason
} from '#lib/server/highlight/file-colours.ts';
import { ColourWorker, MOST_AT_ONCE } from '#lib/server/highlight/colour-worker.ts';
import { DEFAULT_SETTINGS, type SettingChange, type ViewSettings } from '#lib/core/settings.ts';
import { readSettings, writeSetting } from '../db/tables/settings.ts';
import { initialState, type AssignmentState } from '#lib/core/diff/state.ts';
import type { IdSource } from '#lib/core/ids.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { ReportIdentity } from '#lib/core/report-identity.tiny.ts';
import {
	describeNothingToReview,
	reportTitle,
	repositoryLabel
} from '#lib/core/reports/describe-report.ts';
import {
	binaryBlobsOf,
	binaryFilesOf,
	diffSizeOf,
	type BinaryFiles
} from '#lib/core/reports/diff-size.ts';
import {
	nothingLeft,
	type CommitsSince,
	type NextSource,
	type NothingLeft
} from '#lib/core/reports/nothing-left.ts';
import { gitReportIdentity, pullRequestReportIdentity } from '#lib/core/reports/report-identity.ts';
import {
	sourceSpecOf,
	type Report,
	type ReportState,
	type Revision,
	type Section,
	type UnitProgress
} from '#lib/core/reports/report.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import type { Revision as GitRevision } from '#lib/core/revision.tiny.ts';
import type { TextForAgent } from '#lib/core/text-for-agent.tiny.ts';
import {
	applySectionChange,
	type SectionReferences,
	type SectionRequest
} from '#lib/core/reports/section-requests.ts';
import type { AgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
import { overviewOf, setOverview as storeOverview } from '../db/tables/overviews.ts';
import {
	markSummaryRead,
	summariesReadOf,
	writingToken,
	type ReadCheck
} from '../db/tables/summaries-read.ts';
import {
	overviewWriting,
	sectionWriting,
	type AgentWriting
} from '#lib/core/review/agent-writing.tiny.ts';
import type { SummariesRead, SummaryPlace, WritingRead } from '#lib/core/review/summary-read.ts';
import type { WritingToken } from '#lib/core/review/writing-token.tiny.ts';
import { referenceRowsFor, replaceReferenceRows } from '../db/tables/section-references.ts';
import { readingStepsFor, type StoredStep } from '../db/tables/reading-steps.ts';
import type { OrderStep } from '#lib/core/order-step.tiny.ts';
import { RangeSet } from '#lib/core/range-set.ts';
import {
	asUnitSets,
	effectiveOrders,
	fromUnitSets,
	orderSection,
	StepLookup,
	type ReadingOrders,
	type ReadingStep,
	type StepRequest
} from '#lib/core/reports/reading-order.ts';
import type { DraftCommentId } from '#lib/core/draft-comment-id.tiny.ts';
import { NO_EDITS, type EditCount } from '#lib/core/edit-count.tiny.ts';
import {
	isThreadBody,
	MAX_COMMENT_LENGTH,
	storedThreadBody,
	type CommentAnchor,
	type DraftComment,
	type ThreadKind
} from '#lib/core/review/draft-comment.ts';
import {
	isOverallReviewBody,
	isWritten,
	storedOverallReview,
	type OverallReview
} from '#lib/core/review/overall-review.ts';
import {
	deleteDraftComment,
	renumberDraftComment,
	draftCommentOf,
	draftCommentsOf,
	draftFlagOn,
	draftReplyTo,
	insertDraftComment,
	updateDraftComment
} from '../db/tables/draft-comments.ts';
import {
	deleteDraftResolution,
	draftResolutionsOf,
	insertReviewResolutions,
	insertThreadPlace,
	setDraftResolution,
	startThreads,
	threadsOf,
	type ResolutionRow,
	type StoredThread
} from '../db/tables/threads.ts';
import { lastSpokenTo, threadStatus, type EarlierThread } from '#lib/core/review/threads.ts';
import {
	drawnAgainstByBases,
	drawnAgainstByDiffs,
	nowThroughVersionDiff,
	threadChange,
	threadChangeBefore,
	threadChangeNow,
	type NoEarlierLines,
	type ThreadChangeOutcome
} from '#lib/core/review/thread-change.ts';
import type { ThreadId } from '#lib/core/thread-id.tiny.ts';
import { followThread, type Reanchored, type VersionChanges } from '#lib/core/update/reanchor.ts';
import { touchedByReview, type ExportedThread } from '#lib/core/review/review-export.ts';
import { draftSummaryOf, writeDraftSummary } from '../db/tables/draft-summaries.ts';
import {
	agentNoteOf,
	agentNotesOf,
	notesLeftBehind,
	insertAgentNote,
	insertCarriedNote,
	removeWaitingNotes,
	restoreDismissedNotes,
	setNoteState
} from '../db/tables/agent-notes.ts';
import {
	MAX_NOTES_PER_VERSION,
	promotedNoteBody,
	resolveNoteRequests,
	sameNote,
	type AgentNote,
	type EarlierNotes,
	type NoteRequest
} from '#lib/core/review/agent-note.ts';
import type { AgentNoteId } from '#lib/core/agent-note-id.tiny.ts';
import {
	insertReviewComments,
	reviewHolding,
	type ReviewCommentRow
} from '../db/tables/review-comments.ts';
import { copyReviewMarks, reviewMarkRowsOf } from '../db/tables/review-marks.ts';
import {
	insertReview,
	latestReviewNumber,
	reviewOf,
	reviewsOf,
	reviewTimesOf
} from '../db/tables/reviews.ts';
import { sinceChoices, type SinceChoice } from '#lib/core/since/since-choices.ts';
import { insertDelivery, noteHandover } from '../db/tables/review-deliveries.ts';
import {
	copyNotedReview,
	forgetPosting,
	noteAllInText,
	notePosting,
	reviewBeingPosted,
	type ReviewPostNote
} from '../db/tables/github-review-posts.ts';
import {
	gitHubReview,
	postedAs,
	placeComment,
	reviewMarker,
	tooLongForGitHub,
	type GitHubPosting,
	type GitHubReviewDraft
} from '#lib/core/github/github-review.ts';
import { gitHubReviewAddress } from '#lib/core/github/github-review-address.tiny.ts';
import {
	MAX_QUOTED_LINES,
	renderReviewExport,
	type FinishedReview
} from '#lib/core/review/review-export.ts';
import { nextReviewNumber, type ReviewNumber } from '#lib/core/review-number.tiny.ts';
import { markReviewed, type ReviewTarget } from '#lib/core/review/mark-reviewed.ts';
import { reviewProgress, unitProgressOf, type Progress } from '#lib/core/review/progress.ts';
import { NO_MARKS, type ReviewedMarks } from '#lib/core/review/reviewed-marks.ts';
import { andThen, err, map, ok, type Result } from '#lib/core/result.ts';
import {
	agentRequestOf,
	agentRequestsOf,
	insertAgentRequest,
	insertRequestAnswer,
	setRequestPromoted,
	setRequestStatus,
	openAgentRequestsOf
} from '../db/tables/agent-requests.ts';
import {
	isOpenRequest,
	isQuestion,
	MAX_ANSWERS,
	MAX_REPLY_LENGTH,
	MAX_REQUESTS_PER_WAIT,
	promotedRequestBody,
	requestsAsOf,
	type AgentRequest,
	type RequestAnchor,
	type RequestExcerpt
} from '#lib/core/review/agent-request.ts';
import type { AgentRequestId } from '#lib/core/agent-request-id.tiny.ts';
import { agentListening } from '#lib/core/daemon/agent-activity.ts';
import { repositoryNameOf, type RepositoryName } from '#lib/core/repository-name.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import {
	FIRST_REVISION,
	nextRevisionNumber,
	type RevisionNumber
} from '#lib/core/revision-number.tiny.ts';
import type { SnapshotId } from '#lib/core/snapshot-id.tiny.ts';
import type { SourceIdentity } from '#lib/core/source-identity.tiny.ts';
import type { GitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import type { SourceSpec } from '#lib/core/sources/source-spec.ts';
import type { RemoteName } from '#lib/core/history/remote-name.tiny.ts';
import {
	preferredGitHubRemote,
	sameGitHubRepository,
	type GitHubRepository
} from '#lib/core/github/github-repository.ts';
import {
	describePullRequest,
	describePullRequestNothingToReview,
	pullRequestIdentityParts,
	pullRequestNothingLeft,
	type PullRequestChange,
	type PullRequestRef
} from '#lib/core/github/pull-request.ts';
import { pullRequestTitleOf } from '#lib/core/github/pull-request-title.tiny.ts';
import type { GitHubEtag } from '#lib/core/github/github-etag.tiny.ts';
import type { GitHubHost } from '#lib/core/github/github-host.tiny.ts';
import {
	fetchKey,
	forgetPullRequestFetches,
	gitHubRemoteOf,
	gitHubRemotesOf,
	listOpenPullRequests,
	machineGitHubAccess,
	pullRequestFingerprint,
	readPullRequest,
	removeHalfKeptFetches,
	snapshotPullRequest,
	findReview,
	postReview,
	problemOf,
	type GitHubReviewFound,
	type ReviewPostProblem,
	type GitHubAccess,
	type GitHubApiError,
	type GitHubRateLimited,
	type KeptFetch,
	type OpenPullRequests,
	type PullRequestDetails
} from '../sources/github/index.ts';
import { writePullRequestText } from '../db/tables/pull-requests.ts';
import {
	assignmentRowsOf,
	assignmentStateFromRows,
	changedAssignmentPaths,
	pathsMissingFileUnit,
	reviewedMarksFromRows,
	reviewedRowsOf,
	unitRowsOf,
	unitSetFromRows,
	type AssignmentRow,
	type ReviewedRow,
	type UnitRow
} from '#lib/core/storage/stored-units.ts';
import { withoutUnits, type UnitSet } from '#lib/core/diff/unit-set.ts';
import { carryNotes } from '#lib/core/update/carry-notes.ts';
import { carryOver, carryUnitSets } from '#lib/core/update/carry-over.ts';
import { coverage } from '#lib/core/diff/coverage.ts';
import type { SectionId } from '#lib/core/section-id.tiny.ts';
import type { TreeChanges } from '#lib/core/update/line-map.ts';
import type { UpdateSummary } from '#lib/core/update/update-summary.ts';
import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
import type { StoreId } from '#lib/core/store-id.tiny.ts';
import { timeBetween } from '#lib/core/timestamp.tiny.ts';
import { fileCountOf, type FileCount } from '#lib/core/file-count.tiny.ts';
import { snapshotCountOf, type SnapshotCount } from '#lib/core/snapshot-count.tiny.ts';
import { NO_UNITS, type UnitCount } from '#lib/core/unit-count.tiny.ts';
import { Database, type DatabaseError, type Queries } from '../db/index.ts';
import { assignmentRowsFor } from '../db/tables/assignments.ts';
import {
	deleteReportRow,
	everyReport,
	insertReport,
	openReportFor,
	reportById,
	reportExists,
	setReportRepository,
	setReportState,
	touchReport
} from '../db/tables/reports.ts';
import { insertNewUnitRows, newUnitRowsFor } from '../db/tables/new-units.ts';
import {
	insertUnmarkedUnitRows,
	replaceUnmarkedUnitRows,
	unmarkedUnitRowsFor
} from '../db/tables/unmarked-units.ts';
import { replaceReviewedRows, reviewedRowsFor } from '../db/tables/reviewed-marks.ts';
import { insertRevisionUpdate, revisionUpdateFor } from '../db/tables/revision-updates.ts';
import { insertCommitRun, replaceCommitRun } from '../db/tables/commit-runs.ts';
import {
	currentRevision,
	currentRevisions,
	insertRevision,
	revisionsOf,
	revisionAt,
	revisionsWithoutBinary,
	setRevisionBinary,
	setRevisionProgress,
	snapshotInUse,
	snapshotsInUse,
	snapshotsOfReport,
	versionTimesOf
} from '../db/tables/revisions.ts';
import { sectionsOf } from '../db/tables/sections.ts';
import { writesElsewhere } from '../db/data-version.ts';
import { SortingWrites } from './sorting-writes.ts';
import { FrameVersions } from './frame-versions.ts';
import { checkedRevision, isToCheck, revisionsToCheck } from '../db/tables/revisions-to-check.ts';
import {
	forgetSnapshot,
	noticeSnapshot,
	sightingsIn
} from '../db/tables/unreferenced-snapshots.ts';
import {
	checkRemote,
	commitsSince,
	headCommit,
	readCommitRun,
	lastFetch,
	listBranches,
	listCommits,
	mainBranch,
	rangeSize,
	remotesOf,
	trackedBranches,
	type Branches,
	type CommitPage,
	type CommitSize,
	type PageStart,
	type RemoteOutcome,
	locateRepository,
	snapshotGitSource,
	sourceHasChanges,
	sourceIdentity,
	suggestSource,
	type GitSnapshot,
	type LocalRepository,
	type RepositoryOptions,
	type SourceCandidate,
	type SuggestedSource
} from '../sources/git/index.ts';
import {
	checkStoreUsable,
	collectGarbage,
	deleteSnapshot,
	describeStoreError,
	generatedPaths,
	GRACE_PERIOD,
	grepSnapshot,
	listSnapshots,
	listSnapshotPaths,
	snapshotEntry,
	snapshotLineCountWithin,
	snapshotLinesReach,
	listStores,
	openSnapshotRef,
	openStore,
	storesPackedSince,
	removeStaleFolders,
	readBlobSizes,
	readBlobStart,
	readSnapshotDiff,
	readSnapshotFile,
	readBlobWithin,
	readSnapshotFileWithin,
	readSnapshotFileStart,
	readSnapshotLinesWithin,
	readTreeDiff,
	readTreeDiffAround,
	ancestryIn,
	type Snapshot,
	type SnapshotLines,
	type Store,
	type StoreError
} from '../store/index.ts';
import { DiskUsage } from './disk-usage.ts';
import { authorChanged, compareVersions, type Compared } from './changes-since.ts';
import {
	baseNameOf,
	describeMovement,
	isUncommitted,
	movementOf,
	type Ancestry,
	type SinceFile,
	type SinceStart,
	type SourceMovement
} from '#lib/core/since/since-files.ts';
import { sinceBlocks, type SinceBlock } from '#lib/core/since/since-lines.ts';
import { sincePartBlocks, sinceStartText, sinceUnits } from '#lib/core/since/since-view.ts';
import { everyStoreSize } from '../db/tables/store-sizes.ts';
import { databaseSizeOf } from '../db/tables/database-size.ts';
import { delveSizesOf, everyDelveSize, type StoredDelveSize } from '../db/tables/delve-sizes.ts';
import { totalDiskUsage, type DelveDiskUsage } from '#lib/core/disk-usage/delve-sizes.ts';
import { describeReportError, type ReportError } from './report-error.ts';

export interface ReportServiceOptions {
	/** Where the database and the stores live. */
	readonly dataDirectory: AbsolutePath;
	/** Where every timestamp comes from. */
	readonly clock: Clock;
	/** Where every report, revision and snapshot id comes from. */
	readonly ids: IdSource;
	/** How git runs in reviewed repositories; tests give their own reviewer config. */
	readonly repository?: RepositoryOptions;
	/**
	 * Where details only a bug report needs are written, such as which table and
	 * column of a damaged entry could not be read: the daemon's log. Standard
	 * error by default.
	 */
	readonly log?: (line: string) => void;
	/**
	 * How GitHub is reached, for pull requests: by default its API and the
	 * person's sign-in from `gh` or `GITHUB_TOKEN`. Tests give a stand-in's.
	 */
	readonly github?: GitHubAccess;
	/**
	 * The most bytes of git's diff output read for one diff, past which
	 * opening, updating or comparing fails as `DiffTooLarge`: `MOST_DIFF_BYTES`
	 * by default. Tests give a small one.
	 */
	readonly mostDiffBytes?: ByteSize;
}

/**
 * How long, by the service's clock, what GitHub said of a pull request is
 * taken as still true by a page's check for changes, so a page that checks
 * often asks GitHub at most this often. Opening it and updating it, which a
 * person asks for, always ask again.
 */
export const PULL_REQUEST_CHECK_EVERY_MS = 60_000;

/**
 * How long after the grace period a store a Delve was deleted from is
 * collected again, so that what it kept is old enough by then.
 */
const COLLECT_FREED_MARGIN_MS = 60_000;

/**
 * How often a page's check asks GitHub when the person is not signed in:
 * GitHub allows a computer only 60 requests an hour then, and counts even
 * the answers that say nothing has changed.
 */
export const PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS = 300_000;

/** How long to leave GitHub alone after it refused for too many requests without saying. */
const RATE_LIMIT_WAIT_SECONDS = 60;

/** Where a refusal for too many requests is kept: GitHub counts a host's requests by who asks. */
function rateLimitKey(host: GitHubHost, signedIn: boolean): string {
	return `${host}/${signedIn ? 'signed-in' : 'signed-out'}`;
}

/**
 * Who asks what GitHub says of a pull request: a page's check, which takes
 * what it said within the last minute (five, signed out); a person, who
 * opened it, updated it or ran the command, and is asked for now; or a
 * snapshot, which takes what was asked just before.
 */
type GitHubAsking = 'check' | 'person' | 'just-asked';

/** What GitHub last said of a pull request, kept by the service. */
interface KeptPullRequest {
	/** When GitHub last gave its details, or said they had not changed. */
	readonly at: Timestamp;
	readonly details: PullRequestDetails;
	/** The tag of the answer that gave the details, to ask with next. */
	readonly etag: GitHubEtag | undefined;
	/** Whether it was last asked signed in, which says how often a page's check asks again. */
	readonly signedIn: boolean;
}

function checkEvery(signedIn: boolean): number {
	return signedIn ? PULL_REQUEST_CHECK_EVERY_MS : PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS;
}

/** A report as a list or a page header shows it. */
export interface ReportSummary {
	readonly id: ReportId;
	/** The source in plain words: "Uncommitted changes", "feature compared with main". */
	readonly title: ReviewerMessage;
	/** The repository's folder name: "diff-delver". */
	readonly repository: ReviewerMessage;
	/** Where the repository was opened. */
	readonly repositoryPath: Report['repositoryPath'];
	readonly state: ReportState;
	readonly createdAt: Report['createdAt'];
	readonly lastActivityAt: Report['lastActivityAt'];
	/** The current revision's number, size, binary files and progress. */
	readonly revision: Revision['number'];
	readonly size: Revision['size'];
	readonly binary: Revision['binary'];
	readonly progress: Revision['progress'];
	/** How many files could not be included; the report page lists them. */
	readonly leftOut: FileCount;
	/** The pull request it follows, for a Delve of one; undefined for a git source. */
	readonly pullRequest: PullRequestRef | undefined;
	/**
	 * What it takes on disk (DESIGN 9.1), once measured; only the list and the
	 * Storage page say it, and undefined elsewhere.
	 */
	readonly disk: DelveDiskUsage | undefined;
}

/** What diff delver takes on disk, for the Storage page (DESIGN 9.1). */
export interface Storage {
	/** The database's size on disk, when last measured. */
	readonly database: MeasuredSize | undefined;
	/** Every store, the largest first, then those not measured yet. */
	readonly stores: readonly StoreStorage[];
}

/** A size on disk, and when it was measured. */
export interface MeasuredSize {
	readonly onDisk: ByteSize;
	readonly measuredAt: Timestamp;
}

/** One repository's store and the Delves in it. */
export interface StoreStorage {
	readonly store: StoreId;
	/** The repository it holds snapshots of, by its folder's name: "shop". */
	readonly repository: ReviewerMessage;
	/** Its size on disk, when last measured. */
	readonly size: MeasuredSize | undefined;
	/** Its Delves, those that free the most first, then those not measured yet. */
	readonly delves: readonly StoredDelve[];
}

/** A Delve in a store, with what it takes there once measured. */
export interface StoredDelve {
	readonly summary: ReportSummary;
	readonly usage: DelveDiskUsage | undefined;
}

/**
 * A report in the list. One whose saved rows cannot be read is listed as
 * damaged, beside the others, so the reviewer can see it and delete it.
 */
export type ListedReport = ({ readonly kind: 'report' } & ReportSummary) | DamagedReport;

/**
 * A report whose saved rows cannot be read. `deleteReport` removes it. Which
 * table and column could not be read goes to the log, not to the reviewer.
 */
export interface DamagedReport {
	readonly kind: 'damaged';
	/** Undefined only when the id itself cannot be read; such a row cannot be deleted from here. */
	readonly id: ReportId | undefined;
	/** What is wrong and what to do, for the reviewer. */
	readonly problem: ReviewerMessage;
}

/** What opening a source did. */
export type OpenOutcome =
	/** A new report, with revision 1 of the source. */
	| {
			readonly kind: 'created';
			readonly report: ReportSummary;
			/** What the built-in rules and `linguist-generated` put in Ignored. */
			readonly autoIgnored: readonly AutoIgnored[];
			/**
			 * The source's open report this one replaces, closed because its saved
			 * snapshot was gone, so it could not be shown.
			 */
			readonly closed: ReportId | undefined;
	  }
	/**
	 * The source's open report, brought up to date first when its source had
	 * moved on: `update` says what the update did, and is undefined when nothing
	 * had changed.
	 */
	| {
			readonly kind: 'resumed';
			readonly report: ReportSummary;
			readonly update: UpdateSummary | undefined;
	  }
	/** The source has nothing to review, so there is no report to show. */
	| {
			readonly kind: 'nothing-to-review';
			/** The source in plain words. */
			readonly source: ReviewerMessage;
			/** Why there is nothing, and what to do instead. */
			readonly reason: ReviewerMessage;
			/** Files that could not be included, which may be why it looks empty. */
			readonly leftOut: readonly ReviewerMessage[];
			/**
			 * The source's open report this closed: because the source has nothing
			 * left to review, or because its saved snapshot was gone.
			 */
			readonly closed: ReportId | undefined;
			/**
			 * Where the closed report's changes most likely went, such as the commit
			 * they were committed in, to offer instead; undefined when it cannot be told.
			 */
			readonly next: NextSource | undefined;
	  };

/** What the no-argument start did (DESIGN 3): opened the likely source, or needs a choice. */
export type StartOutcome =
	| {
			readonly kind: 'opened';
			readonly opened: OpenOutcome;
			/** Other sources worth offering beside it. */
			readonly others: readonly SourceCandidate[];
	  }
	| {
			readonly kind: 'choose';
			/** The repository's folder name, for the heading of the start page's choice. */
			readonly repository: ReviewerMessage;
			readonly candidates: readonly SourceCandidate[];
	  }
	| {
			readonly kind: 'nothing';
			readonly reason: ReviewerMessage;
			readonly candidates: readonly SourceCandidate[];
	  }
	/** The likely source could not be opened: `problem` says why. */
	| {
			readonly kind: 'failed';
			readonly tried: SourceCandidate;
			readonly problem: ReportError;
			/** Other sources worth offering instead. */
			readonly others: readonly SourceCandidate[];
	  };

/** Everything a report page needs, read from the database and the store only. */
/** A Delve's history (DESIGN 6.4), as `history` gives it. */
export interface DelveHistory {
	/** The Delve as its current version has it. */
	readonly summary: ReportSummary;
	/** Oldest first. */
	readonly versions: readonly TimelineVersion[];
	/** Oldest first, each with its delivery log. */
	readonly reviews: readonly FinishedReview[];
	/** In the order they were started, each with its status in the current version. */
	readonly threads: readonly ThreadToday[];
}

export interface LoadedReport {
	/**
	 * The finished review it is shown as of (DESIGN 6.4), read-only: its
	 * version, with the reviewed marks copied when it was finished and the
	 * threads as they stood then; undefined for the version as it is.
	 */
	readonly asOf: { readonly number: ReviewNumber; readonly submittedAt: Timestamp } | undefined;
	/** The Delve's latest finished review, so a page offers its history; undefined before the first. */
	readonly latestReview: ReviewNumber | undefined;
	/**
	 * Where the changes since can start (DESIGN 6.5): the earlier versions and
	 * the reviews finished on them, newest first; none as of a finished review
	 * or on a version older than the current one.
	 */
	readonly sinceChoices: readonly SinceChoice[];
	readonly summary: ReportSummary;
	readonly report: Report;
	readonly revision: Revision;
	/** The revision's snapshot, to read any file of either side (`readSnapshotFile`). */
	readonly snapshot: Snapshot;
	readonly diff: Diff;
	/** In reading order. */
	readonly sections: readonly Section[];
	/** Each section's cross-references (DESIGN 4.3); a section with none has no entry. */
	readonly references: SectionReferences;
	/** Each section's reading order (DESIGN 4.3.1); a section read in path order has no entry. */
	readonly readingOrders: ReadingOrders;
	/** What the change does, as the agent wrote it; undefined until it has. */
	readonly overview: AgentMarkdown | undefined;
	/** Which of the overview and the sections' summaries, as this version has them, the reviewer has read. */
	readonly read: SummariesRead;
	/** The agent's notes on this version, in the order they were added, promoted ones too. */
	readonly notes: readonly AgentNote[];
	/** The newest earlier version with notes left waiting that were not carried on, as their code changed; else undefined. */
	readonly earlierNotes: EarlierNotes | undefined;
	/** The reviewer's requests to the agent, on every version, in the order asked, with the answers. */
	readonly requests: readonly AgentRequest[];
	/**
	 * The threads of earlier reviews (DESIGN 6.3) that this version has, in
	 * the order they were started, each at its lines here, or with them gone.
	 */
	readonly threads: readonly EarlierThread[];
	/** Whether an agent is listening for this Delve's requests now (DESIGN 7.2). */
	readonly agentListening: boolean;
	readonly frame: string;
	readonly sorting: string;
	readonly assignments: string;
	readonly state: AssignmentState;
	readonly reviewed: ReviewedMarks;
	/**
	 * Progress in the sections view, its groups in reading order;
	 * `reviewProgress` gives it for the other view.
	 */
	readonly progress: Progress;
	/** Files that could not be included, one sentence each. */
	readonly leftOut: readonly ReviewerMessage[];
	/** What the update that made the current revision did; undefined for a first revision. */
	readonly update: LastUpdate | undefined;
	/** The units new since the previous revision; empty for a first revision. */
	readonly fresh: UnitSet;
	/**
	 * The units the update that made this revision unmarked because something
	 * close to them changed; empty for a first revision. Some may have been
	 * marked again since.
	 */
	readonly unmarked: UnitSet;
}

/** What the update that made a report's current revision did, for its page. */
export interface LastUpdate {
	/** The revision it made, which the page calls the version. */
	readonly revision: RevisionNumber;
	readonly at: Timestamp;
	readonly summary: UpdateSummary;
}

/** What `update` did. */
export type UpdateOutcome =
	/** A new revision, as the files are now. */
	| { readonly kind: 'updated'; readonly report: ReportSummary; readonly summary: UpdateSummary }
	/** The source has not changed since the current revision; nothing was made. */
	| { readonly kind: 'unchanged'; readonly report: ReportSummary }
	/**
	 * The source has nothing left to review (DESIGN 6.1); nothing was made, and
	 * the report stays open and readable.
	 */
	| ({ readonly kind: 'nothing-left'; readonly report: ReportSummary } & NothingLeft);

/**
 * What a page counts a tick's parts, files and groups against, as marking
 * left them, read in its transaction: the parts of a `LoadedReport` it needs,
 * so a tick never loads the whole report again.
 */
export type MarkedReport = Pick<
	LoadedReport,
	| 'summary'
	| 'sorting'
	| 'diff'
	| 'sections'
	| 'readingOrders'
	| 'state'
	| 'reviewed'
	| 'fresh'
	| 'unmarked'
>;

/** What marking did. */
export interface MarkOutcome {
	readonly reviewed: ReviewedMarks;
	readonly progress: Progress;
	/** How many units the target covers. */
	readonly units: UnitCount;
	/** The files whose marks may have changed. */
	readonly files: ReadonlySet<RepoPath>;
	/** The revision as marking left it. */
	readonly report: MarkedReport;
}

/** One side of a file, coloured by language: the lines asked for that have colour, or why it is plain. */
export type SideColours =
	| {
			readonly kind: 'coloured';
			readonly lines: readonly {
				readonly number: LineNumber;
				readonly runs: readonly ColourRun[];
			}[];
	  }
	| { readonly kind: 'plain'; readonly reason: PlainReason };

/** The colours of lines of both sides of a file (`readColours`). */
export interface PartColours {
	readonly old: SideColours | undefined;
	readonly new: SideColours | undefined;
}

/**
 * One side of a file a part shows as an image (DESIGN 8.4): a picture, with
 * its format, its size in bytes and, when its header says it, in pixels
 * (`core/image/image-dimensions.ts`), and the same when it is larger than the page shows;
 * or what it is instead when it is no picture, such as the other side of an
 * image renamed to a name that is not an image's, or replaced by bytes that
 * are not one.
 */
export type ImageSide =
	| {
			readonly kind: 'image';
			readonly format: ImageFormat;
			readonly size: ByteSize;
			readonly dimensions: Dimensions | undefined;
	  }
	| {
			readonly kind: 'too-large';
			readonly format: ImageFormat;
			readonly size: ByteSize;
			readonly dimensions: Dimensions | undefined;
	  }
	| { readonly kind: 'other'; readonly what: NotImageKind; readonly size: ByteSize };

/**
 * A file at least one side of which is an image: each side, undefined where
 * the file does not have it, and whether its bytes are the same on both.
 */
export interface PartImage {
	readonly old: ImageSide | undefined;
	readonly new: ImageSide | undefined;
	readonly sameBytes: boolean;
	/**
	 * For a binary file every side of which is an image, how it changed in the
	 * words of its part's header ("changed, image"); undefined otherwise.
	 */
	readonly change: ReviewerMessage | undefined;
}

/** One side of an image, to serve as it is (`readImage`). */
export interface ImageFile {
	readonly format: ImageFormat;
	readonly bytes: Uint8Array;
}

/** One side of a file as a Markdown file is drawn from it (`readMarkdown`), by that side's own path. */
export type MarkdownSideText =
	| {
			readonly kind: 'text';
			readonly path: RepoPath;
			readonly lines: readonly LineText[];
			/** The lines the diff deletes, on the side before, or adds, on the side after. */
			readonly changed: RangeSet;
	  }
	| {
			readonly kind: 'large';
			readonly path: RepoPath;
			readonly size: ByteSize;
			readonly limit: ByteSize;
	  }
	| { readonly kind: 'binary'; readonly path: RepoPath };

/** The colours of one fenced code block of a Markdown file, by its number in the file (`readMarkdownColours`). */
export interface FenceColours {
	readonly fence: number;
	readonly colours: SideColours;
}

/**
 * The colours of the fenced code blocks of each side of a Markdown file that
 * name a language diff delver colours; a side the file lacks, or that is not
 * drawn rendered, is missing.
 */
export interface MarkdownColours {
	readonly old: readonly FenceColours[] | undefined;
	readonly new: readonly FenceColours[] | undefined;
}

/** Both sides of a file as a Markdown file is drawn from them; a side the file lacks is missing. */
export interface MarkdownSides {
	readonly old: MarkdownSideText | undefined;
	readonly new: MarkdownSideText | undefined;
}

/** What one part of a revision shows when it is open (`partBlocks`). */
export interface PartContent {
	readonly file: DiffFile;
	readonly blocks: readonly PartBlock[];
	/** For a binary file, its size on each side it has; undefined for any other file. */
	readonly sizes:
		{ readonly old: ByteSize | undefined; readonly new: ByteSize | undefined } | undefined;
	/** For an image, a side of which is one the page shows as a picture; undefined for any other file. */
	readonly image: PartImage | undefined;
	/**
	 * For a text file too large to read its lines (`MOST_FILE_BYTES`), its size
	 * and that limit, so the page offers none of its unchanged lines and says
	 * why; undefined for any other file.
	 */
	readonly tooLarge: { readonly size: ByteSize; readonly limit: ByteSize } | undefined;
	/**
	 * For a text file, the language it is in, from its name or, with no
	 * extension, its first line (`#languageOfText`); undefined when none is known.
	 */
	readonly language: Language | undefined;
}

/** The changes since an earlier version (`changesSince`, DESIGN 6.5). */
export interface ChangesSince {
	/** The current version, which the comparison ends at. */
	readonly version: RevisionNumber;
	/** The earlier version it starts from. */
	readonly from: RevisionNumber;
	/** The finished review it starts from, when it was asked for by one. */
	readonly review: ReviewNumber | undefined;
	readonly movement: SourceMovement;
	/** The base's name where the Delve knows it, as `baseNameOf` reads it; undefined for "a newer base". */
	readonly base: GitRevision | undefined;
	/** How the source moved, in words: "rebased onto main, then changed". */
	readonly movementWords: ReviewerMessage;
	/** The files, in path order: the author's, the conflicted and those the base alone changed. */
	readonly files: readonly SinceFile[];
}

/** One file of the changes since an earlier version, as it draws (`readSinceFile`). */
export interface SinceFileContent {
	readonly since: Omit<ChangesSince, 'files'>;
	readonly file: SinceFile;
	readonly blocks: readonly SinceBlock[];
	/** As a part's (`PartContent.tooLarge`): its unchanged lines cannot be opened. */
	readonly tooLarge: { readonly size: ByteSize; readonly limit: ByteSize } | undefined;
	/** As a part's (`PartContent.sizes`), its earlier side as it was then. */
	readonly sizes: PartContent['sizes'];
	/** As a part's (`PartContent.image`), its earlier side as it was then. */
	readonly image: PartContent['image'];
}

/** The changes since as a view of the Delve (`sinceView`). */
export interface SinceViewContent {
	readonly since: Omit<ChangesSince, 'files'>;
	readonly files: readonly SinceFile[];
	/** The current version's changes the comparison shows, which the view counts and ticks. */
	readonly units: UnitSet;
}

/** One part's lines in the changes since (`readSincePart`). */
export interface SincePartContent {
	readonly file: SinceFile;
	readonly blocks: readonly PartBlock[];
	readonly tooLarge: SinceFileContent['tooLarge'];
	/** How many of its added lines are no change of the current version: nothing to tick. */
	readonly nothingToTick: number;
	/** As a part's (`PartContent.sizes`), its earlier side as it was then. */
	readonly sizes: PartContent['sizes'];
	/** As a part's (`PartContent.image`), its earlier side as it was then. */
	readonly image: PartContent['image'];
	/** As a part's (`PartContent.language`). */
	readonly language: Language | undefined;
}

/**
 * The comparison between two versions that `changesSince`, `readSinceFile`
 * and the view of it share (DESIGN 6.5), kept for each pair of versions, as a
 * diff search's index is: the two versions' snapshots never change.
 */
interface Comparison {
	readonly since: Omit<ChangesSince, 'files'>;
	readonly files: readonly SinceFile[];
	/** Each file's blocks, by its path in the comparison, without the unchanged lines below its last hunk. */
	readonly blocks: ReadonlyMap<RepoPath, readonly SinceBlock[]>;
	readonly oldToBase: Compared['oldToBase'];
	/** The current version's changes the comparison shows (`sinceUnits`). */
	readonly units: UnitSet;
	readonly current: Snapshot;
	readonly currentDiff: Diff;
}

/** How many comparisons are kept, the most recently used. */
const KEPT_COMPARISONS = 4;

/** What a search of the whole repository found (`searchRepository`). */
export interface RepositoryMatches {
	readonly files: readonly MatchingFile<{ readonly number: LineNumber } & ShownMatchLine>[];
	/** How many lines, in all the files. */
	readonly lines: number;
	readonly stopped: SearchStopped | undefined;
}

/** One part's matches, for a search of the diff (`searchDiff`). */
export interface PartMatches {
	readonly group: GroupKey;
	readonly path: RepoPath;
	readonly step: OrderStep | undefined;
	readonly matches: MatchCount;
}

/** Every part of a revision as a search reads it, in reading order, with its group and path. */
interface SearchIndex {
	readonly parts: readonly {
		readonly group: GroupKey;
		readonly path: RepoPath;
		readonly step: OrderStep | undefined;
	}[];
	readonly index: DiffSearchIndex;
}

/** Whether an open report's source has moved on since its current revision. */
type SourceCheck =
	/** Nothing changed, or the fingerprint raised a false alarm. */
	| { readonly kind: 'unchanged' }
	/**
	 * The trees differ: an update is waiting, which would change `files` files;
	 * for a pull request, with what changed on GitHub.
	 */
	| {
			readonly kind: 'changed';
			readonly files: FileCount;
			readonly pullRequest?: PullRequestChange;
	  }
	/**
	 * The source has nothing left to review (DESIGN 6.1). The report stays open
	 * and readable: the page says so, keeps showing what was being read, and
	 * offers to close it or to open `next`.
	 */
	| ({ readonly kind: 'nothing-left' } & NothingLeft);

/** Whether a report's source has moved on since its current revision (DESIGN 6.2, 6.1). */
export type ChangeCheck =
	| SourceCheck
	/** The report is closed; closed reports are not followed. */
	| { readonly kind: 'report-closed' }
	/**
	 * The report has a newer revision than the one the asker has seen, such as
	 * one the command made while a page was open: the page shows stale content.
	 */
	| { readonly kind: 'updated'; readonly revision: RevisionNumber };

/** What deleting a report did. */
export interface Deleted {
	/** The snapshots removed from the store. */
	readonly snapshots: SnapshotCount;
	/**
	 * Set when the rows went but the snapshots could not be removed; they are
	 * removed later by `removeUnusedSnapshots`.
	 */
	readonly storeProblem: ReviewerMessage | undefined;
}

/** A snapshot in a store. */
export interface StoredSnapshot {
	readonly store: StoreId;
	readonly snapshot: SnapshotId;
}

const FIRST_LINE = lineNumberOf(1);
/** How much of a file is read to know its language by its first line. */
const FIRST_LINE_BYTES = 1024;
const NEWLINE = 0x0a;

/** How many diffs to keep in memory: the reports a reviewer has open at once. */
const CACHED_DIFFS = 8;

/** How many diffs' search indexes to keep in memory, most recently searched last. */
const CACHED_SEARCH_INDEXES = 4;

/** How many times a write is tried again when a new revision appeared while its diff was read. */
const RETRIES = 3;

interface Current {
	readonly report: Report;
	readonly revision: Revision;
}

/** A revision's stored rows, before they are checked against its diff. */
interface Stored {
	readonly sections: readonly Section[];
	readonly rows: readonly AssignmentRow[];
	readonly marked: readonly ReviewedRow[];
}

interface StoredFrame extends Stored {
	readonly fresh: readonly UnitRow[];
	readonly unmarked: readonly UnitRow[];
	readonly summary: UpdateSummary | undefined;
	readonly referenceRows: ReadonlyMap<SectionId, readonly UnitRow[]>;
	readonly readingSteps: ReadonlyMap<SectionId, readonly StoredStep[]>;
	readonly overview: AgentMarkdown | undefined;
	readonly readCheck: ReadCheck;
	readonly notes: readonly AgentNote[];
	readonly earlierNotes: EarlierNotes | undefined;
	readonly requests: readonly AgentRequest[];
	readonly shown: Current;
	readonly sorting: string;
	readonly assignments: string;
}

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

/** What a delete says when its rows went but its snapshots could not be removed yet. */
function notFreed(error: StoreError): ReviewerMessage {
	return reviewerMessage(
		`The Delve was deleted, but the space its saved changes use could not be freed yet; diff delver frees it by itself later. What went wrong: ${describeStoreError(error)}`
	);
}

/** A diff's binary files with their sizes, read from the store in one call. */
async function binaryOf(snapshot: Snapshot, diff: Diff): Promise<Result<BinaryFiles, ReportError>> {
	const sizes = await readBlobSizes(snapshot, binaryBlobsOf(diff));
	return sizes.ok ? ok(binaryFilesOf(diff, sizes.value)) : sizes;
}

/** How `#held` names a snapshot. */
function heldKey(store: StoreId, snapshot: SnapshotId): string {
	return `${store}/${snapshot}`;
}

/** A repository as the choose page shows it. */
export interface RepositoryBranches {
	/** Its folder's name. */
	readonly repository: ReviewerMessage;
	readonly branches: Branches;
	readonly lastFetch: LastFetch;
	/** The repository has no commits yet: no branch, and nothing checked out. */
	readonly noCommits: boolean;
	/** Its remote on GitHub, read from its config, whose pull requests it offers; undefined for none. */
	readonly gitHub:
		{ readonly remote: RemoteName; readonly repository: GitHubRepository } | undefined;
}

/** A repository's open pull requests, as the choose page lists them. */
export interface RepositoryPullRequests {
	readonly remote: RemoteName;
	readonly repository: GitHubRepository;
	readonly pulls: OpenPullRequests;
}

/** What a look at a report's source before any snapshot found: its fingerprint, or that nothing is left. */
type Look =
	| { readonly kind: 'fingerprint'; readonly fingerprint: SourceIdentity }
	| ({ readonly kind: 'nothing-left' } & NothingLeft);

function worktreeOf(repo: LocalRepository): AbsolutePath {
	return repo.workTree ?? repo.gitDir;
}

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

function summaryOf(report: Report, revision: Revision, disk?: DelveDiskUsage): ReportSummary {
	return {
		id: report.id,
		title: reportTitle(report.source),
		repository: repositoryLabel(report.repositoryPath),
		repositoryPath: report.repositoryPath,
		state: report.state,
		createdAt: report.createdAt,
		lastActivityAt: report.lastActivityAt,
		revision: revision.number,
		size: revision.size,
		binary: revision.binary,
		progress: revision.progress,
		leftOut: fileCountOf(revision.leftOut.length),
		pullRequest: report.source.kind === 'github' ? report.source.pullRequest : undefined,
		disk
	};
}

/** A store with no Delve, named by the repository it was made for, if that was kept. */
function storeName(name: RepositoryName | undefined): ReviewerMessage {
	const path = parseAbsolutePath(name ?? '');
	return path.ok
		? repositoryLabel(path.value)
		: reviewerMessage('A repository whose name was not kept');
}

/** A Delve's figures over the stores it is in, or undefined while it has none. */
function diskOf(sizes: readonly StoredDelveSize[]): DelveDiskUsage | undefined {
	return sizes.length === 0 ? undefined : totalDiskUsage(sizes.map((s) => s.usage));
}

/** The report and its current revision, or why there are none. */
function current(q: Queries, id: ReportId): Result<Current, ReportError> {
	return andThen(reportById(q, id), (report): Result<Current, ReportError> => {
		if (report === undefined) return err({ kind: 'ReportNotFound', report: id });
		return andThen(currentRevision(q, id), (revision) =>
			revision === undefined
				? err({ kind: 'ReportHasNoRevision', report: id })
				: ok({ report, revision })
		);
	});
}

/** Like `current`, with the revision numbered `version` when one is given. */
function asOf(
	q: Queries,
	id: ReportId,
	version: RevisionNumber | undefined
): Result<Current, ReportError> {
	return andThen(current(q, id), (found): Result<Current, ReportError> => {
		const latest = found.revision.number;
		if (version === undefined || version === latest) return ok(found);
		return andThen(revisionAt(q, id, version), (revision) => {
			return revision === undefined
				? err({ kind: 'VersionNotFound', report: id, seen: version, current: latest })
				: ok({ report: found.report, revision });
		});
	});
}

/** A version's overview and sections' writing, and which were read, by the texts read. */
function summariesReadIn(
	check: ReadCheck,
	overview: AgentMarkdown | undefined,
	sections: readonly Section[]
): SummariesRead {
	const of = (place: SummaryPlace, writing: AgentWriting | undefined): WritingRead | undefined => {
		if (writing === undefined) return undefined;
		const token = writingToken(writing);
		return { token, read: check(place, token) };
	};
	return {
		overview: of(
			{ kind: 'overview' },
			overview === undefined ? undefined : overviewWriting(overview)
		),
		sections: new Map(
			sections.flatMap((s) => {
				const read = of({ kind: 'section', section: s.id }, sectionWriting(s.summary, s.lookFor));
				return read === undefined ? [] : [[s.id, read] as const];
			})
		)
	};
}

/** Like `current`, for a change: the report must be open. */
function currentOpen(q: Queries, id: ReportId): Result<Current, ReportError> {
	return andThen(current(q, id), (found) =>
		found.report.state.kind === 'open' ? ok(found) : err({ kind: 'ReportClosed', report: id })
	);
}

/**
 * Like `currentOpen`, for a change the caller made on what it saw: the current
 * revision must be the one the caller saw, or the change is refused, never made
 * on a newer one.
 */
function currentAsSeen(
	q: Queries,
	id: ReportId,
	seen: RevisionNumber
): Result<Current, ReportError> {
	return andThen(currentOpen(q, id), (found): Result<Current, ReportError> => {
		const current = found.revision.number;
		if (current === seen) return ok(found);
		return err({
			kind: seen > current ? 'VersionNotFound' : 'VersionOutOfDate',
			report: id,
			seen,
			current
		});
	});
}

/** A change to a revision's assignment state or marks, for `#changeState`. */
type StateChange<T> = (
	q: Queries,
	revision: Revision,
	diff: Diff,
	state: AssignmentState,
	marks: ReviewedMarks
) => Result<{ result: T; state: AssignmentState; marks: ReviewedMarks }, ReportError>;

/** The assignment state and reviewed marks of a revision, checked against its diff. */
function stateOf(
	q: Queries,
	revision: Revision,
	diff: Diff
): Result<{ state: AssignmentState; marks: ReviewedMarks }, ReportError> {
	return andThen(assignmentRowsFor(q, revision.id), (rows) =>
		andThen(assignmentStateFromRows(diff, rows), (state) =>
			andThen(reviewedRowsFor(q, revision.id), (marked) =>
				andThen(reviewedMarksFromRows(diff, marked), (marks) => ok({ state, marks }))
			)
		)
	);
}

/** Each section's cross-references, as rows to store. */
function referenceRowsOf(
	references: SectionReferences
): ReadonlyMap<SectionId, readonly UnitRow[]> {
	return new Map([...references].map(([section, set]) => [section, unitRowsOf(set)]));
}

/** The cross-references the rows describe, checked against the diff. */
function referencesFromRows(
	diff: Diff,
	rows: ReadonlyMap<SectionId, readonly UnitRow[]>
): Result<SectionReferences, ReportError> {
	const references = new Map<SectionId, UnitSet>();
	for (const [section, list] of rows) {
		const set = unitSetFromRows(diff, list, 'cross-references');
		if (!set.ok) return set;
		references.set(section, set.value);
	}
	return ok(references);
}

/** A revision's cross-references, read and checked against its diff. */
function referencesOf(
	q: Queries,
	revision: RevisionId,
	diff: Diff
): Result<SectionReferences, ReportError> {
	return andThen(referenceRowsFor(q, revision), (rows) => referencesFromRows(diff, rows));
}

/**
 * The reading orders the stored steps describe, checked against the diff.
 * Stored steps are kept as the version reads them (`effectiveOrders`) by every
 * write of the sorting, so their places are the steps' numbers.
 */
function ordersFromSteps(
	diff: Diff,
	stored: ReadonlyMap<SectionId, readonly StoredStep[]>
): Result<ReadingOrders, ReportError> {
	const orders = new Map<SectionId, readonly ReadingStep[]>();
	for (const [section, steps] of stored) {
		const read: ReadingStep[] = [];
		for (const step of steps) {
			const set = unitSetFromRows(diff, step.rows, 'reading order');
			if (!set.ok) return set;
			const units = set.value.files.get(step.path);
			if (units === undefined) continue;
			read.push({ path: step.path, units, note: step.note });
		}
		if (read.length > 0) orders.set(section, read);
	}
	return ok(orders);
}

/** Reading orders as the steps to store. */
function stepsToStore(orders: ReadingOrders): ReadonlyMap<SectionId, readonly StoredStep[]> {
	return new Map(
		[...orders].map(([section, steps]) => [
			section,
			steps.map((step) => ({
				path: step.path,
				note: step.note,
				rows: unitRowsOf({ files: new Map([[step.path, step.units]]) })
			}))
		])
	);
}

/**
 * The reading orders as one file's part reads them: that file's steps checked
 * against `one`, a diff of that file alone, and every other step kept in its
 * place with no units, so the steps keep their numbers.
 */
function ordersForFile(
	one: Diff,
	path: RepoPath,
	stored: ReadonlyMap<SectionId, readonly StoredStep[]>
): Result<ReadingOrders, ReportError> {
	const none = { old: RangeSet.empty, new: RangeSet.empty, file: false };
	const orders = new Map<SectionId, readonly ReadingStep[]>();
	for (const [section, steps] of stored) {
		const read: ReadingStep[] = [];
		for (const step of steps) {
			if (step.path !== path) {
				read.push({ path: step.path, units: none, note: step.note });
				continue;
			}
			const set = unitSetFromRows(one, step.rows, 'reading order');
			if (!set.ok) return set;
			read.push({ path, units: set.value.files.get(path) ?? none, note: step.note });
		}
		orders.set(section, read);
	}
	return ok(orders);
}

/** A revision's reading orders, read and checked against its diff. */
function readingOrdersOf(
	q: Queries,
	revision: RevisionId,
	diff: Diff
): Result<ReadingOrders, ReportError> {
	return andThen(readingStepsFor(q, revision), (stored) => ordersFromSteps(diff, stored));
}

/** Whether two sets of reading orders are the same steps with the same notes. */
function sameOrders(a: ReadingOrders, b: ReadingOrders): boolean {
	if (a.size !== b.size) return false;
	for (const [section, steps] of a) {
		const other = b.get(section);
		if (other === undefined || other.length !== steps.length) return false;
		for (const [at, step] of steps.entries()) {
			const that = other[at];
			if (
				that === undefined ||
				that.path !== step.path ||
				that.note !== step.note ||
				that.units.file !== step.units.file ||
				!that.units.old.equals(step.units.old) ||
				!that.units.new.equals(step.units.new)
			)
				return false;
		}
	}
	return true;
}

/** What writing an update did: made the next revision, or found the current one had changed. */
type Written =
	| 'stale'
	| {
			readonly report: ReportSummary;
			readonly revision: Revision;
			readonly summary: UpdateSummary;
	  };

/** git's diffs between an earlier version's trees and a later one's, read already. */
interface KnownTreeChanges {
	readonly from: RevisionId;
	/** The paths `heads` and `bases` are limited to, each file as the whole trees' diff has it. */
	readonly paths: ReadonlySet<RepoPath>;
	readonly heads: TreeChanges;
	readonly bases: TreeChanges;
}

/**
 * A diff too large read to compare two versions of a Delve, as that
 * comparison's error, whose words fit where it was wanted, with, for an
 * update, the Delve that keeps its last version; any other result as it is.
 */
function asComparison<T>(
	result: Result<T, ReportError>,
	comparing: ComparedFor,
	report?: ReportId
): Result<T, ReportError> {
	return result.ok || result.error.kind !== 'DiffTooLarge'
		? result
		: err(comparisonTooLarge(result.error, comparing, report));
}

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

/** What a request to the agent is about, as the page names it: the diff's path, or a section by its id. */
export type RequestAbout =
	| Extract<RequestAnchor, { kind: 'lines' | 'file' }>
	| { readonly kind: 'section'; readonly section: SectionId };

/** What a `waitForRequests` found. */
export interface Waited {
	readonly report: ReportId;
	readonly requests: readonly AgentRequest[];
	readonly more: number;
	/** Requests handed over by an earlier wait and not answered yet, with what they ask. */
	readonly unanswered: readonly AgentRequest[];
	/** Requests handed over earlier and not answered, beyond those listed. */
	readonly moreUnanswered: number;
	/** Whether the wait was stopped, by its caller going or the service closing, before its time. */
	readonly stopped: boolean;
	readonly updated: RevisionNumber | undefined;
	readonly finished: ReviewNumber | undefined;
	readonly closed: boolean;
}

/** What an answer stored, or that it was passed over as the same as the last. */
export interface Answered {
	readonly stored: boolean;
	readonly answers: number;
}

/** A request to promote, with the version it was asked on. */
interface PromoteFrom {
	readonly report: Report;
	readonly revision: Revision;
	readonly request: AgentRequest;
}

/** Whether two answers point at the same code. */
function sameExcerpts(a: readonly RequestExcerpt[], b: readonly RequestExcerpt[]): boolean {
	return (
		a.length === b.length &&
		a.every((x, i) => {
			const y = b[i];
			return (
				y !== undefined &&
				x.path === y.path &&
				x.side === y.side &&
				x.first === y.first &&
				x.last === y.last
			);
		})
	);
}

/** How many Delves' last waits are remembered, to say what happened since. */
const WAIT_SEEN_KEPT = 50;

/** How often a wait looks again for what it is not woken for: an update, a finished review, a close. */
const WAIT_CHECK_EVERY_MS = 5_000;

/** A note promoted: the version's notes now, and the comment it became; none when it was promoted already. */
export interface Promoted {
	readonly notes: readonly AgentNote[];
	readonly comment: DraftComment | undefined;
}

/** What an `add_notes` call did. */
export interface NotesAdded {
	/** Notes stored by this call. */
	readonly added: number;
	/** Notes passed over because the version holds the same note already, as when a call is sent again. */
	readonly repeated: number;
	/** The agent's earlier notes that `replace` removed: those the reviewer had not acted on. */
	readonly removed: number;
	/** Every note the version holds now, whatever the reviewer did with it. */
	readonly total: number;
	/** Those the reviewer has dismissed or promoted. */
	readonly actedOn: number;
}

/** A comment of the draft as a page showed it: which, and how many times its words had been changed. */
export interface ShownComment {
	readonly id: DraftCommentId;
	readonly edits: EditCount;
}

/** A thread the draft resolves, or opens again, as a page showed it. */
export interface ShownResolution {
	readonly thread: ThreadId;
	readonly resolved: boolean;
}

/**
 * A thread's change (DESIGN 6.5): its lines in the version it was last
 * spoken to, `from`, against what is at their place in the version shown.
 */
export interface ThreadChangeContent {
	readonly from: RevisionNumber;
	/** Its lines in version `from`; undefined when it has none to draw (`NoEarlierLines`). */
	readonly earlier: CommentAnchor | undefined;
	readonly change: ThreadChangeOutcome;
}

/**
 * The draft as a page showed it: its comments, how many times its overall
 * review had been changed, and the threads it resolves or opens again.
 */
export interface ShownDraft {
	readonly comments: readonly ShownComment[];
	readonly overall: EditCount;
	/** Left out, none. */
	readonly resolutions?: readonly ShownResolution[];
}

/** How the draft is finished and copied only. */
export interface FinishOptions {
	/**
	 * Finishes it without looking on GitHub for an earlier post of it that went
	 * unanswered, forgetting that post: the reviewer's choice when GitHub
	 * cannot be asked, knowing the review may be on GitHub too.
	 */
	readonly forgetEarlierPost?: boolean;
}

/** What finishing the draft now would hand over. */
export interface ReviewPreview {
	/** The number the review would take. */
	readonly number: ReviewNumber;
	readonly text: TextForAgent;
	/** The draft's comments it holds, as they are now. */
	readonly comments: readonly DraftComment[];
	/** The draft's overall review, as it is now. */
	readonly overall: OverallReview;
	/** The threads it resolves or opens again, as they are now. */
	readonly resolutions: readonly ShownResolution[];
	/** For a pull request's Delve, what posting it would put on GitHub; undefined for others. */
	readonly github: GitHubPreview | undefined;
}

/** What posting the draft would put on GitHub, before it is posted. */
export interface GitHubPreview {
	/** The review's text, as it is posted, without the hidden mark made when it is posted. */
	readonly body: string;
	/** Which of the draft's comments go on their lines; the rest go in the text. */
	readonly onLines: ReadonlySet<DraftCommentId>;
}

/**
 * A review just finished, and when it is one an earlier post had put on
 * GitHub, whose answer never came, found there and recorded as it was sent:
 * whether anything added or changed since stays in the draft.
 */
export interface JustFinished extends FinishedReview {
	readonly earlier: { readonly draftKept: boolean } | undefined;
}

/** The draft as stored: its comments, its overall review and the threads it resolves or opens again. */
interface Draft {
	readonly comments: readonly DraftComment[];
	readonly overall: OverallReview;
	readonly resolutions: readonly ResolutionRow[];
}

interface PreparedReview {
	readonly found: Current;
	readonly diff: Diff;
	readonly draft: Draft;
	/** The code each comment of the draft is on, in the same order. */
	readonly quoted: readonly (readonly LineText[])[];
	/** The threads of earlier reviews, as the version finished on has them. */
	readonly threads: readonly EarlierThread[];
}

interface ReviewText {
	readonly number: ReviewNumber;
	readonly text: TextForAgent;
	readonly progress: UnitProgress;
	readonly comments: readonly ReviewCommentRow[];
	readonly threads: readonly ExportedThread[];
}

/** The draft's resolutions as a page shows them. */
function shownResolutions(rows: readonly ResolutionRow[]): readonly ShownResolution[] {
	return rows.map((r) => ({ thread: r.thread, resolved: r.resolved }));
}

/**
 * The threads as a finished review hands them over: each one this version
 * has, with what the draft replies to it and does to it.
 */
function exportedThreads(
	threads: readonly EarlierThread[],
	draft: Draft,
	quotedOf: (thread: EarlierThread) => readonly LineText[]
): readonly ExportedThread[] {
	const replies = new Map(
		draft.comments.flatMap((c) => (c.replyTo === undefined ? [] : [[c.replyTo, c.body] as const]))
	);
	const actions = new Map(draft.resolutions.map((r) => [r.thread, r.resolved]));
	return threads.flatMap((thread): ExportedThread[] => {
		const [start, ...rest] = thread.messages;
		if (start === undefined) return [];
		const action = actions.get(thread.id);
		return [
			{
				start: {
					kind: start.kind,
					anchor: start.anchor,
					version: start.version,
					body: start.body,
					quoted: quotedOf(thread)
				},
				from: start.review,
				replies: rest.map((m) => ({ review: m.review, body: m.body })),
				at: thread.at,
				status: thread.status,
				reply: replies.get(thread.id),
				action: action === undefined ? undefined : action ? 'resolved' : 'reopened'
			}
		];
	});
}

/**
 * A stored thread as version `version` shows it, or undefined when it was
 * started on a later version than that, or not yet followed to it.
 */
/** Whether a thread was started before `version` and not yet followed to it. */
function threadBehind(stored: StoredThread, version: Revision): boolean {
	return (
		!stored.places.some((p) => p.revision === version.id) &&
		stored.places.some((p) => p.version < version.number)
	);
}

/**
 * A thread as it stood when review `number` was finished: started by it or
 * an earlier review, with only the messages and resolutions of that review
 * and earlier ones; undefined for one a later review started.
 */
function threadAsOf(stored: StoredThread, number: ReviewNumber): StoredThread | undefined {
	if ((stored.messages[0]?.review ?? number) > number) return undefined;
	const messages = stored.messages.filter((m) => m.review <= number);
	return {
		...stored,
		messages,
		resolutions: stored.resolutions.filter((r) => r.review <= number)
	};
}

/**
 * What `threadChange` reads of the database: the thread's lines then and
 * now, and the two versions; or, with no earlier lines to draw, why.
 */
type FoundThreadChange =
	| {
			readonly kind: 'found';
			readonly report: Report;
			readonly shown: Revision;
			/** The version it was last spoken to. */
			readonly earlier: Revision;
			readonly anchor: CommentAnchor;
			readonly here: CommentAnchor | undefined;
	  }
	| { readonly kind: 'none'; readonly from: RevisionNumber; readonly why: NoEarlierLines };

function threadIn(stored: StoredThread, version: Revision): EarlierThread | undefined {
	const here = stored.places.find((p) => p.revision === version.id);
	const start = stored.messages[0];
	if (here === undefined || start === undefined) return undefined;
	return {
		id: stored.id,
		kind: start.kind,
		messages: stored.messages,
		quoted: stored.quoted,
		at: here.anchor,
		status: threadStatus(
			stored.messages,
			stored.resolutions,
			stored.places.filter((p) => p.version <= version.number),
			version.number
		)
	};
}

/** Whether the draft holds exactly the comments shown, each with the words shown, and the overall review shown. */
function sameDraft(draft: Draft, shown: ShownDraft): boolean {
	if (draft.overall.edits !== shown.overall) return false;
	const shownResolutions = shown.resolutions ?? [];
	if (draft.resolutions.length !== shownResolutions.length) return false;
	const resolved = new Map(shownResolutions.map((r) => [r.thread, r.resolved]));
	if (draft.resolutions.some((r) => resolved.get(r.thread) !== r.resolved)) return false;
	if (draft.comments.length !== shown.comments.length) return false;
	const edits = new Map(shown.comments.map((c) => [c.id, c.edits]));
	return draft.comments.every((c) => edits.get(c.id) === c.edits);
}

/** Whether the draft holds anything to finish: a comment, or an overall review. */
function anythingToFinish(draft: Draft): boolean {
	return draft.comments.length > 0 || isWritten(draft.overall.body) || draft.resolutions.length > 0;
}

/** The Delve's draft as stored. */
function draftOf(q: Queries, report: ReportId): Result<Draft, ReportError> {
	return andThen(draftCommentsOf(q, report), (comments) =>
		andThen(draftSummaryOf(q, report), (overall) =>
			andThen(draftResolutionsOf(q, report), (resolutions) =>
				ok({ comments, overall, resolutions })
			)
		)
	);
}

/**
 * Whether the draft may be finished as a page showed it: only when it holds
 * exactly the comments shown, each with the words shown, and the overall
 * review shown, and at least one comment or an overall review.
 * When the comments shown are no longer in the draft because they were
 * finished, as from another tab, it says as which review.
 */
function finishable(
	q: Queries,
	report: ReportId,
	draft: Draft,
	shown: ShownDraft
): Result<undefined, ReportError> {
	if (sameDraft(draft, shown)) {
		return anythingToFinish(draft) ? ok(undefined) : err({ kind: 'NothingToFinish' });
	}
	const inDraft = new Set(draft.comments.map((c) => c.id));
	for (const comment of shown.comments) {
		if (inDraft.has(comment.id)) continue;
		const holding = reviewHolding(q, report, comment.id);
		if (!holding.ok) return holding;
		if (holding.value !== undefined)
			return err({ kind: 'CommentsFinished', number: holding.value });
	}
	return err({ kind: 'DraftChanged' });
}

/** Why a comment is not in the draft: finished as part of a review, or deleted. */
function notInDraft(
	q: Queries,
	report: ReportId,
	comment: DraftCommentId
): Result<never, ReportError> {
	const holding = reviewHolding(q, report, comment);
	if (!holding.ok) return holding;
	return err(
		holding.value === undefined
			? { kind: 'CommentNotFound' }
			: { kind: 'CommentFinished', number: holding.value }
	);
}

/** The draft's comments as a finished review keeps them, each on the revision it was written on. */
function frozenComments(
	q: Queries,
	report: ReportId,
	draft: readonly DraftComment[],
	quoted: readonly (readonly LineText[])[]
): Result<readonly ReviewCommentRow[], ReportError> {
	const rows: ReviewCommentRow[] = [];
	for (const [i, c] of draft.entries()) {
		const revision = revisionAt(q, report, c.version);
		if (!revision.ok) return revision;
		if (revision.value === undefined) {
			return err({
				kind: 'StoredRowInvalid',
				table: 'draft_comments',
				detail: `a comment on version ${String(c.version)}, which the Delve does not have`
			});
		}
		rows.push({
			draft: c.id,
			revision: revision.value.id,
			comment: {
				kind: c.kind,
				anchor: c.anchor,
				version: c.version,
				body: c.body,
				quoted: quoted[i] ?? []
			},
			writtenAt: c.writtenAt,
			replyTo: c.replyTo
		});
	}
	return ok(rows);
}

/**
 * Whether GitHub surely made no review of a post that failed so, so that
 * nothing needs looking for on GitHub before the next: it refused it, or it
 * was never asked. Otherwise, as when it did not answer in time, the review
 * may be there.
 */
function surelyNotPosted(problem: ReviewPostProblem): boolean {
	switch (problem.kind) {
		case 'unreachable':
		case 'unanswered':
		case 'unreadable':
			return false;
		case 'signed-out':
		case 'sign-in-refused':
		case 'not-allowed':
		case 'rate-limited':
		case 'pending-review-exists':
		case 'own-pull-request':
		case 'refused':
		case 'lines-refused':
		case 'too-long':
		case 'moved-on':
		case 'closed':
		case 'being-posted':
		case 'no-commit':
		case 'earlier-post-recent':
		case 'earlier-post-unchecked':
			return true;
	}
}

/**
 * The refusal of a finish or a post while another of the same Delve's is
 * under way, with the pull request it may be being posted to, if any.
 */
function beingFinished(q: Queries, id: ReportId): Result<never, ReportError> {
	const found = reportById(q, id);
	const source = found.ok ? found.value?.source : undefined;
	return err({
		kind: 'ReviewNotPosted',
		pullRequest: source?.kind === 'github' ? source.pullRequest : undefined,
		problem: { kind: 'being-posted' }
	});
}

export class ReportService {
	readonly #db: Database;
	readonly #dataDirectory: AbsolutePath;
	readonly #clock: Clock;
	readonly #ids: IdSource;
	readonly #repository: RepositoryOptions;
	readonly #diffs = new Map<string, Promise<Result<Diff, ReportError>>>();
	readonly #checks = new Map<ReportId, Remembered>();
	/**
	 * Snapshots taken and not yet referred to by a revision or deleted, as
	 * `store/snapshot`: the one a check keeps for the next update, and any an
	 * open, a check or an update is using. Tidying never removes them.
	 */
	readonly #held = new Set<string>();
	/** Stores snapshots were discarded from since they were last collected. */
	readonly #discarded = new Set<StoreId>();
	/**
	 * Stores a Delve was deleted from, with when, by the service's clock, to
	 * collect them again (`collectFreedStores`).
	 */
	readonly #collectAfter = new Map<StoreId, number>();
	/** Checks under way, by report and revision, so callers at the same time share one. */
	readonly #checking = new Map<string, Promise<Result<SourceCheck, ReportError>>>();
	readonly #log: (line: string) => void;
	/** What has been logged already, so a damaged entry is logged once, not on every listing. */
	readonly #logged = new Set<string>();
	/** Files' colours, kept by blob and language for the daemon's life. */
	readonly #colours: ColourCache;
	/** The thread that colours them, off the daemon's own (`colour-worker.ts`). */
	readonly #colourWorker: ColourWorker;
	/** What each Delve takes on disk, measured in the background (`measureDiskUsage`). */
	readonly #disk: DiskUsage;
	/**
	 * Search indexes of the diffs searched last, by revision, view and how the
	 * revision's lines are sorted, so sorting them again makes a new one.
	 */
	readonly #searchIndexes = new Map<string, SearchIndex>();
	/** The comparisons between two versions made last, by the two revisions' ids. */
	readonly #comparisons = new Map<string, Promise<Result<Comparison, ReportError>>>();
	/**
	 * Every write of a revision's sorting, its sections and which lines are in
	 * them, counted: the count is part of a search index's key.
	 */
	readonly #sorting = new SortingWrites();
	readonly #frameVersions = new FrameVersions();
	/** Which Delves an agent waits on for requests, by the service's clock. */
	readonly #listening: ReturnType<typeof agentListening>;
	/** Set once the service closes: every wait then ends. */
	#closing = false;
	/** The waits to wake, by Delve, when a request is asked. */
	readonly #waiters = new Map<ReportId, Set<() => void>>();
	/** What the last wait on each Delve saw, so the next says what happened since. */
	readonly #waitSeen = new Map<
		ReportId,
		{ readonly version: RevisionNumber; readonly review: ReviewNumber | undefined }
	>();
	readonly #github: GitHubAccess;
	readonly #mostDiffBytes: ByteSize;
	/**
	 * Delves whose draft is being finished or posted to GitHub now, by either
	 * press, so it is neither posted nor finished twice.
	 */
	readonly #finishing = new Set<ReportId>();
	/** Threads being followed to a version, by Delve and version, so two runs are one. */
	readonly #following = new Map<string, Promise<Result<void, ReportError>>>();
	/** What GitHub last said of each pull request, by its identity, and when. */
	readonly #pullRequests = new Map<string, KeptPullRequest>();
	/**
	 * GitHub's last refusal to say of a pull request, other than for too many
	 * requests, by the pull request's identity: when, and for how many
	 * milliseconds it stands.
	 */
	readonly #pullRequestRefusals = new Map<
		string,
		{ readonly error: GitHubApiError; readonly at: Timestamp; readonly wait: number }
	>();
	/**
	 * GitHub's last refusal for too many requests, by host and whether it was
	 * asked signed in (`rateLimitKey`), since GitHub counts requests by account,
	 * or by computer for a person signed out, not by pull request: when, and for
	 * how many milliseconds it stands.
	 */
	readonly #rateLimits = new Map<
		string,
		{ readonly error: GitHubRateLimited; readonly at: Timestamp; readonly wait: number }
	>();

	private constructor(db: Database, options: ReportServiceOptions) {
		this.#db = db;
		this.#dataDirectory = options.dataDirectory;
		this.#clock = options.clock;
		this.#listening = agentListening(options.clock);
		this.#ids = options.ids;
		this.#repository = options.repository ?? {};
		this.#github = options.github ?? machineGitHubAccess();
		this.#mostDiffBytes = options.mostDiffBytes ?? MOST_DIFF_BYTES;
		this.#log =
			options.log ??
			((line) => {
				console.error(line);
			});
		this.#colourWorker = new ColourWorker(this.#log);
		this.#colours = new ColourCache(this.#colourWorker.colour, this.#log);
		this.#disk = new DiskUsage(db, options.dataDirectory, options.clock, this.#log);
	}

	/** Opens the service on a data directory, making its database if there is none. */
	static async open(options: ReportServiceOptions): Promise<Result<ReportService, DatabaseError>> {
		const db = await Database.open(options.dataDirectory, options.clock);
		if (!db.ok) return db;
		const service = new ReportService(db.value, options);
		await service.#checkOldRevisions();
		return ok(service);
	}

	/**
	 * Gets colouring ready for a page about to ask for colours: starts the
	 * highlighting worker if it is not running, so the first screen's colours
	 * do not wait for it to start.
	 */
	prepareColouring(): void {
		this.#colourWorker.prepare();
	}

	/** Closes the database. The service cannot be used afterwards. */
	close(): void {
		// Every wait ends first, and none touches the database again.
		this.#closing = true;
		for (const id of [...this.#waiters.keys()]) this.#wake(id);
		// What it is colouring is answered as not coloured, and the thread ends.
		void this.#colourWorker.close();
		this.#db.close();
	}

	/**
	 * The no-argument start (DESIGN 3): opens what a person most plausibly wants
	 * to review in `directory`, or says what to choose between, or why there is
	 * nothing.
	 */
	async start(directory: AbsolutePath): Promise<Result<StartOutcome, ReportError>> {
		const suggested = await suggestSource(directory, this.#repository);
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
	 * What the no-argument start would offer in `directory`, without opening
	 * anything: for the start page and its choice, which may be reloaded.
	 */
	async suggest(directory: AbsolutePath): Promise<Result<SuggestedSource, ReportError>> {
		return suggestSource(directory, this.#repository);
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
		const repo = await locateRepository(directory, this.#repository);
		if (!repo.ok) return repo;
		const changes = await sourceHasChanges(repo.value, spec);
		if (!changes.ok) return changes;
		// Opening it would also need its store: say so if that cannot be made.
		const usable = await checkStoreUsable(this.#dataDirectory, repo.value.storeId);
		if (!usable.ok) return usable;
		return ok(changes.value ? 'changes' : 'nothing');
	}

	/**
	 * What the choose page shows of the repository at
	 * `directory`: its branches (with `find`, those whose name holds it), and
	 * when it last fetched. Only reads the repository.
	 */
	async branches(
		directory: AbsolutePath,
		find: string
	): Promise<Result<RepositoryBranches, ReportError>> {
		const repo = await locateRepository(directory, this.#repository);
		if (!repo.ok) return repo;
		const branches = await listBranches(repo.value, find);
		if (!branches.ok) return branches;
		// Only asked of a repository with no branch at all: one with a branch has commits.
		const none = find.trim() === '' && branches.value.shown.length === 0;
		const head = none ? await headCommit(repo.value) : undefined;
		if (head?.ok === false) return head;
		const gitHub = await gitHubRemoteOf(repo.value);
		if (!gitHub.ok) return gitHub;
		return ok({
			repository: repositoryLabel(worktreeOf(repo.value)),
			branches: branches.value,
			lastFetch: await lastFetch(repo.value, branches.value.remotes, branches.value.main),
			noCommits: head !== undefined && head.value === undefined,
			gitHub: gitHub.value
		});
	}

	/**
	 * The open pull requests of the repository at `directory`, from its remote
	 * on GitHub (`upstream`, then `origin`, first), most recently updated first: a network call,
	 * made only when a person asks for the list. `NotOnGitHub` when no remote
	 * of it is on GitHub. Writes nothing.
	 */
	async pullRequests(
		directory: AbsolutePath
	): Promise<Result<RepositoryPullRequests, ReportError>> {
		const repo = await locateRepository(directory, this.#repository);
		if (!repo.ok) return repo;
		const gitHub = await gitHubRemoteOf(repo.value);
		if (!gitHub.ok) return gitHub;
		if (gitHub.value === undefined)
			return err({ kind: 'NotOnGitHub', directory: worktreeOf(repo.value) });
		const { remote, repository } = gitHub.value;
		const limited = await this.#rateLimited(repository.host);
		if (limited !== undefined) return err(limited);
		const now = this.#clock.now();
		const pulls = await listOpenPullRequests(this.#github, repository, now);
		if (!pulls.ok) {
			this.#noteRateLimit(pulls.error, now);
			return pulls;
		}
		return ok({ remote, repository, pulls: pulls.value });
	}

	/**
	 * A page of a branch's commits, from `from` (a previous page's `next`) or its
	 * newest. Finds the main branch alone: no page measures the other branches.
	 */
	async commits(
		directory: AbsolutePath,
		branch: BranchRef,
		from: PageStart | undefined
	): Promise<Result<CommitPage, ReportError>> {
		const repo = await locateRepository(directory, this.#repository);
		if (!repo.ok) return repo;
		const main = await mainBranch(repo.value);
		if (!main.ok) return main;
		return listCommits(repo.value, branch, from, main.value);
	}

	/** The size of the diff a run of commits makes: `from` (undefined for nothing before) to `to`. */
	async runSize(
		directory: AbsolutePath,
		from: CommitId | undefined,
		to: CommitId
	): Promise<Result<CommitSize | undefined, ReportError>> {
		const repo = await locateRepository(directory, this.#repository);
		return repo.ok ? rangeSize(repo.value, from, to) : repo;
	}

	/**
	 * Asks each of the repository's remotes what its branches are at, at once,
	 * and compares them with what this copy last fetched. The only network call
	 * for a local repository, made only when a person asks; writes nothing.
	 */
	async checkRemotes(
		directory: AbsolutePath
	): Promise<Result<readonly RemoteOutcome[], ReportError>> {
		const repo = await locateRepository(directory, this.#repository);
		if (!repo.ok) return repo;
		const remotes = await remotesOf(repo.value);
		if (!remotes.ok) return remotes;
		const tracked = await trackedBranches(repo.value);
		if (!tracked.ok) return tracked;
		return ok(
			await Promise.all(
				remotes.value.map((remote) => checkRemote(repo.value, remote, tracked.value))
			)
		);
	}

	/**
	 * Opens a source in the repository at `directory`: resumes its open report,
	 * or takes a snapshot and makes a new report with revision 1, everything
	 * uncategorised except what the built-in rules ignore.
	 */
	async open(directory: AbsolutePath, spec: SourceSpec): Promise<Result<OpenOutcome, ReportError>> {
		const repo = await locateRepository(directory, this.#repository);
		if (!repo.ok) return repo;
		if (spec.kind === 'pull-request') {
			// A pull request is opened from a clone of its repository, whose objects it borrows.
			const clone = await cloneOf(repo.value, spec.pullRequest);
			if (!clone.ok) return clone;
		}
		return this.#openIn(repo.value, spec);
	}

	/**
	 * Everything a report page shows, from the database and the store; the
	 * repository is not touched. Its current revision, or with `version` that
	 * revision, so a page showing an earlier version keeps reading it after an
	 * update; a version it never had is `VersionNotFound`. Everything, the
	 * summary too, is of the revision loaded. With `review`, the Delve as it
	 * stood when that review was finished (DESIGN 6.4): its version, with the
	 * reviewed marks the review copied and its progress, and the threads with
	 * only what that review and earlier ones said; `ReviewNotFound` for one
	 * it never had.
	 */
	async load(
		id: ReportId,
		version?: RevisionNumber,
		review?: ReviewNumber
	): Promise<Result<LoadedReport, ReportError>> {
		const past =
			review === undefined
				? ok(undefined)
				: this.#db.read((q) =>
						andThen(current(q, id), () =>
							andThen(reviewOf(q, id, review), (found): Result<FinishedReview, ReportError> =>
								found === undefined ? err({ kind: 'ReviewNotFound', number: review }) : ok(found)
							)
						)
					);
		if (!past.ok) return past;
		const finished = past.value;
		const shown = this.#db.read((q) => asOf(q, id, finished?.version ?? version));
		if (!shown.ok) return shown;
		const { report } = shown.value;
		const content = await this.#contentOf(report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff, revision } = content.value;
		let threads: readonly StoredThread[] = [];
		const found = this.#db.read((q): Result<StoredFrame, ReportError> => {
			// Sample before reading the rows, so a concurrent commit cannot give
			// older rows a newer stamp. Both stamps are conservative on a race.
			const elsewhere = writesElsewhere(q);
			const sorting = this.#sortingOf(revision.id, elsewhere);
			const assignments = this.#assignmentsOf(revision.id, elsewhere);
			const stored = threadsOf(q, id);
			if (!stored.ok) return stored;
			threads = stored.value;
			return andThen(asOf(q, id, revision.number), (shownNow) =>
				andThen(sectionsOf(q, revision.id), (sections) =>
					andThen(assignmentRowsFor(q, revision.id), (rows) =>
						andThen(
							finished === undefined
								? reviewedRowsFor(q, revision.id)
								: reviewMarkRowsOf(q, id, finished.number),
							(marked) =>
								andThen(newUnitRowsFor(q, revision.id), (fresh) =>
									andThen(unmarkedUnitRowsFor(q, revision.id), (unmarked) =>
										andThen(revisionUpdateFor(q, revision.id), (summary) =>
											andThen(referenceRowsFor(q, revision.id), (referenceRows) =>
												andThen(readingStepsFor(q, revision.id), (readingSteps) =>
													andThen(overviewOf(q, revision.id), (overview) =>
														andThen(summariesReadOf(q, id), (readCheck) =>
															andThen(agentNotesOf(q, revision.id), (notes) =>
																andThen(agentRequestsOf(q, id), (requests) =>
																	andThen(notesLeftBehind(q, id, revision.number), (earlierNotes) =>
																		ok({
																			sections,
																			rows,
																			marked,
																			fresh,
																			unmarked,
																			summary,
																			referenceRows,
																			readingSteps,
																			overview,
																			readCheck,
																			notes,
																			earlierNotes,
																			requests,
																			sorting,
																			assignments,
																			shown: shownNow
																		})
																	)
																)
															)
														)
													)
												)
											)
										)
									)
								)
						)
					)
				)
			);
		});
		if (!found.ok) return found;
		// A thread not followed to this version yet, as one an older daemon made or an
		// earlier version still shown, is followed in the background; the page has it
		// on its next read.
		if (threads.some((t) => threadBehind(t, revision))) {
			void this.#followThreadsOrLog(found.value.shown.report, revision);
		}
		const { sections, rows, marked, summary } = found.value;
		const state = assignmentStateFromRows(diff, rows);
		if (!state.ok) return state;
		const reviewed = reviewedMarksFromRows(diff, marked);
		if (!reviewed.ok) return reviewed;
		const fresh = unitSetFromRows(diff, found.value.fresh, 'new changes');
		if (!fresh.ok) return fresh;
		const unmarked = unitSetFromRows(diff, found.value.unmarked, 'unmarked changes');
		if (!unmarked.ok) return unmarked;
		const references = referencesFromRows(diff, found.value.referenceRows);
		if (!references.ok) return references;
		const stored = ordersFromSteps(diff, found.value.readingSteps);
		if (!stored.ok) return stored;
		// Trimmed as read, so no write that skipped the trim can make two steps share a unit.
		const readingOrders = effectiveOrders(diff, state.value, stored.value);
		const shownSummary = summaryOf(found.value.shown.report, found.value.shown.revision);
		const latestReview = this.#db.read((q) => latestReviewNumber(q, id));
		if (!latestReview.ok) return latestReview;
		// Cheap: two small reads of numbers and times, never a comparison.
		const choices =
			finished === undefined
				? this.#db.read((q) =>
						andThen(versionTimesOf(q, id), (versions) =>
							map(reviewTimesOf(q, id), (reviews) =>
								sinceChoices(versions, reviews, revision.number)
							)
						)
					)
				: ok([]);
		if (!choices.ok) return choices;
		return ok({
			latestReview: latestReview.value,
			sinceChoices: choices.value,
			asOf:
				finished === undefined
					? undefined
					: { number: finished.number, submittedAt: finished.submittedAt },
			summary:
				finished === undefined ? shownSummary : { ...shownSummary, progress: finished.progress },
			report: found.value.shown.report,
			revision: found.value.shown.revision,
			snapshot,
			diff: diff,
			sections,
			references: references.value,
			readingOrders,
			overview: found.value.overview,
			read: summariesReadIn(found.value.readCheck, found.value.overview, sections),
			// As of a review: the agent's notes and the questions asked by then, with the answers given by then.
			notes:
				finished === undefined
					? found.value.notes
					: found.value.notes.filter((n) => n.writtenAt <= finished.submittedAt),
			earlierNotes: found.value.earlierNotes,
			requests:
				finished === undefined
					? found.value.requests
					: requestsAsOf(found.value.requests, finished.submittedAt),
			threads:
				finished === undefined
					? this.#shownThreads(threads, revision)
					: this.#shownThreads(
							threads.flatMap((t) => {
								const then = threadAsOf(t, finished.number);
								return then === undefined ? [] : [then];
							}),
							revision
						),
			agentListening: this.#listening.listening(id),
			frame: this.#frameOf(found.value.shown.report, revision.id, found.value.sorting),
			sorting: found.value.sorting,
			assignments: found.value.assignments,
			state: state.value,
			reviewed: reviewed.value,
			progress: reviewProgress(
				diff,
				state.value,
				reviewed.value,
				'sections',
				sections.map((s) => s.id)
			),
			leftOut: revision.leftOut,
			update:
				summary === undefined
					? undefined
					: { revision: revision.number, at: revision.takenAt, summary },
			fresh: fresh.value,
			unmarked: unmarked.value
		});
	}

	/**
	 * Follows the Delve's threads (DESIGN 6.3) to version `to`: each one not
	 * yet followed there, from the latest earlier version it was followed to,
	 * through git's diff between the two versions' trees of its side and the
	 * two versions' diffs (`followThread`), kept in `thread_places`, so each
	 * thread is followed to each version once. One whose lines are gone stays
	 * gone. Each thread is followed on its own: when the earlier version's diff
	 * cannot be read, it is followed by its tree alone, and when the trees
	 * cannot be compared, its lines are taken as gone, so it is still shown,
	 * with the code it was on, and the failure is logged rather than tried
	 * again for ever. Run when an update makes a version (with the trees' diffs
	 * it read, `known`), before the draft is replied to, resolved, previewed or
	 * finished, after a review is finished, when a page reads a version some
	 * thread is not followed to yet, and when the daemon starts. Two runs for
	 * one version are one.
	 */
	#followThreads(
		report: Report,
		to: Revision,
		known?: KnownTreeChanges,
		stop?: AbortSignal
	): Promise<Result<void, ReportError>> {
		const key = `${report.id}:${to.id}`;
		const running = this.#following.get(key);
		if (running !== undefined) return running;
		const run = this.#follow(report, to, known, stop).finally(() => {
			this.#following.delete(key);
		});
		this.#following.set(key, run);
		return run;
	}

	async #follow(
		report: Report,
		to: Revision,
		known: KnownTreeChanges | undefined,
		stop: AbortSignal | undefined
	): Promise<Result<void, ReportError>> {
		const stored = this.#db.read((q) => threadsOf(q, report.id));
		if (!stored.ok) return stored;
		const behind = stored.value.filter((t) => threadBehind(t, to));
		if (behind.length === 0) return ok(undefined);
		const revisions = this.#db.read((q) => revisionsOf(q, report.id));
		if (!revisions.ok) return revisions;
		const byId = new Map(revisions.value.map((r) => [r.id, r]));
		const target = await this.#contentOf(report, to);
		if (!target.ok) return target;
		const store = target.value.snapshot.store;
		const read = new Map<RevisionId, VersionChanges | undefined>();
		/** Where each thread behind was last followed to, by the revision it was followed to there. */
		const lastPlaces = behind.map((thread) => ({
			thread,
			from: thread.places.filter((p) => p.version < to.number).at(-1)
		}));
		/** The paths of the threads last followed to `from` on one side, all their trees' diffs are read for. */
		const pathsOn = (from: Revision, side: Side): ReadonlySet<RepoPath> =>
			new Set(
				lastPlaces.flatMap(({ from: place }) =>
					place?.revision === from.id && place.anchor?.side === side ? [place.anchor.path] : []
				)
			);
		const trees = async (
			from: Revision,
			a: Revision['headTree'],
			b: Revision['headTree'],
			paths: ReadonlySet<RepoPath>
		): Promise<Result<TreeChanges, ReportError>> => {
			if (from.store !== to.store) return ok({ kind: 'unrelated' });
			const files = await readTreeDiffAround(store, a, b, paths, this.#mostDiffBytes);
			return files.ok ? ok({ kind: 'diff', files: files.value }) : files;
		};
		const covers = (paths: ReadonlySet<RepoPath>): boolean =>
			known !== undefined && [...paths].every((path) => known.paths.has(path));
		const problem = (from: Revision, error: ReportError): void => {
			this.#logOnce(
				`diff delver could not compare version ${String(from.number)} of ${report.id} with version ${String(to.number)} to follow the comments of earlier reviews, so their lines are taken as gone: ${describeReportError(error)}`
			);
		};
		/** The two versions' changes, or undefined when their trees cannot be compared. */
		const changesFrom = async (from: Revision): Promise<VersionChanges | undefined> => {
			if (read.has(from.id)) return read.get(from.id);
			// The update's own reads serve when they hold every thread's file.
			const headPaths = pathsOn(from, 'new');
			const basePaths = pathsOn(from, 'old');
			const heads =
				known?.from === from.id && covers(headPaths)
					? ok(known.heads)
					: await trees(from, from.headTree, to.headTree, headPaths);
			const bases =
				known?.from === from.id && covers(basePaths)
					? ok(known.bases)
					: await trees(from, from.baseTree, to.baseTree, basePaths);
			let changes: VersionChanges | undefined;
			if (!heads.ok) problem(from, heads.error);
			else if (!bases.ok) problem(from, bases.error);
			else {
				// Without the earlier diff, an old-side thread is followed by its tree alone.
				const earlier = await this.#contentOf(report, from);
				changes = {
					heads: heads.value,
					bases: bases.value,
					before: earlier.ok ? earlier.value.diff : undefined,
					after: target.value.diff
				};
			}
			read.set(from.id, changes);
			return changes;
		};
		const places: { thread: ThreadId; anchor: CommentAnchor | undefined; edited: boolean }[] = [];
		for (const { thread, from } of lastPlaces) {
			if (stop?.aborted === true) break;
			const earlier = from === undefined ? undefined : byId.get(from.revision);
			if (from?.anchor === undefined || earlier === undefined) {
				places.push({ thread: thread.id, anchor: undefined, edited: false });
				continue;
			}
			const changes = await changesFrom(earlier);
			const moved: Reanchored =
				changes === undefined ? { kind: 'gone' } : followThread(from.anchor, changes);
			places.push(
				moved.kind === 'lines'
					? { thread: thread.id, anchor: moved.anchor, edited: moved.edited }
					: { thread: thread.id, anchor: undefined, edited: true }
			);
		}
		if (places.length === 0) return ok(undefined);
		const written = this.#db.write((q): Result<undefined, ReportError> => {
			for (const p of places) insertThreadPlace(q, p.thread, to.id, p.anchor, p.edited);
			return ok(undefined);
		});
		if (!written.ok) return written;
		// A page that read this version's frame before reads it again, with the threads.
		this.#frameVersions.edited(to.id);
		return ok(undefined);
	}

	/** `#followThreads`, saying in the log when it could not: what it was run for goes on. */
	async #followThreadsOrLog(
		report: Report,
		to: Revision,
		known?: KnownTreeChanges,
		stop?: AbortSignal
	): Promise<void> {
		let followed: Result<void, ReportError>;
		try {
			followed = await this.#followThreads(report, to, known, stop);
		} catch (error) {
			this.#log(
				`diff delver stopped following the comments of earlier reviews of ${report.id}: ${error instanceof Error ? error.message : String(error)}`
			);
			return;
		}
		if (!followed.ok) {
			this.#log(
				`diff delver could not follow the comments of earlier reviews of ${report.id} to its version ${String(to.number)}: ${describeReportError(followed.error)}`
			);
		}
	}

	/** Follows a Delve's threads to its current version, saying in the log when it could not. */
	async #catchUpThreads(id: ReportId, stop?: AbortSignal): Promise<void> {
		const found = this.#db.read((q) => current(q, id));
		if (found.ok) {
			await this.#followThreadsOrLog(found.value.report, found.value.revision, undefined, stop);
		}
	}

	/**
	 * Follows every Delve's threads to its current version, one Delve at a
	 * time, for the daemon once it is serving: threads an earlier diff delver
	 * made of its finished reviews, or a daemon stopped before following them.
	 * It stops between threads once `stop` fires, and never fails: what it
	 * could not follow is in the log.
	 */
	async followAllThreads(stop?: AbortSignal): Promise<void> {
		try {
			const listed = this.list();
			if (!listed.ok) return;
			for (const entry of listed.value) {
				if (stop?.aborted === true) return;
				if (entry.kind === 'report') await this.#catchUpThreads(entry.id, stop);
			}
		} catch (error) {
			this.#log(
				`diff delver stopped following the comments of earlier reviews: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}

	/** The Delve's threads as the current version has them, from what is stored. */
	#threadsNow(id: ReportId): Result<readonly EarlierThread[], ReportError> {
		return this.#db.read((q) =>
			andThen(current(q, id), ({ revision }) =>
				map(threadsOf(q, id), (stored) => this.#shownThreads(stored, revision))
			)
		);
	}

	#shownThreads(stored: readonly StoredThread[], revision: Revision): readonly EarlierThread[] {
		return stored.flatMap((t) => {
			const shown = threadIn(t, revision);
			return shown === undefined ? [] : [shown];
		});
	}

	/** Compares stamps without reading the snapshot, assignments, parts or marks. */
	frameUnchanged(
		id: ReportId,
		version: RevisionNumber,
		frame: string
	): Result<boolean, ReportError> {
		return this.#db.read((q) => {
			const elsewhere = writesElsewhere(q);
			return map(
				asOf(q, id, version),
				({ report, revision }) =>
					this.#frameOf(report, revision.id, this.#sortingOf(revision.id, elsewhere)) === frame
			);
		});
	}

	/** The frame's stamp, which changes too when an agent starts or stops listening. */
	#frameOf(report: Report, revision: RevisionId, sorting: string): string {
		const listening = this.#listening.listening(report.id) ? 'listening' : 'alone';
		return `${this.#frameVersions.frame(report, revision, sorting)}:${listening}`;
	}

	#sortingOf(revision: RevisionId, elsewhere: number | undefined): string {
		return this.#frameVersions.stamp(revision, this.#sorting.countOf(revision), elsewhere);
	}

	#assignmentsOf(revision: RevisionId, elsewhere: number | undefined): string {
		return this.#frameVersions.stamp(revision, this.#sorting.assignmentsOf(revision), elsewhere);
	}

	/**
	 * Every report, open and closed, most recently active first. A report whose
	 * rows cannot be read is listed as damaged in its place, so one bad row
	 * never hides the others.
	 */
	list(): Result<readonly ListedReport[], ReportError> {
		return this.#db.read((q): Result<readonly ListedReport[], ReportError> => {
			const revisions = currentRevisions(q);
			const sizes = Map.groupBy(everyDelveSize(q), (s) => s.report);
			const damaged = (id: ReportId | undefined, error: ReportError): ListedReport => {
				this.#logOnce(
					`A saved diff (${id ?? 'its id cannot be read'}) is damaged: ${JSON.stringify(error)}`
				);
				return { kind: 'damaged', id, problem: describeReportError(error) };
			};
			return ok(
				everyReport(q).map((row): ListedReport => {
					if (!row.ok) return damaged(row.error.id, row.error.error);
					const report = row.value;
					const revision = revisions.get(report.id);
					if (revision === undefined) {
						return damaged(report.id, { kind: 'ReportHasNoRevision', report: report.id });
					}
					if (!revision.ok) return damaged(report.id, revision.error);
					const disk = diskOf(sizes.get(report.id) ?? []);
					return { kind: 'report', ...summaryOf(report, revision.value, disk) };
				})
			);
		});
	}

	/** One report as the list gives it, without reading the others. */
	summary(id: ReportId): Result<ReportSummary, ReportError> {
		return this.#db.read((q) =>
			andThen(current(q, id), ({ report, revision }) =>
				ok(summaryOf(report, revision, diskOf(delveSizesOf(q, id))))
			)
		);
	}

	/**
	 * The agent's `upsert_sections`: creates, retitles, summarises, reorders and
	 * removes the sections of the current revision, and sets their
	 * cross-references, all or nothing (`applySectionChange`). Returns them in
	 * reading order. `seen` is the version the caller worked on; when the report
	 * has been updated since, nothing changes and the answer is `VersionOutOfDate`.
	 * `beside` is the files of its trees beside the diff that a path the agent
	 * sent may name (`FilesBesideDiff`), found by the caller.
	 */
	async upsertSections(
		id: ReportId,
		seen: RevisionNumber,
		requests: readonly SectionRequest[],
		order?: readonly string[],
		remove?: readonly string[],
		beside: FilesBesideDiff = NO_FILES_BESIDE
	): Promise<Result<readonly Section[], ReportError>> {
		const found = this.#db.read((q) => currentAsSeen(q, id, seen));
		if (!found.ok) return found;
		const content = await this.#contentOf(found.value.report, found.value.revision);
		if (!content.ok) return content;
		const { diff, revision } = content.value;
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now): Result<readonly Section[], ReportError> => {
				if (now.revision.id !== revision.id) {
					return err({ kind: 'RevisionChangedWhileSaving', report: id });
				}
				return andThen(sectionsOf(q, revision.id), (sections) =>
					andThen(referencesOf(q, revision.id, diff), (references) =>
						andThen(stateOf(q, revision, diff), ({ state }) => {
							const totals = coverage(diff, state).sections;
							const next = applySectionChange(
								{ sections, references },
								{
									sections: requests,
									...(order === undefined ? {} : { order }),
									...(remove === undefined ? {} : { remove })
								},
								{ diff, unitsIn: (section) => totals.get(section)?.units ?? NO_UNITS, beside }
							);
							if (!next.ok) return err({ kind: 'SectionsRefused', problems: next.error });
							this.#sorting.replaceSections(q, revision.id, next.value.sections);
							replaceReferenceRows(q, revision.id, referenceRowsOf(next.value.references));
							touchReport(q, id, this.#clock.now());
							return ok(next.value.sections);
						})
					)
				);
			})
		);
	}

	/**
	 * The agent's `set_reading_order` (DESIGN 4.3.1): replaces one section's
	 * reading order on the current revision with these steps, each narrowed to
	 * the section's change units no earlier step took, all or nothing
	 * (`orderSection`); no steps go back to path order. Returns the section's
	 * steps. `seen` and `beside` as for `upsertSections`.
	 */
	async setReadingOrder(
		id: ReportId,
		seen: RevisionNumber,
		section: string,
		requests: readonly StepRequest[],
		beside: FilesBesideDiff = NO_FILES_BESIDE
	): Promise<Result<readonly ReadingStep[], ReportError>> {
		return this.#changeState(id, seen, (q, revision, diff, state, marks) =>
			andThen(sectionsOf(q, revision.id), (sections) => {
				const known = sections.find((s) => s.id === section);
				if (known === undefined) {
					return err({
						kind: 'ReadingOrderSectionUnknown',
						section,
						known: sections.map((s) => s.id)
					});
				}
				const steps = orderSection(diff, state, known.id, requests, beside);
				if (!steps.ok) return err({ kind: 'ReadingOrderRefused', problems: steps.error });
				return andThen(readingOrdersOf(q, revision.id, diff), (orders) => {
					const next = new Map(orders);
					if (steps.value.length === 0) next.delete(known.id);
					else next.set(known.id, steps.value);
					if (!sameOrders(orders, next)) {
						this.#sorting.replaceReadingSteps(q, revision.id, stepsToStore(next));
					}
					return ok({ result: steps.value, state, marks });
				});
			})
		);
	}

	/**
	 * The agent's `set_overview`: what the change does, in reading order, for
	 * the current revision, replacing the one it had. `seen` as for
	 * `upsertSections`.
	 */
	setOverview(
		id: ReportId,
		seen: RevisionNumber,
		markdown: AgentMarkdown
	): Result<AgentMarkdown, ReportError> {
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), ({ revision }): Result<AgentMarkdown, ReportError> => {
				storeOverview(q, revision.id, markdown);
				touchReport(q, id, this.#clock.now());
				this.#frameVersions.edited(revision.id);
				return ok(markdown);
			})
		);
	}

	/**
	 * The reviewer has read the agent's overview, or a section's summary with
	 * what to look for in it, in version `seen` (DESIGN 8.1): `writing` names
	 * the words their page showed. Those words are read in every version of the
	 * Delve that has them, and rewritten ones are unread again. Never the
	 * agent's to say. False, and nothing is read, when the version has other
	 * words there now, which they have not seen, or none. A summary read with
	 * what to look for is read alone too, so removing that leaves it read.
	 */
	markSummaryRead(
		id: ReportId,
		seen: RevisionNumber,
		place: SummaryPlace,
		writing: WritingToken
	): Result<boolean, ReportError> {
		return this.#db.write((q) =>
			andThen(asOf(q, id, seen), ({ revision }): Result<boolean, ReportError> => {
				const texts =
					place.kind === 'overview'
						? map(overviewOf(q, revision.id), (overview) =>
								overview === undefined ? [] : [overviewWriting(overview)]
							)
						: map(sectionsOf(q, revision.id), (sections) => {
								const section = sections.find((s) => s.id === place.section);
								return [
									sectionWriting(section?.summary, section?.lookFor),
									sectionWriting(section?.summary, undefined)
								].filter((text) => text !== undefined);
							});
				if (!texts.ok) return texts;
				const tokens = texts.value.map(writingToken);
				if (tokens[0] !== writing) return ok(false);
				for (const token of tokens) markSummaryRead(q, id, place, token);
				this.#frameVersions.edited(revision.id);
				return ok(true);
			})
		);
	}

	/**
	 * The agent's `add_notes` (DESIGN 5, 7.1): labelled notes on lines of the
	 * current revision, all or nothing, checked against its diff. A note the
	 * version holds already, in any state, is passed over, so a call sent again
	 * adds nothing and a note the reviewer dismissed is not brought back by
	 * sending it again. With `replace`, the agent's earlier notes on this
	 * version that the reviewer has not acted on are removed first, so sorting
	 * again does not pile up notes. At most `MAX_NOTES_PER_VERSION` may wait
	 * on a version; those the reviewer acted on do not count. `seen` and
	 * `beside` as for `upsertSections`.
	 */
	async addNotes(
		id: ReportId,
		seen: RevisionNumber,
		requests: readonly NoteRequest[],
		replace: boolean,
		beside: FilesBesideDiff = NO_FILES_BESIDE
	): Promise<Result<NotesAdded, ReportError>> {
		const found = this.#db.read((q) => currentAsSeen(q, id, seen));
		if (!found.ok) return found;
		const content = await this.#contentOf(found.value.report, found.value.revision);
		if (!content.ok) return content;
		const { diff, revision } = content.value;
		const resolved = resolveNoteRequests(diff, requests, beside);
		if (!resolved.ok) return err({ kind: 'NotesRefused', problems: resolved.error });
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now): Result<NotesAdded, ReportError> => {
				if (now.revision.id !== revision.id) {
					return err({ kind: 'RevisionChangedWhileSaving', report: id });
				}
				const removed = replace ? removeWaitingNotes(q, revision.id) : 0;
				return andThen(agentNotesOf(q, revision.id), (held): Result<NotesAdded, ReportError> => {
					const kept: AgentNote[] = [...held];
					const fresh = resolved.value.filter((note, at) => {
						const earlier = resolved.value.slice(0, at);
						return !kept.some((k) => sameNote(k, note)) && !earlier.some((e) => sameNote(e, note));
					});
					const total = held.length + fresh.length;
					// Only notes still waiting count: those acted on no longer ask for attention.
					const waiting = held.filter((n) => n.state === 'waiting').length + fresh.length;
					if (waiting > MAX_NOTES_PER_VERSION) {
						return err({
							kind: 'NotesRefused',
							problems: [{ kind: 'TooManyNotes', count: waiting }]
						});
					}
					const at = this.#clock.now();
					for (const note of fresh) insertAgentNote(q, revision.id, note, at);
					if (fresh.length > 0 || removed > 0) {
						touchReport(q, id, at);
						this.#frameVersions.edited(revision.id);
					}
					return ok({
						added: fresh.length,
						repeated: resolved.value.length - fresh.length,
						removed,
						total,
						actedOn: held.filter((n) => n.state !== 'waiting').length
					});
				});
			})
		);
	}

	/**
	 * The reviewer dismisses an agent note of the version they see, the
	 * current one, or brings it back (`waiting`). A note promoted already
	 * stays promoted: its comment is in the draft. Gives the version's notes.
	 */
	setNoteState(
		id: ReportId,
		seen: RevisionNumber,
		note: AgentNoteId,
		state: 'waiting' | 'dismissed'
	): Result<readonly AgentNote[], ReportError> {
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), ({ revision }) =>
				andThen(agentNoteOf(q, id, note), (found): Result<readonly AgentNote[], ReportError> => {
					if (found === undefined || found.version !== revision.number) {
						return err({ kind: 'NoteNotFound' });
					}
					if (found.state !== 'promoted' && found.state !== state) {
						setNoteState(q, note, state);
						touchReport(q, id, this.#clock.now());
						this.#frameVersions.edited(revision.id);
					}
					return agentNotesOf(q, revision.id);
				})
			)
		);
	}

	/** Brings back every dismissed note of the version the reviewer sees, the current one. */
	restoreNotes(id: ReportId, seen: RevisionNumber): Result<readonly AgentNote[], ReportError> {
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), ({ revision }) => {
				if (restoreDismissedNotes(q, revision.id) > 0) {
					touchReport(q, id, this.#clock.now());
					this.#frameVersions.edited(revision.id);
				}
				return agentNotesOf(q, revision.id);
			})
		);
	}

	/**
	 * Promotes an agent note into the draft (DESIGN 6.3): a comment of the
	 * reviewer's own on the note's lines, whose words quote the agent's and
	 * say where they came from, for the reviewer to edit. The note is then
	 * promoted and no longer drawn. One promoted already gives back nothing new.
	 */
	async promoteNote(
		id: ReportId,
		seen: RevisionNumber,
		note: AgentNoteId
	): Promise<Result<Promoted, ReportError>> {
		const found = this.#db.read((q) => currentAsSeen(q, id, seen));
		if (!found.ok) return found;
		const content = await this.#contentOf(found.value.report, found.value.revision);
		if (!content.ok) return content;
		const { diff, revision } = content.value;
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now) => {
				if (now.revision.id !== revision.id) {
					return err({ kind: 'RevisionChangedWhileSaving', report: id });
				}
				return andThen(agentNoteOf(q, id, note), (held): Result<Promoted, ReportError> => {
					if (held === undefined || held.version !== revision.number) {
						return err({ kind: 'NoteNotFound' });
					}
					const notes = (comment: DraftComment | undefined): Result<Promoted, ReportError> =>
						map(agentNotesOf(q, revision.id), (all) => ({ notes: all, comment }));
					if (held.state === 'promoted') return notes(undefined);
					// The comment's lines are those of its side's tree, as a comment written on them would be.
					const side = diff.byPath.get(held.anchor.path)?.file[held.anchor.side];
					if (side === undefined) return err({ kind: 'InvalidCommentRange' });
					const body = promotedNoteBody(held);
					if (!isThreadBody('comment', body)) return err({ kind: 'InvalidCommentBody' });
					const at = this.#clock.now();
					return andThen(
						insertDraftComment(
							q,
							revision.id,
							'comment',
							{ ...held.anchor, path: side.path },
							body,
							at
						),
						(comment) => {
							setNoteState(q, note, 'promoted');
							touchReport(q, id, at);
							this.#frameVersions.edited(revision.id);
							return notes(comment);
						}
					);
				});
			})
		);
	}

	// --- Requests to the agent (DESIGN 7.2) -----------------------------------

	/** Every request of a Delve to the agent, with their answers. */
	requests(id: ReportId): Result<readonly AgentRequest[], ReportError> {
		return this.#db.read((q) => andThen(current(q, id), () => agentRequestsOf(q, id)));
	}

	/**
	 * The reviewer asks the agent something about lines, a file or a section
	 * of the version they see, the current one, while the Delve is open. It
	 * waits for an agent's `wait_for_requests`, which is woken at once.
	 */
	async askAgent(
		id: ReportId,
		seen: RevisionNumber,
		about: RequestAbout,
		question: string
	): Promise<Result<AgentRequest, ReportError>> {
		if (!isQuestion(question)) return err({ kind: 'InvalidRequest', reason: 'question' });
		const found = this.#db.read((q) => currentAsSeen(q, id, seen));
		if (!found.ok) return found;
		const content = await this.#contentOf(found.value.report, found.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff, revision } = content.value;
		if (about.kind !== 'section') {
			const file = diff.byPath.get(about.path);
			if (file === undefined) return err({ kind: 'InvalidRequest', reason: 'anchor' });
			if (about.kind === 'lines') {
				const side = file.file[about.side];
				if (file.file.content.kind !== 'text' || side === undefined || about.last < about.first) {
					return err({ kind: 'InvalidRequest', reason: 'anchor' });
				}
				// Counted only as far as its last line, so a file of any size is cheap to check.
				const reach = await snapshotLinesReach(snapshot, about.side, side.path, about.last);
				if (!reach.ok) return reach;
				if (reach.value.lineCount !== undefined)
					return err({ kind: 'InvalidRequest', reason: 'anchor' });
			}
		}
		const asked = this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now): Result<AgentRequest, ReportError> => {
				if (now.revision.id !== revision.id) {
					return err({ kind: 'RevisionChangedWhileSaving', report: id });
				}
				return andThen(
					about.kind === 'section' ? sectionsOf(q, revision.id) : ok([]),
					(sections): Result<AgentRequest, ReportError> => {
						let anchor: RequestAnchor;
						if (about.kind === 'section') {
							const section = sections.find((s) => s.id === about.section);
							if (section === undefined) return err({ kind: 'InvalidRequest', reason: 'anchor' });
							anchor = { kind: 'section', section: section.id, title: section.title };
						} else {
							anchor = about;
						}
						const at = this.#clock.now();
						const saved = insertAgentRequest(q, revision.id, anchor, question, at);
						if (saved === undefined) return err({ kind: 'RequestNotFound' });
						touchReport(q, id, at);
						this.#frameVersions.edited(revision.id);
						return andThen(agentRequestOf(q, saved), (held) =>
							held === undefined ? err({ kind: 'RequestNotFound' }) : ok(held.request)
						);
					}
				);
			})
		);
		if (asked.ok) this.#wake(id);
		return asked;
	}

	/** The reviewer cancels a request no agent has answered, from a page of the current version. */
	cancelRequest(
		id: ReportId,
		seen: RevisionNumber,
		request: AgentRequestId
	): Result<AgentRequest, ReportError> {
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), ({ revision }) =>
				andThen(agentRequestOf(q, request), (held): Result<AgentRequest, ReportError> => {
					if (held === undefined || held.report !== id) return err({ kind: 'RequestNotFound' });
					if (!isOpenRequest(held.request.status)) return ok(held.request);
					setRequestStatus(q, request, 'cancelled');
					touchReport(q, id, this.#clock.now());
					this.#frameVersions.edited(revision.id);
					return ok({ ...held.request, status: 'cancelled' });
				})
			)
		);
	}

	/**
	 * Promotes an answered request about lines into the draft (DESIGN 6.3): a
	 * comment of the reviewer's own on its lines, in the version it was asked
	 * on, that quotes the question and the agent's answers and says whose they
	 * are. One promoted already gives back nothing new.
	 */
	async promoteRequest(
		id: ReportId,
		seen: RevisionNumber,
		request: AgentRequestId
	): Promise<Result<DraftComment | undefined, ReportError>> {
		const found = this.#db.read((q) =>
			andThen(currentAsSeen(q, id, seen), (now) =>
				andThen(agentRequestOf(q, request), (held): Result<PromoteFrom, ReportError> => {
					if (held === undefined || held.report !== id) return err({ kind: 'RequestNotFound' });
					return map(asOf(q, id, held.request.version), (asked) => ({
						report: now.report,
						revision: asked.revision,
						request: held.request
					}));
				})
			)
		);
		if (!found.ok) return found;
		const { request: held } = found.value;
		if (held.promoted) return ok(undefined);
		if (held.anchor.kind !== 'lines') {
			return err({ kind: 'RequestNotPromotable', reason: 'not-on-lines' });
		}
		if (held.answers.length === 0)
			return err({ kind: 'RequestNotPromotable', reason: 'unanswered' });
		const content = await this.#contentOf(found.value.report, found.value.revision);
		if (!content.ok) return content;
		const { diff, revision } = content.value;
		const anchor = held.anchor;
		const side = diff.byPath.get(anchor.path)?.file[anchor.side];
		if (side === undefined) return err({ kind: 'InvalidCommentRange' });
		const body = promotedRequestBody(held, MAX_COMMENT_LENGTH);
		if (!isThreadBody('comment', body)) return err({ kind: 'InvalidCommentBody' });
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now) =>
				andThen(
					agentRequestOf(q, request),
					(again): Result<DraftComment | undefined, ReportError> => {
						if (again === undefined) return err({ kind: 'RequestNotFound' });
						if (again.request.promoted) return ok(undefined);
						const at = this.#clock.now();
						const lines = {
							path: side.path,
							side: anchor.side,
							first: anchor.first,
							last: anchor.last
						};
						return andThen(
							insertDraftComment(q, revision.id, 'comment', lines, body, at),
							(comment) => {
								setRequestPromoted(q, request);
								touchReport(q, id, at);
								this.#frameVersions.edited(now.revision.id);
								return ok(comment);
							}
						);
					}
				)
			)
		);
	}

	/** The Delve a request belongs to, for `answer_request`, which names only the request. */
	requestOwner(
		request: AgentRequestId
	): Result<{ readonly report: ReportId; readonly version: RevisionNumber }, ReportError> {
		return this.#db.read((q) =>
			andThen(agentRequestOf(q, request), (held) =>
				held === undefined
					? err({ kind: 'RequestNotFound' })
					: ok({ report: held.report, version: held.request.version })
			)
		);
	}

	/**
	 * The agent's `answer_request` (DESIGN 7.1): its words, and the code it
	 * pointed at as read from the snapshot of `revision`, the version it read.
	 * An answer the same as the request's last is passed over, so a call sent
	 * again adds nothing.
	 */
	answerRequest(
		request: AgentRequestId,
		revision: RevisionId,
		body: AgentMarkdown,
		excerpts: readonly RequestExcerpt[]
	): Result<Answered, ReportError> {
		if (body.trim() === '' || body.length > MAX_REPLY_LENGTH) {
			return err({
				kind: 'AnswerRefused',
				problems: [
					`"body" must be a few sentences of Markdown, at most ${String(MAX_REPLY_LENGTH)} characters.`
				]
			});
		}
		return this.#db.write((q) =>
			andThen(agentRequestOf(q, request), (held): Result<Answered, ReportError> => {
				if (held === undefined) return err({ kind: 'RequestNotFound' });
				const { request: asked, report } = held;
				if (asked.status === 'cancelled') return err({ kind: 'RequestCancelled' });
				const last = asked.answers.at(-1);
				if (last !== undefined && last.body === body && sameExcerpts(last.excerpts, excerpts)) {
					return ok({ stored: false, answers: asked.answers.length });
				}
				if (asked.answers.length >= MAX_ANSWERS) {
					return err({
						kind: 'AnswerRefused',
						problems: [
							`Request ${String(request)} has ${String(MAX_ANSWERS)} answers already, the most it takes. Call wait_for_requests for the next request.`
						]
					});
				}
				return andThen(current(q, report), (now) => {
					const at = this.#clock.now();
					insertRequestAnswer(q, request, revision, body, excerpts, at);
					touchReport(q, report, at);
					this.#frameVersions.edited(now.revision.id);
					return ok({ stored: true, answers: asked.answers.length + 1 });
				});
			})
		);
	}

	/**
	 * The agent's `wait_for_requests` (DESIGN 7.1): hands over the requests
	 * waiting, marked delivered, as soon as there are any, or waits up to
	 * `timeout` milliseconds for one, looking now and then for an update, a
	 * finished review or the Delve closed, which it says too. While it waits,
	 * and for a while after, the Delve's page says an agent is connected.
	 *
	 * It is tied to the call that asked: once `signal` aborts, as when the
	 * agent's request is gone, nothing more is marked delivered, and it ends.
	 * Closing the service ends every wait without touching the database.
	 */
	async waitForRequests(
		id: ReportId,
		timeout: number,
		signal?: AbortSignal
	): Promise<Result<Waited, ReportError>> {
		const nothing: Waited = {
			report: id,
			requests: [],
			more: 0,
			unanswered: [],
			moreUnanswered: 0,
			stopped: true,
			updated: undefined,
			finished: undefined,
			closed: false
		};
		const gone = (): boolean => this.#closing || signal?.aborted === true;
		if (gone()) return ok(nothing);
		this.#listening.began(id);
		const started = performance.now();
		try {
			for (;;) {
				if (gone()) return ok(nothing);
				const taken = this.#takeRequests(id);
				if (!taken.ok) return taken;
				const found = taken.value;
				const anything =
					found.requests.length > 0 ||
					found.updated !== undefined ||
					found.finished !== undefined ||
					found.closed;
				const left = timeout - (performance.now() - started);
				if (anything || left <= 0) return taken;
				await this.#nextWake(id, Math.min(left, WAIT_CHECK_EVERY_MS), signal);
			}
		} finally {
			this.#listening.ended(id);
		}
	}

	/** Waits until a request is asked of `id`, `ms` pass, `signal` aborts or the service closes. */
	#nextWake(id: ReportId, ms: number, signal: AbortSignal | undefined): Promise<void> {
		return new Promise((resolve) => {
			const waiters = this.#waiters.get(id) ?? new Set<() => void>();
			this.#waiters.set(id, waiters);
			const done = (): void => {
				clearTimeout(timer);
				signal?.removeEventListener('abort', done);
				waiters.delete(done);
				if (waiters.size === 0) this.#waiters.delete(id);
				resolve();
			};
			const timer = setTimeout(done, ms);
			// A wait never keeps the process alive.
			timer.unref();
			signal?.addEventListener('abort', done, { once: true });
			waiters.add(done);
		});
	}

	#wake(id: ReportId): void {
		for (const wake of [...(this.#waiters.get(id) ?? [])]) wake();
	}

	/**
	 * One look for a wait: the requests waiting, handed over, the ones handed
	 * over earlier and not answered, and what happened since the last look.
	 */
	#takeRequests(id: ReportId): Result<Waited, ReportError> {
		return this.#db.write((q) =>
			andThen(current(q, id), ({ report, revision }) =>
				andThen(latestReviewNumber(q, id), (review) =>
					andThen(openAgentRequestsOf(q, id), (open): Result<Waited, ReportError> => {
						const waiting = open.filter((r) => r.status === 'waiting');
						const delivered = open.filter((r) => r.status === 'delivered');
						const handed = waiting.slice(0, MAX_REQUESTS_PER_WAIT);
						for (const request of handed) setRequestStatus(q, request.id, 'delivered');
						if (handed.length > 0) this.#frameVersions.edited(revision.id);
						const seen = this.#waitSeen.get(id);
						this.#waitSeen.delete(id);
						this.#waitSeen.set(id, { version: revision.number, review });
						for (const oldest of this.#waitSeen.keys()) {
							if (this.#waitSeen.size <= WAIT_SEEN_KEPT) break;
							this.#waitSeen.delete(oldest);
						}
						return ok({
							report: id,
							requests: handed.map((r) => ({ ...r, status: 'delivered' as const })),
							more: waiting.length - handed.length,
							unanswered: delivered.slice(0, MAX_REQUESTS_PER_WAIT),
							moreUnanswered: Math.max(0, delivered.length - MAX_REQUESTS_PER_WAIT),
							stopped: false,
							updated:
								seen !== undefined && seen.version !== revision.number
									? revision.number
									: undefined,
							finished:
								seen !== undefined && review !== undefined && review !== seen.review
									? review
									: undefined,
							closed: report.state.kind !== 'open'
						});
					})
				)
			)
		);
	}

	/**
	 * The agent's `assign` (DESIGN 7.1) on the current revision: applies the
	 * items with core's rules, stores the result in one transaction, and returns
	 * core's outcome. Sections must exist (`upsertSections`) before lines go in them.
	 * `seen` is the version the caller worked on (see `markReviewed`), and
	 * `beside` as for `upsertSections`.
	 */
	async assign(
		id: ReportId,
		seen: RevisionNumber,
		requests: readonly AssignRequest[],
		beside: FilesBesideDiff = NO_FILES_BESIDE
	): Promise<Result<AssignOutcome, ReportError>> {
		return this.#changeState(id, seen, (q, revision, diff, state, marks) =>
			andThen(sectionsOf(q, revision.id), (sections) => {
				const outcome = assign(diff, state, requests, {
					knownSections: new Set(sections.map((s) => s.id)),
					beside
				});
				const changed = changedAssignmentPaths(diff, state, outcome.state);
				this.#sorting.replaceAssignmentRows(
					q,
					revision.id,
					changed,
					assignmentRowsOf(diff, outcome.state, changed)
				);
				// Lines that left a section leave its steps too, so the steps stay as the version reads them.
				return andThen(readingOrdersOf(q, revision.id, diff), (orders) => {
					const kept = effectiveOrders(diff, outcome.state, orders);
					if (!sameOrders(orders, kept)) {
						this.#sorting.replaceReadingSteps(q, revision.id, stepsToStore(kept));
					}
					return ok({ result: outcome, state: outcome.state, marks });
				});
			})
		);
	}

	/**
	 * Marks a slice, a file or a group of the current revision as reviewed, or
	 * not (DESIGN 5), in one transaction. Groups and slices are those of `view`.
	 * `seen` is the version the reviewer was looking at: when the diff has been
	 * updated since, nothing is marked and the answer is `VersionOutOfDate`, so a
	 * tick sent from a page showing version 1 never marks version 2's new lines.
	 * A version newer than any the diff has is refused as `VersionNotFound`.
	 */
	async markReviewed(
		id: ReportId,
		seen: RevisionNumber,
		target: ReviewTarget,
		reviewed: boolean,
		view: ViewKind = 'sections',
		sorting?: string,
		/** Only these of the target's units: the changes since a review (`sinceView`). */
		within?: UnitSet
	): Promise<Result<MarkOutcome, ReportError>> {
		return this.#changeStateThen(
			id,
			seen,
			(q, revision, diff, state, marks) => {
				// BEGIN IMMEDIATE protects this comparison and the mark from other
				// writers. File ticks always cover the whole file at this revision.
				const stamp = this.#sortingOf(revision.id, writesElsewhere(q));
				if (target.kind !== 'file' && sorting !== stamp) {
					return err({ kind: 'SortingChanged' });
				}
				// Trimmed as read, so no write that skipped the trim can make two steps share a unit.
				const orders = readingOrdersOf(q, revision.id, diff);
				if (!orders.ok) return orders;
				const readingOrders = effectiveOrders(diff, state, orders.value);
				const steps = new StepLookup(readingOrders);
				const marking = markReviewed(diff, state, marks, target, reviewed, view, steps, within);
				return andThen(marking, (marked) =>
					andThen(sectionsOf(q, revision.id), (sections) => {
						replaceReviewedRows(
							q,
							revision.id,
							marked.files,
							reviewedRowsOf(marked.marks, marked.files)
						);
						// A change the last update unmarked and the reviewer has marked again is
						// theirs now: unticking it later is not the update's doing, so the page no
						// longer says it was.
						if (reviewed) {
							const unmarked = forgetMarkedAgain(q, revision.id, diff, marked.marks, marked.files);
							if (!unmarked.ok) return unmarked;
						}
						return ok({
							result: {
								reviewed: marked.marks,
								progress: reviewProgress(
									diff,
									state,
									marked.marks,
									view,
									sections.map((s) => s.id)
								),
								units: marked.units,
								files: marked.files,
								diff,
								state,
								sections,
								readingOrders,
								sorting: stamp
							},
							state,
							marks: marked.marks
						});
					})
				);
			},
			(q, now, done): Result<MarkOutcome, ReportError> =>
				andThen(newUnitRowsFor(q, now.revision.id), (freshRows) =>
					andThen(unmarkedUnitRowsFor(q, now.revision.id), (unmarkedRows) =>
						andThen(unitSetFromRows(done.diff, freshRows, 'new changes'), (fresh) =>
							andThen(unitSetFromRows(done.diff, unmarkedRows, 'unmarked changes'), (unmarked) =>
								ok({
									reviewed: done.reviewed,
									progress: done.progress,
									units: done.units,
									files: done.files,
									report: {
										summary: summaryOf(now.report, now.revision),
										sorting: done.sorting,
										diff: done.diff,
										sections: done.sections,
										readingOrders: done.readingOrders,
										state: done.state,
										reviewed: done.reviewed,
										fresh,
										unmarked
									}
								})
							)
						)
					)
				)
		);
	}

	/**
	 * What one part shows when it is open: `group`'s part of the file at `path`
	 * in `view`, of the revision numbered `version`, with its hunks, the
	 * unchanged lines between them to open, and for a binary file its sizes.
	 * Reads only that file's rows, so opening a part of a large diff costs about
	 * what opening one of a small diff does. A file the version does not have is
	 * `FileNotInDiff`; a group it has no part in, `PartNotFound`.
	 */
	async readPart(
		id: ReportId,
		version: RevisionNumber,
		view: ViewKind,
		group: GroupKey,
		path: RepoPath,
		assignments?: string,
		step?: OrderStep
	): Promise<Result<PartContent, ReportError>> {
		const context = await this.#partContext(id, version, view, group, path, assignments, step);
		if (!context.ok) return context;
		const { snapshot, diffFile: file, state, fresh, steps } = context.value;
		const place = { group, step };
		let headLines: LineCount | undefined;
		let tooLarge: PartContent['tooLarge'];
		let sizes: PartContent['sizes'];
		const { old, new: now, content: kind } = file.file;
		switch (kind.kind) {
			case 'text':
				// The lines after the last hunk are offered only in a file whose lines can be read.
				if (old !== undefined && now !== undefined) {
					const read = await snapshotLineCountWithin(snapshot, 'new', path, MOST_FILE_BYTES);
					if (read.ok) headLines = read.value;
					else if (read.error.kind === 'FileTooLarge')
						tooLarge = { size: read.error.size, limit: read.error.limit };
					else if (read.error.kind !== 'FileIsBinary') return read;
				}
				break;
			case 'binary': {
				// Each side by its own path, which a rename changes.
				const size = async (side: Side, there: FileVersion | undefined) => {
					if (there === undefined) return ok(undefined);
					const found = await snapshotEntry(snapshot, side, there.path);
					if (!found.ok) return found;
					return found.value.kind === 'file'
						? ok(found.value.size)
						: err({ kind: 'PathNotFound' as const, side, path: there.path });
				};
				const before = await size('old', old);
				if (!before.ok) return before;
				const after = await size('new', now);
				if (!after.ok) return after;
				sizes = { old: before.value, new: after.value };
				break;
			}
			case 'submodule':
				break;
		}
		let image: PartImage | undefined;
		const mayBeImage = (version: FileVersion | undefined): boolean =>
			version !== undefined && namedAsImage(version.path) && isPlainFile(version);
		if (kind.kind !== 'submodule' && (mayBeImage(old) || mayBeImage(now))) {
			const before = await imageSideOf(snapshot, 'old', old);
			if (!before.ok) return before;
			const after = await imageSideOf(snapshot, 'new', now);
			if (!after.ok) return after;
			const shown = (side: ImageSide | undefined): boolean =>
				side !== undefined && side.kind !== 'other';
			if (shown(before.value) || shown(after.value)) {
				// Every side the file has is an image: a binary file's header calls it one.
				const allImages = [before.value, after.value].every(
					(side) => side === undefined || side.kind !== 'other'
				);
				image = {
					old: before.value,
					new: after.value,
					sameBytes: old !== undefined && now !== undefined && old.blob === now.blob,
					change:
						kind.kind === 'binary' && allImages
							? describeFileChange(file.file, { withMode: false, image: true })
							: undefined
				};
			}
		}
		const language = kind.kind === 'text' ? await this.#languageOfText(snapshot, file) : undefined;
		return ok({
			file,
			blocks: partBlocks(file, place, state, view, fresh, headLines, steps),
			sizes,
			image,
			tooLarge,
			language
		});
	}

	/**
	 * The language a text file of the diff is in, by the name it has now, or
	 * had when it was deleted, or, for a name with no extension, by its first
	 * line there as well; a first line that cannot be read says nothing.
	 */
	async #languageOfText(snapshot: Snapshot, file: DiffFile): Promise<Language | undefined> {
		const side: Side = file.file.new === undefined ? 'old' : 'new';
		const path = file.file[side]?.path ?? file.file.path;
		if (!knownByFirstLine(path)) return languageOf(path);
		// Only its start: a first line longer than that names no language.
		const read = await readSnapshotFileStart(snapshot, side, path, FIRST_LINE_BYTES);
		if (!read.ok) return languageOf(path);
		const { start, size } = read.value;
		const whole = start.length >= size || start.includes(NEWLINE);
		return languageOf(path, whole ? linesOf(start)[0] : undefined);
	}

	/**
	 * What reading one part needs: its version's snapshot, its file, and that
	 * file's sorting, new changes and reading orders, read with only its rows;
	 * `PartNotFound` when the file has no part in that place.
	 */
	async #partContext(
		id: ReportId,
		version: RevisionNumber,
		view: ViewKind,
		group: GroupKey,
		path: RepoPath,
		assignments: string | undefined,
		step: OrderStep | undefined
	): Promise<
		Result<
			{
				readonly snapshot: Snapshot;
				readonly diffFile: DiffFile;
				readonly state: AssignmentState;
				readonly fresh: UnitSet;
				readonly steps: StepLookup;
				/** The sections in reading order. */
				readonly sections: readonly SectionId[];
			},
			ReportError
		>
	> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff, revision } = content.value;
		const file = diff.byPath.get(path);
		if (file === undefined) return err({ kind: 'FileNotInDiff', path });
		const one: Diff = { files: [file], byPath: new Map([[path, file]]), unitCount: file.unitCount };
		const rows = this.#db.read(
			(
				q
			): Result<
				{
					assigned: readonly AssignmentRow[];
					fresh: readonly UnitRow[];
					steps: ReadonlyMap<SectionId, readonly StoredStep[]>;
					sections: readonly SectionId[];
				},
				ReportError
			> => {
				// Reading data_version pins the same SQLite snapshot as these rows.
				if (
					assignments !== undefined &&
					assignments !== this.#assignmentsOf(revision.id, writesElsewhere(q))
				) {
					return err({ kind: 'AssignmentsChanged' });
				}
				return andThen(assignmentRowsFor(q, revision.id, path), (assigned) =>
					andThen(newUnitRowsFor(q, revision.id, path), (fresh) =>
						andThen(readingStepsFor(q, revision.id), (steps) =>
							andThen(sectionsOf(q, revision.id), (sections) =>
								ok({ assigned, fresh, steps, sections: sections.map((s) => s.id) })
							)
						)
					)
				);
			}
		);
		if (!rows.ok) return rows;
		const state = assignmentStateFromRows(one, rows.value.assigned);
		if (!state.ok) return state;
		const fresh = unitSetFromRows(one, rows.value.fresh, 'new changes');
		if (!fresh.ok) return fresh;
		const orders = ordersForFile(one, path, rows.value.steps);
		if (!orders.ok) return orders;
		const steps = new StepLookup(effectiveOrders(one, state.value, orders.value, true));
		const place = { group, step };
		const wanted = placeId(place);
		if (
			!fileSlices(file, state.value, view, steps).some(
				(s) => placeId({ group: s.group, step: s.step }) === wanted
			)
		) {
			return err({ kind: 'PartNotFound', path });
		}
		return ok({
			snapshot,
			diffFile: file,
			state: state.value,
			fresh: fresh.value,
			steps,
			sections: rows.value.sections
		});
	}

	/**
	 * The changes since an earlier version of the Delve (DESIGN 6.5): the files
	 * the author changed between that version and the current one, which must be
	 * `version`, the one the page shows, and how the source moved. `start` names
	 * the earlier version, or a finished review whose version it is. Reads the
	 * store, and, only to tell new commits from a rebase, the repository's
	 * commits without writing to it; writes nothing but the merged tree's
	 * objects into the store (`compareVersions`).
	 */
	async changesSince(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart
	): Promise<Result<ChangesSince, ReportError>> {
		const compared = await this.#compare(id, version, start);
		if (!compared.ok) return compared;
		return ok({ ...compared.value.since, files: compared.value.files });
	}

	/**
	 * One file of the changes since an earlier version, by its path in the
	 * comparison, as it draws: its hunks with each changed line's change of the
	 * current version, if any (`sinceBlocks`), and, as a part's, a binary file's
	 * sizes and an image's sides, each read by its blob in the comparison
	 * (`#sinceSides`).
	 */
	async readSinceFile(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		path: RepoPath
	): Promise<Result<SinceFileContent, ReportError>> {
		const compared = await this.#compare(id, version, start);
		if (!compared.ok) return compared;
		const file = compared.value.files.find((f) => f.change.path === path);
		if (file === undefined) {
			return err({ kind: 'FileNotChangedSince', path, from: compared.value.since.from });
		}
		const lines = await this.#sinceLines(compared.value, file);
		if (!lines.ok) return lines;
		const sides = await this.#sinceSides(id, version, start, compared.value, file);
		if (!sides.ok) return sides;
		return ok({ since: compared.value.since, file, ...lines.value, ...sides.value });
	}

	/** A file's blocks, with the unchanged lines below its last hunk, read from the current head. */
	async #sinceLines(
		compared: Comparison,
		file: SinceFile
	): Promise<
		Result<
			{ readonly blocks: readonly SinceBlock[]; readonly tooLarge: SinceFileContent['tooLarge'] },
			ReportError
		>
	> {
		const { current, currentDiff } = compared;
		const { change } = file;
		let headLines: LineCount | undefined;
		let tooLarge: SinceFileContent['tooLarge'];
		if (change.content.kind === 'text' && change.old !== undefined && change.new !== undefined) {
			const read = await readSnapshotLinesWithin(
				current,
				'new',
				change.new.path,
				FIRST_LINE,
				FIRST_LINE,
				MOST_FILE_BYTES
			);
			if (read.ok) headLines = read.value.lineCount;
			else if (read.error.kind === 'FileTooLarge')
				tooLarge = { size: read.error.size, limit: read.error.limit };
			else if (read.error.kind !== 'FileIsBinary') return read;
		}
		const inDiff = file.inDiff === undefined ? undefined : currentDiff.byPath.get(file.inDiff);
		return ok({
			blocks:
				headLines === undefined
					? (compared.blocks.get(change.path) ?? [])
					: sinceBlocks(change, inDiff, compared.oldToBase(file), headLines),
			tooLarge
		});
	}

	/**
	 * The changes since as a view of the Delve (DESIGN 6.5): the current
	 * version's changes the comparison shows, which the view's frame counts and
	 * its ticks mark, and the files it shows apart, those the author put back
	 * as they were on the main branch and those the base alone changed.
	 */
	async sinceView(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart
	): Promise<Result<SinceViewContent, ReportError>> {
		const compared = await this.#compare(id, version, start);
		if (!compared.ok) return compared;
		return ok({
			since: compared.value.since,
			files: compared.value.files,
			units: compared.value.units
		});
	}

	/**
	 * One part's lines in the changes since (DESIGN 6.5): the comparison's lines
	 * of the part's file, each change at home where the current version reads
	 * it, as `readPart` gives a part's. Its unchanged lines are opened from the
	 * current version, as a part's are. A binary file gives its sizes and an
	 * image its sides, as a part's do, its earlier side as it was then
	 * (`#sinceSides`).
	 */
	async readSincePart(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		view: ViewKind,
		group: GroupKey,
		path: RepoPath,
		assignments?: string,
		step?: OrderStep
	): Promise<Result<SincePartContent, ReportError>> {
		const compared = await this.#compare(id, version, start);
		if (!compared.ok) return compared;
		const file = compared.value.files.find((f) => f.inDiff === path && f.kind !== 'base-only');
		if (file === undefined) {
			return err({ kind: 'FileNotChangedSince', path, from: compared.value.since.from });
		}
		const lines = await this.#sinceLines(compared.value, file);
		if (!lines.ok) return lines;
		const sides = await this.#sinceSides(id, version, start, compared.value, file);
		if (!sides.ok) return sides;
		const part = await this.#partContext(id, version, view, group, path, assignments, step);
		if (!part.ok) return part;
		const { snapshot, diffFile, state, fresh, steps, sections } = part.value;
		const drawn = sincePartBlocks(
			{ file, blocks: lines.value.blocks },
			diffFile,
			{ group, step },
			state,
			view,
			fresh,
			compared.value.units,
			sections,
			steps
		);
		return ok({
			file,
			blocks: drawn.blocks,
			tooLarge: lines.value.tooLarge,
			nothingToTick: drawn.nothingToTick,
			sizes: sides.value.sizes,
			image: sides.value.image,
			language:
				diffFile.file.content.kind === 'text'
					? await this.#languageOfText(snapshot, diffFile)
					: undefined
		});
	}

	/**
	 * A binary file's sizes and an image's sides in the changes since, as
	 * `readPart` gives them, each side read by its blob in the comparison: the
	 * earlier side is the file's old tree's, the earlier head's or, after a
	 * rebase, the merged tree's (`#earlierBlob`).
	 */
	async #sinceSides(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		compared: Comparison,
		file: SinceFile
	): Promise<
		Result<
			{ readonly sizes: PartContent['sizes']; readonly image: PartContent['image'] },
			ReportError
		>
	> {
		const { change } = file;
		const { old, new: now, content: kind } = change;
		if (kind.kind === 'submodule') return ok({ sizes: undefined, image: undefined });
		const mayBeImage = (there: FileVersion | undefined): boolean =>
			there !== undefined && namedAsImage(there.path) && isPlainFile(there);
		const images = mayBeImage(old) || mayBeImage(now);
		if (kind.kind !== 'binary' && !images) return ok({ sizes: undefined, image: undefined });
		const read = async (
			side: Side,
			there: FileVersion | undefined
		): Promise<
			Result<{ readonly size: ByteSize; readonly start: Uint8Array } | undefined, ReportError>
		> => {
			if (there === undefined) return ok(undefined);
			const length = bytesToKnowDimensions(there.path);
			if (side === 'old') {
				return this.#earlierBlob(id, version, start, compared, file, async (snapshot, blob) => {
					const found = await readBlobStart(snapshot, blob, length);
					if (!found.ok) return found;
					return ok(found.value.kind === 'missing' ? undefined : found.value);
				});
			}
			return this.#nowBlob(compared, there.blob, async (snapshot, blob) => {
				const found = await readBlobStart(snapshot, blob, length);
				if (!found.ok) return found;
				return ok(found.value.kind === 'missing' ? undefined : found.value);
			});
		};
		const before = await read('old', old);
		if (!before.ok) return before;
		const after = await read('new', now);
		if (!after.ok) return after;
		const sizes: PartContent['sizes'] =
			kind.kind === 'binary' ? { old: before.value?.size, new: after.value?.size } : undefined;
		if (!images) return ok({ sizes, image: undefined });
		const side = (
			there: FileVersion | undefined,
			bytes: { readonly size: ByteSize; readonly start: Uint8Array } | undefined
		): ImageSide | undefined =>
			there === undefined || bytes === undefined
				? undefined
				: imageSideFrom(there, bytes.size, bytes.start);
		const oldSide = side(old, before.value);
		const newSide = side(now, after.value);
		const shown = (s: ImageSide | undefined): boolean => s !== undefined && s.kind !== 'other';
		if (!shown(oldSide) && !shown(newSide)) return ok({ sizes, image: undefined });
		const allImages = [oldSide, newSide].every((s) => s === undefined || s.kind !== 'other');
		return ok({
			sizes,
			image: {
				old: oldSide,
				new: newSide,
				sameBytes: old !== undefined && now !== undefined && old.blob === now.blob,
				change:
					kind.kind === 'binary' && allImages
						? describeFileChange(change, { withMode: false, image: true })
						: undefined
			}
		});
	}

	/**
	 * Reads the side of a file of the changes since that is now by its blob: the
	 * current head's, which its snapshot pins, so a blob gone is a damaged store.
	 */
	async #nowBlob<T>(
		compared: Comparison,
		blob: BlobId,
		read: (snapshot: Snapshot, blob: BlobId) => Promise<Result<T | undefined, StoreError>>
	): Promise<Result<T, ReportError>> {
		const found = await read(compared.current, blob);
		if (!found.ok) return found;
		if (found.value !== undefined) return ok(found.value);
		return err({
			kind: 'StoreDamaged',
			store: compared.current.store.id,
			detail: `the store has no blob ${blob}`
		});
	}

	/**
	 * Reads the earlier side of a file of the changes since by its blob. After
	 * a rebase that blob is the merged tree's, which no ref pins: a binary file
	 * the base did not change keeps the earlier head's blob there, and one only
	 * the base changed the current base's, both pinned by their snapshots, but
	 * an SVG both changed is merged into a blob of its own, which collection
	 * may take once `GRACE_PERIOD` has passed, while the comparison is kept
	 * longer. When the store no longer has it, the comparison is made again,
	 * which writes the merged tree's objects again, and the blob read once
	 * more; `EarlierFileGone` only when even that cannot have it.
	 */
	async #earlierBlob<T>(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		compared: Comparison,
		file: SinceFile,
		read: (snapshot: Snapshot, blob: BlobId) => Promise<Result<T | undefined, StoreError>>
	): Promise<Result<T, ReportError>> {
		const before = file.change.old;
		const path = file.inDiff ?? file.change.path;
		if (before === undefined) return err({ kind: 'PathNotFound', side: 'old', path });
		const first = await read(compared.current, before.blob);
		if (!first.ok) return first;
		if (first.value !== undefined) return ok(first.value);
		// Only the merged tree's blobs are no snapshot's; any other gone is a damaged store.
		if (file.oldTree !== 'merged') {
			return err({
				kind: 'StoreDamaged',
				store: compared.current.store.id,
				detail: `the store has no blob ${before.blob}`
			});
		}
		const again = await this.#compare(id, version, start, compared);
		if (!again.ok) return again;
		const second = await read(again.value.current, before.blob);
		if (!second.ok) return second;
		if (second.value !== undefined) return ok(second.value);
		return err({ kind: 'EarlierFileGone', path, from: again.value.since.from });
	}

	async #compare(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		stale?: Comparison
	): Promise<Result<Comparison, ReportError>> {
		const found = this.#db.read((q) =>
			andThen(
				current(q, id),
				(
					now
				): Result<
					{ now: Current; earlier: Revision; review: ReviewNumber | undefined },
					ReportError
				> => {
					const latest = now.revision.number;
					if (version !== latest) {
						return err({
							kind: version > latest ? 'VersionNotFound' : 'VersionOutOfDate',
							report: id,
							seen: version,
							current: latest
						});
					}
					const from = (
						number: RevisionNumber,
						review: ReviewNumber | undefined
					): Result<
						{ now: Current; earlier: Revision; review: ReviewNumber | undefined },
						ReportError
					> => {
						if (number === latest)
							return err({ kind: 'NothingSince', report: id, from: number, review });
						return andThen(revisionAt(q, id, number), (earlier) =>
							earlier === undefined
								? err({ kind: 'VersionNotFound', report: id, seen: number, current: latest })
								: ok({ now, earlier, review })
						);
					};
					switch (start.kind) {
						case 'version':
							return from(start.version, undefined);
						case 'review':
							return andThen(reviewOf(q, id, start.review), (review) =>
								review === undefined
									? err({ kind: 'ReviewNotFound', number: start.review })
									: from(review.version, review.number)
							);
					}
				}
			)
		);
		if (!found.ok) return found;
		const { now, earlier, review } = found.value;
		if (earlier.store !== now.revision.store) {
			return err({
				kind: 'VersionsApart',
				report: id,
				from: earlier.number,
				current: now.revision.number
			});
		}
		const key = `${now.revision.id}\u0000${earlier.id}`;
		// Made again when what it wrote into the store may have been collected
		// (`#earlierBlob`), unless another caller has already put a new one in its place.
		if (stale !== undefined) {
			const kept = this.#comparisons.get(key);
			if (kept !== undefined) {
				const settled = await kept;
				if (
					settled.ok &&
					settled.value.files === stale.files &&
					this.#comparisons.get(key) === kept
				) {
					this.#comparisons.delete(key);
				}
			}
		}
		let comparing = this.#comparisons.get(key);
		if (comparing === undefined) {
			const made = this.#compareRevisions(now.report, earlier, now.revision);
			comparing = made;
			// A comparison that failed, or threw, is made again next time; the caller sees a throw.
			const forget = (): void => {
				if (this.#comparisons.get(key) === made) this.#comparisons.delete(key);
			};
			void made.then((result) => {
				if (!result.ok) forget();
			}, forget);
		}
		this.#comparisons.delete(key);
		this.#comparisons.set(key, comparing);
		while (this.#comparisons.size > KEPT_COMPARISONS) {
			const oldest = this.#comparisons.keys().next();
			if (oldest.done === true) break;
			this.#comparisons.delete(oldest.value);
		}
		const compared = await comparing;
		if (!compared.ok) return compared;
		return ok({ ...compared.value, since: { ...compared.value.since, review } });
	}

	/** The comparison between an earlier revision and the current one, made once for each pair. */
	async #compareRevisions(
		report: Report,
		earlier: Revision,
		now: Revision
	): Promise<Result<Comparison, ReportError>> {
		const content = await this.#contentOf(report, now);
		if (!content.ok) return content;
		const earlierSnapshot = await this.#snapshotOf(report, earlier);
		if (!earlierSnapshot.ok) return earlierSnapshot;
		const earlierDiff = await this.#diffOf(earlierSnapshot.value);
		if (!earlierDiff.ok) return earlierDiff;
		const compared = await compareVersions(
			{
				earlier: earlierSnapshot.value,
				earlierDiff: earlierDiff.value,
				current: content.value.snapshot,
				currentDiff: content.value.diff
			},
			this.#mostDiffBytes
		);
		if (!compared.ok) return asComparison(compared, 'since');
		const ancestry = await this.#ancestry(report, earlier, now, content.value.snapshot.store);
		const movement = movementOf(compared.value.sameBase, ancestry, isUncommitted(report.source));
		const base = baseNameOf(report.source, now.baseRef);
		const currentDiff = content.value.diff;
		const blocks = new Map<RepoPath, readonly SinceBlock[]>();
		for (const file of compared.value.files) {
			const inDiff = file.inDiff === undefined ? undefined : currentDiff.byPath.get(file.inDiff);
			blocks.set(
				file.change.path,
				sinceBlocks(file.change, inDiff, compared.value.oldToBase(file), undefined)
			);
		}
		const units = sinceUnits(
			compared.value.files
				.filter((file) => file.kind !== 'base-only')
				.map((file) => ({ file, blocks: blocks.get(file.change.path) ?? [] })),
			currentDiff
		);
		return ok({
			since: {
				version: now.number,
				from: earlier.number,
				review: undefined,
				movement,
				base,
				movementWords: describeMovement(movement, authorChanged(compared.value.files), base)
			},
			files: compared.value.files,
			blocks,
			oldToBase: compared.value.oldToBase,
			units,
			current: content.value.snapshot,
			currentDiff
		});
	}

	/**
	 * How the commits that hold the author's work in two versions are related:
	 * their heads' commits, or, for uncommitted changes, which have none, their
	 * bases'. Asked in the store with the repository's objects borrowed, read
	 * only, since a local source's commits are kept there alone; a pull
	 * request's downloads are in the store. Unknown when either has no commit
	 * or git cannot tell.
	 */
	async #ancestry(
		report: Report,
		earlier: Revision,
		now: Revision,
		store: Store
	): Promise<Ancestry> {
		const heads = earlier.headCommit !== undefined || now.headCommit !== undefined;
		const from = heads ? earlier.headCommit : earlier.baseCommit;
		const to = heads ? now.headCommit : now.baseCommit;
		if (from === undefined || to === undefined) return 'unknown';
		const repo = await this.#repositoryOf(report);
		return ancestryIn(store, from, to, repo.ok ? repo.value.objects : undefined);
	}

	/**
	 * One side of an image of the revision numbered `version`, to show as a
	 * picture: the file at `path` in its diff, read from the snapshot by the
	 * path it has on that side. A side the file does not have is
	 * `PathNotFound`; one that is not an image the page shows, `NotAnImage`;
	 * one larger than `MAX_IMAGE_SIZE`, `ImageTooLarge`, from its size alone.
	 * In the changes since `since` (DESIGN 6.5), the old side is the file's
	 * earlier picture, read by its blob in the comparison (`#earlierBlob`).
	 * With `apart`, `path` is a file's path in the changes since, as for one
	 * they show apart that the diff may not have, and both sides are read by
	 * their blobs in them.
	 */
	async readImage(
		id: ReportId,
		version: RevisionNumber,
		side: Side,
		path: RepoPath,
		since?: SinceStart,
		apart = false
	): Promise<Result<ImageFile, ReportError>> {
		if (since !== undefined && (side === 'old' || apart))
			return this.#readSinceImage(id, version, since, side, path, apart);
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const file = diff.byPath.get(path);
		if (file === undefined) return err({ kind: 'FileNotInDiff', path });
		if (file.file.content.kind === 'submodule') return err({ kind: 'NotAnImage', side, path });
		const there = file.file[side];
		if (there === undefined) return err({ kind: 'PathNotFound', side, path });
		if (!namedAsImage(there.path) || !isPlainFile(there)) {
			return err({ kind: 'NotAnImage', side, path });
		}
		const entry = await snapshotEntry(snapshot, side, there.path);
		if (!entry.ok) return entry;
		if (entry.value.kind !== 'file') return err({ kind: 'PathNotFound', side, path });
		if (entry.value.size > MAX_IMAGE_SIZE) {
			return err({ kind: 'ImageTooLarge', side, path, size: entry.value.size });
		}
		const read = await readSnapshotFile(snapshot, side, there.path);
		if (!read.ok) return read;
		const format = imageFormatOf(there.path, read.value.bytes);
		if (format === undefined) return err({ kind: 'NotAnImage', side, path });
		return ok({ format, bytes: read.value.bytes });
	}

	/**
	 * One side of a picture a Markdown file of the version shows, by its path in
	 * that side's tree, which need not be among the diff's files (DESIGN 8.4),
	 * from the snapshot store and never the repository. A path that holds no
	 * file is `PathNotFound`; one that is not a picture diff delver shows is
	 * `NotAnImage`.
	 */
	async readTreeImage(
		id: ReportId,
		version: RevisionNumber,
		side: Side,
		path: RepoPath
	): Promise<Result<ImageFile, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const snapshot = await this.#snapshotOf(shown.value.report, shown.value.revision);
		if (!snapshot.ok) return snapshot;
		const entry = await snapshotEntry(snapshot.value, side, path);
		if (!entry.ok) return entry;
		if (entry.value.kind === 'missing' || entry.value.kind === 'folder') {
			return err({ kind: 'PathNotFound', side, path });
		}
		if (entry.value.kind !== 'file' || !namedAsImage(path)) {
			return err({ kind: 'NotAnImage', side, path });
		}
		if (entry.value.size > MAX_IMAGE_SIZE) {
			return err({ kind: 'ImageTooLarge', side, path, size: entry.value.size });
		}
		const read = await readSnapshotFile(snapshot.value, side, path);
		if (!read.ok) return read;
		const format =
			read.value.kind === 'symlink' ? undefined : imageFormatOf(path, read.value.bytes);
		if (format === undefined) return err({ kind: 'NotAnImage', side, path });
		return ok({ format, bytes: read.value.bytes });
	}

	/**
	 * Both sides of a changed file of the version shown, whole, as text, with
	 * the lines the diff changes on each, for drawing a Markdown file rendered
	 * (DESIGN 8.4); the repository is not read. A side larger than
	 * `MOST_MARKDOWN_BYTES` is given only as its size, and a binary one as
	 * that; a side the file does not have is missing.
	 */
	async readMarkdown(
		id: ReportId,
		version: RevisionNumber,
		path: RepoPath
	): Promise<Result<MarkdownSides, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const file = diff.byPath.get(path);
		if (file === undefined) return err({ kind: 'FileNotInDiff', path });
		const sideOf = async (
			side: Side
		): Promise<Result<MarkdownSideText | undefined, ReportError>> => {
			const there = file.file[side];
			if (there === undefined) return ok(undefined);
			if (file.file.content.kind !== 'text') return ok({ kind: 'binary', path: there.path });
			const read = await readSnapshotFileWithin(snapshot, side, there.path, MOST_MARKDOWN_BYTES);
			if (!read.ok) {
				return read.error.kind === 'FileTooLarge'
					? ok({ kind: 'large', path: there.path, size: read.error.size, limit: read.error.limit })
					: read;
			}
			if (read.value.binary) return ok({ kind: 'binary', path: there.path });
			return ok({
				kind: 'text',
				path: there.path,
				lines: linesOf(read.value.bytes),
				changed: file.changed[side]
			});
		};
		const [old, now] = await Promise.all([sideOf('old'), sideOf('new')]);
		if (!old.ok) return old;
		if (!now.ok) return now;
		return ok({ old: old.value, new: now.value });
	}

	/**
	 * The colours of the fenced code blocks of both sides of a changed file of
	 * the version shown, each by the language its fence names, for drawing a
	 * Markdown file rendered (DESIGN 8.4): each block coloured as a file of its
	 * own, within the limits on colouring, and kept by the side's blob and the
	 * block's number, so a file's blocks are coloured once. Only the first
	 * `MOST_FENCES_COLOURED` of a side are; a side that is not drawn rendered,
	 * too large or not text, has none. The code is read from the snapshot,
	 * never sent by the page.
	 */
	async readMarkdownColours(
		id: ReportId,
		version: RevisionNumber,
		path: RepoPath
	): Promise<Result<MarkdownColours, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const file = diff.byPath.get(path);
		if (file === undefined) return err({ kind: 'FileNotInDiff', path });
		const sideOf = async (
			side: Side
		): Promise<Result<readonly FenceColours[] | undefined, ReportError>> => {
			const there = file.file[side];
			if (there === undefined || file.file.content.kind !== 'text') return ok(undefined);
			const read = await readSnapshotFileWithin(snapshot, side, there.path, MOST_MARKDOWN_BYTES);
			if (!read.ok) return read.error.kind === 'FileTooLarge' ? ok(undefined) : read;
			if (read.value.binary) return ok(undefined);
			const blob = read.value.blob;
			const fences = colouredFences(linesOf(read.value.bytes));
			const coloured: FenceColours[] = [];
			// A few at a time, as the highlighting worker takes them, so one file never fills its queue.
			for (let at = 0; at < fences.length; at += MOST_AT_ONCE) {
				const some = await Promise.all(
					fences.slice(at, at + MOST_AT_ONCE).map(async (fence): Promise<FenceColours> => {
						const lines = fence.lines.flatMap((line) => {
							const text = parseLineText(line);
							return text.ok ? [text.value] : [];
						});
						const size = parseByteSize(Buffer.byteLength(fence.lines.join('\n')));
						const plain: FileColours = { kind: 'plain', reason: 'language' };
						const colours =
							fence.language === undefined || !size.ok
								? plain
								: await this.#colours.snippetColours(
										blob,
										`fence ${String(fence.fence)}`,
										fence.language,
										size.value,
										lines
									);
						const all = { first: lineNumberOf(1), last: lineNumberOf(Math.max(1, lines.length)) };
						return { fence: fence.fence, colours: pickColours(colours, [all]) };
					})
				);
				coloured.push(...some);
			}
			return ok(coloured);
		};
		const old = await sideOf('old');
		if (!old.ok) return old;
		const now = await sideOf('new');
		if (!now.ok) return now;
		return ok({ old: old.value, new: now.value });
	}

	/**
	 * A side of an image of the changes since, read by its blob in them: the
	 * old side as it was in the earlier version, and, for a file they show
	 * apart (`apart`, by its path in them), the side that is now too.
	 */
	async #readSinceImage(
		id: ReportId,
		version: RevisionNumber,
		since: SinceStart,
		side: Side,
		path: RepoPath,
		apart: boolean
	): Promise<Result<ImageFile, ReportError>> {
		const compared = await this.#compare(id, version, since);
		if (!compared.ok) return compared;
		const file = compared.value.files.find((f) =>
			apart ? f.change.path === path : f.inDiff === path && f.kind !== 'base-only'
		);
		if (file === undefined) {
			return err({ kind: 'FileNotChangedSince', path, from: compared.value.since.from });
		}
		const there = file.change[side];
		if (there === undefined) return err({ kind: 'PathNotFound', side, path });
		if (
			file.change.content.kind === 'submodule' ||
			!namedAsImage(there.path) ||
			!isPlainFile(there)
		) {
			return err({ kind: 'NotAnImage', side, path });
		}
		const within = async (snapshot: Snapshot, blob: BlobId) => {
			const found = await readBlobWithin(snapshot, blob, MAX_IMAGE_SIZE);
			if (!found.ok) return found;
			return ok(found.value.kind === 'missing' ? undefined : found.value);
		};
		const read =
			side === 'old'
				? await this.#earlierBlob(id, version, since, compared.value, file, within)
				: await this.#nowBlob(compared.value, there.blob, within);
		if (!read.ok) return read;
		if (read.value.kind === 'large') {
			return err({ kind: 'ImageTooLarge', side, path, size: read.value.size });
		}
		const format = imageFormatOf(there.path, read.value.bytes);
		if (format === undefined) return err({ kind: 'NotAnImage', side, path });
		return ok({ format, bytes: read.value.bytes });
	}

	/**
	 * Searches the revision numbered `version` for `query` (DESIGN 8.3): each
	 * part of `view`, in reading order, with how many matches it has in its path
	 * and its hunks' lines (`core/search/diff-search.ts`); parts with none are
	 * left out. The answer is one entry per part, never one per match, so it is
	 * bounded by the size of the diff's frame; where each match is, the page
	 * finds in the part's lines when it has them. What a revision's parts read
	 * is worked out once and kept while its sorting stays the same.
	 *
	 * With `compare`, it searches the changes since (DESIGN 6.5) as the view
	 * shows them: only the parts the view shows, each read as
	 * `readSincePart` draws its lines (`sincePartBlocks`), from the comparison
	 * the view keeps. The files it shows apart are not searched.
	 */
	async searchDiff(
		id: ReportId,
		version: RevisionNumber,
		view: ViewKind,
		query: SearchText,
		options: DiffSearchOptions,
		assignments?: string,
		compare?: SinceStart
	): Promise<Result<readonly PartMatches[], ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { diff, revision } = content.value;
		/**
		 * The index kept for this search, or, when there is none, `undefined`
		 * until `compared` is given, or made from it. The changes since are only
		 * of the current version, so another is refused as `#compare` refuses it
		 * before any index is looked up, and a kept index is given without the
		 * comparison, which another Delve's may have pushed out.
		 */
		const indexOf = (
			compared: Comparison | undefined
		): Result<SearchIndex | undefined, ReportError> =>
			this.#db.read((q): Result<SearchIndex | undefined, ReportError> => {
				if (compare !== undefined) {
					const now = current(q, id);
					if (!now.ok) return now;
					const latest = now.value.revision.number;
					if (version !== latest) {
						return err({
							kind: version > latest ? 'VersionNotFound' : 'VersionOutOfDate',
							report: id,
							seen: version,
							current: latest
						});
					}
				}
				const elsewhere = writesElsewhere(q);
				if (
					assignments !== undefined &&
					assignments !== this.#assignmentsOf(revision.id, elsewhere)
				) {
					return err({ kind: 'AssignmentsChanged' });
				}
				// The stamp, the cached index and its inputs belong to the same snapshot.
				const since = compare === undefined ? '' : `\u0000${sinceStartText(compare)}`;
				const key = `${this.#sortingOf(revision.id, elsewhere)}\u0000${view}${since}`;
				const cached = this.#searchIndexes.get(key);
				if (cached !== undefined) {
					this.#keepSearchIndex(key, cached);
					return ok(cached);
				}
				if (compare !== undefined && compared === undefined) return ok(undefined);
				const sections = sectionsOf(q, revision.id);
				if (!sections.ok) return sections;
				const rows = assignmentRowsFor(q, revision.id);
				if (!rows.ok) return rows;
				const state = assignmentStateFromRows(diff, rows.value);
				if (!state.ok) return state;
				const orders = readingOrdersOf(q, revision.id, diff);
				if (!orders.ok) return orders;
				const steps = new StepLookup(effectiveOrders(diff, state.value, orders.value));
				const sectionIds = sections.value.map((s) => s.id);
				const frame = frameOf(
					diff,
					state.value,
					NO_PART_MARKS,
					view,
					sectionIds,
					steps,
					compared?.units
				);
				const parts = frame.groups.flatMap((g) => g.parts);
				const blocksOf = (part: (typeof parts)[number]): readonly PartBlock[] => {
					const place = { group: part.group, step: part.step };
					if (compared === undefined) {
						return partBlocks(
							part.file,
							place,
							state.value,
							view,
							NO_PART_MARKS.fresh,
							undefined,
							steps
						);
					}
					const path = part.file.file.path;
					const file = compared.files.find((f) => f.inDiff === path && f.kind !== 'base-only');
					if (file === undefined) return [];
					// The hunks `readSincePart` draws; only the unchanged lines below the last differ, which are not searched.
					const blocks = compared.blocks.get(file.change.path) ?? [];
					return sincePartBlocks(
						{ file, blocks },
						part.file,
						place,
						state.value,
						view,
						NO_PART_MARKS.fresh,
						compared.units,
						sectionIds,
						steps
					).blocks;
				};
				const found = {
					parts: parts.map((p) => ({ group: p.group, path: p.file.file.path, step: p.step })),
					index: new DiffSearchIndex(
						parts.map((p) => ({
							path: shownRepoPath(p.file.file.path),
							lines: searchedLines(blocksOf(p))
						}))
					)
				};
				this.#keepSearchIndex(key, found);
				return ok(found);
			});
		let indexed = indexOf(undefined);
		if (indexed.ok && indexed.value === undefined && compare !== undefined) {
			const made = await this.#compare(id, version, compare);
			if (!made.ok) return made;
			indexed = indexOf(made.value);
		}
		if (!indexed.ok) return indexed;
		const found = indexed.value;
		if (found === undefined) throw new Error('A search index was neither kept nor made.');
		const counts = found.index.counts(query, options);
		const matches: PartMatches[] = [];
		for (const [i, part] of found.parts.entries()) {
			const count = counts[i];
			if (count !== undefined && count > 0) matches.push({ ...part, matches: count });
		}
		return ok(matches);
	}

	/** Keeps a search index, as the most recently used, and lets the oldest go. */
	#keepSearchIndex(key: string, found: SearchIndex): void {
		this.#searchIndexes.delete(key);
		this.#searchIndexes.set(key, found);
		while (this.#searchIndexes.size > CACHED_SEARCH_INDEXES) {
			const oldest = this.#searchIndexes.keys().next();
			if (oldest.done === true) break;
			this.#searchIndexes.delete(oldest.value);
		}
	}

	#headPaths: { key: string; rows: ReturnType<typeof listSnapshotPaths> } | undefined;

	async searchFiles(
		id: ReportId,
		version: RevisionNumber,
		name: string
	): Promise<Result<FileMatch[], ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const snapshot = await this.#snapshotOf(shown.value.report, shown.value.revision);
		if (!snapshot.ok) return snapshot;
		const key = `${snapshot.value.store.id}/${snapshot.value.head}`;
		const cached =
			this.#headPaths?.key === key
				? this.#headPaths
				: { key, rows: listSnapshotPaths(snapshot.value, 'new') };
		this.#headPaths = cached;
		const [paths, diff] = await Promise.all([cached.rows, this.#diffOf(snapshot.value)]);
		if (!paths.ok) {
			if (this.#headPaths === cached) this.#headPaths = undefined;
			return paths;
		}
		if (!diff.ok) return diff;
		const query = name.trim().toLowerCase();
		const ranked: { match: FileMatch; score: number }[] = [];
		const include = (path: RepoPath, side: Side, changed: boolean): void => {
			const escaped = escapedRepoPath(path);
			const score = fileMatchScore(escaped.toLowerCase(), query);
			if (score !== Infinity) ranked.push({ match: { path: escaped, side, changed }, score });
		};
		for (const entry of paths.value) {
			include(entry.path, 'new', diff.value.byPath.get(entry.path)?.file.new !== undefined);
		}
		for (const { file } of diff.value.files) {
			if (file.status === 'deleted') include(file.path, 'old', true);
		}
		ranked.sort((a, b) => Number(b.match.changed) - Number(a.match.changed) || a.score - b.score);
		return ok(ranked.slice(0, FILE_MATCHES).map(({ match }) => match));
	}

	/**
	 * Searches the whole repository as the revision numbered `version` has it
	 * (DESIGN 8.3), from the store alone: every file of its head tree, and the
	 * files its diff deletes from its base tree, as Open file finds them. Lines
	 * are given in git's order, the head tree's then the deleted files', each
	 * shortened around its match (`core/search/repository-search.ts`), at
	 * most `MOST_MATCHING_LINES` of them and within `timeLimitMs` between both
	 * trees; `stopped` says when a limit cut the search short. `stopWhen` stops
	 * git at once, as when the page that asked has gone.
	 */
	async searchRepository(
		id: ReportId,
		version: RevisionNumber,
		text: SearchText,
		matchCase: boolean,
		limits: { readonly timeLimitMs?: number; readonly stopWhen?: AbortSignal } = {}
	): Promise<Result<RepositoryMatches, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const snapshot = await this.#snapshotOf(shown.value.report, shown.value.revision);
		if (!snapshot.ok) return snapshot;
		const diff = await this.#diffOf(snapshot.value);
		if (!diff.ok) return diff;
		const deleted = diff.value.files.flatMap(({ file }) =>
			file.status === 'deleted' ? [file.path] : []
		);
		const timeLimitMs = limits.timeLimitMs ?? SEARCH_TIME_LIMIT_SECONDS * 1000;
		const began = performance.now();
		const request = {
			text,
			matchCase,
			mostLines: MOST_MATCHING_LINES,
			mostBytes: MOST_OUTPUT_BYTES,
			timeLimitMs,
			...(limits.stopWhen === undefined ? {} : { stopWhen: limits.stopWhen })
		};
		const head = await grepSnapshot(snapshot.value, 'new', request);
		if (!head.ok) return head;
		const found: { path: RepoPath; side: Side; line: GrepLine }[] = head.value.lines.map(
			(line) => ({ path: line.path, side: 'new', line })
		);
		let stopped = head.value.stopped;
		// A batch of deleted files at a time, so a large deleted folder never makes too long a command line.
		for (const batch of pathspecBatches(deleted)) {
			if (stopped !== undefined) break;
			// With none left, git still says whether there was one more, so the search is said to be cut short.
			const left = MOST_MATCHING_LINES - found.length;
			const base = await grepSnapshot(snapshot.value, 'old', {
				...request,
				paths: batch,
				mostLines: left,
				timeLimitMs: Math.max(0, timeLimitMs - (performance.now() - began))
			});
			if (!base.ok) return base;
			for (const line of base.value.lines) found.push({ path: line.path, side: 'old', line });
			stopped = base.value.stopped;
		}
		return ok({
			files: byFile(found).map((file) => ({
				path: file.path,
				side: file.side,
				lines: file.lines.map(({ line }) => ({
					number: line.number,
					...shownMatchLine(line.text, text, matchCase)
				}))
			})),
			lines: found.length,
			stopped
		});
	}

	async readFile(
		id: ReportId,
		version: RevisionNumber,
		side: Side,
		path: RepoPath,
		first: LineNumber,
		last: LineNumber
	): Promise<Result<FileReaderView, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const snapshot = await this.#snapshotOf(shown.value.report, shown.value.revision);
		if (!snapshot.ok) return snapshot;
		// One read: a submodule, or a file too large to show, is known from what git says of it before its bytes.
		const [read, diff] = await Promise.all([
			readSnapshotFileWithin(snapshot.value, side, path, MOST_FILE_BYTES),
			this.#diffOf(snapshot.value)
		]);
		const failed = read.ok ? undefined : read.error;
		const shownAs =
			failed?.kind === 'PathIsSubmodule'
				? 'submodule'
				: failed?.kind === 'FileTooLarge'
					? 'large'
					: undefined;
		const notThere = failed?.kind === 'PathNotFound' || failed?.kind === 'PathIsDirectory';
		// The store's problem first, then the diff's, then that the path holds no file.
		if (failed !== undefined && shownAs === undefined && !notThere) return err(failed);
		if (!diff.ok) return diff;
		if (failed !== undefined && notThere) return err(failed);

		const direct = diff.value.byPath.get(path);
		const changed =
			direct?.file[side]?.path === path
				? direct
				: side === 'old'
					? diff.value.files.find(
							({ file }) => file.status === 'renamed' && file.old?.path === path
						)
					: undefined;
		const other = side === 'old' ? 'new' : 'old';
		let otherPath = changed?.file[other]?.path;
		if (changed === undefined) {
			const counterpart = await snapshotEntry(snapshot.value, other, path);
			if (!counterpart.ok) return counterpart;
			if (counterpart.value.kind === 'file' || counterpart.value.kind === 'submodule')
				otherPath = path;
		}
		const frame = {
			diffPath: changed === undefined ? null : escapedRepoPath(changed.file.path),
			otherPath: otherPath === undefined ? null : escapedRepoPath(otherPath),
			nonUtf8: false,
			lineCount: lineCountOf(0),
			lines: []
		};
		if (shownAs !== undefined) return ok({ ...frame, kind: shownAs });
		if (!read.ok) return read;
		const file = read;
		if (file.value.binary) return ok({ ...frame, kind: 'binary' });
		const all = linesOf(file.value.bytes);
		return ok({
			...frame,
			kind: file.value.kind === 'symlink' ? 'symlink' : 'text',
			nonUtf8: !isUtf8(file.value.bytes),
			lineCount: lineCountOf(all.length),
			lines: all.slice(first - 1, last).map((text, i) => {
				const number = lineNumberOf(first + i);
				return { number, text, changed: changed?.changed[side].has(number) ?? false };
			})
		});
	}

	/**
	 * Lines `first` to `last` of one side of a file the revision numbered
	 * `version` changes, named by its path in the diff, as its snapshot holds
	 * them, for unchanged lines a part opens; the repository is not read. The
	 * old side of a renamed file is read at its old path. A file larger than
	 * `MOST_FILE_BYTES` is `FileTooLarge`, from its size alone.
	 */
	async readLines(
		id: ReportId,
		version: RevisionNumber,
		side: Side,
		path: RepoPath,
		first: LineNumber,
		last: LineNumber
	): Promise<Result<SnapshotLines, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const snapshot = await this.#snapshotOf(shown.value.report, shown.value.revision);
		if (!snapshot.ok) return snapshot;
		const diff = await this.#diffOf(snapshot.value);
		if (!diff.ok) return diff;
		const file = diff.value.byPath.get(path);
		if (file === undefined) return err({ kind: 'FileNotInDiff', path });
		const at = file.file[side]?.path;
		if (at === undefined) return err({ kind: 'PathNotFound', side, path });
		return readSnapshotLinesWithin(snapshot.value, side, at, first, last, MOST_FILE_BYTES);
	}

	/**
	 * Lines of one side of the revision numbered `version` at that side's own
	 * path, as a comment's lines are kept, for the code a finished review quotes.
	 */
	async #readLinesAt(
		id: ReportId,
		version: RevisionNumber,
		side: Side,
		path: RepoPath,
		first: LineNumber,
		last: LineNumber
	): Promise<Result<SnapshotLines, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const snapshot = await this.#snapshotOf(shown.value.report, shown.value.revision);
		if (!snapshot.ok) return snapshot;
		return readSnapshotLinesWithin(snapshot.value, side, path, first, last, MOST_FILE_BYTES);
	}

	/** Reads the one private draft, including comments anchored to earlier versions. */
	draftComments(id: ReportId): Result<readonly DraftComment[], ReportError> {
		return this.#db.read((q) => andThen(current(q, id), () => draftCommentsOf(q, id)));
	}

	/**
	 * Saves a comment, or a flag, on the version the reviewer saw, at the exact
	 * path in that side's tree. A flag needs no words; flagging lines that are
	 * flagged already gives back the flag they have, so there is never a second.
	 */
	async addDraftComment(
		id: ReportId,
		seen: RevisionNumber,
		anchor: CommentAnchor,
		body: string,
		kind: ThreadKind = 'comment'
	): Promise<Result<DraftComment, ReportError>> {
		if (!isThreadBody(kind, body)) return err({ kind: 'InvalidCommentBody' });
		if (anchor.last < anchor.first) return err({ kind: 'InvalidCommentRange' });
		const found = this.#db.read((q) => currentAsSeen(q, id, seen));
		if (!found.ok) return found;
		const content = await this.#contentOf(found.value.report, found.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff, revision } = content.value;
		const file = diff.byPath.get(anchor.path);
		const side = file?.file[anchor.side];
		if (file?.file.content.kind !== 'text' || side === undefined) {
			return err({ kind: 'InvalidCommentRange' });
		}
		// Only whether its last line is there is needed: the snapshot preserves the selected text.
		// It is counted only as far as that line, so a file of any size is cheap to check.
		const reach = await snapshotLinesReach(snapshot, anchor.side, side.path, anchor.last);
		if (!reach.ok) return reach;
		if (reach.value.lineCount !== undefined) return err({ kind: 'InvalidCommentRange' });
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now): Result<DraftComment, ReportError> => {
				if (now.revision.id !== revision.id) {
					return err({ kind: 'RevisionChangedWhileSaving', report: id });
				}
				const at = this.#clock.now();
				const place = { ...anchor, path: side.path };
				const insert = (): Result<DraftComment, ReportError> =>
					andThen(
						insertDraftComment(q, revision.id, kind, place, storedThreadBody(kind, body), at),
						(saved) => {
							touchReport(q, id, at);
							return ok(saved);
						}
					);
				if (kind !== 'flag') return insert();
				return andThen(draftFlagOn(q, revision.id, place), (flagged) =>
					flagged === undefined ? insert() : ok(flagged)
				);
			})
		);
	}

	/**
	 * Changes the words of a comment of the draft, whichever version its lines
	 * are in. Like every change the reviewer makes, it is made only from a page
	 * that shows the Delve's current version (`seen`) and only while it is open,
	 * and only on the words the page read (`edits`, how many times they had been
	 * changed): otherwise nothing changes and the answer says why.
	 */
	editDraftComment(
		id: ReportId,
		seen: RevisionNumber,
		comment: DraftCommentId,
		edits: EditCount,
		body: string
	): Result<DraftComment, ReportError> {
		if (!isThreadBody('flag', body)) return err({ kind: 'InvalidCommentBody' });
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), () =>
				andThen(draftCommentOf(q, id, comment), (found): Result<DraftComment, ReportError> => {
					if (found === undefined) return notInDraft(q, id, comment);
					if (found.edits !== edits) return err({ kind: 'CommentChanged' });
					if (!isThreadBody(found.kind, body)) return err({ kind: 'InvalidCommentBody' });
					const words = storedThreadBody(found.kind, body);
					if (found.body === words) return ok(found);
					const at = this.#clock.now();
					updateDraftComment(q, comment, words, at);
					touchReport(q, id, at);
					return andThen(draftCommentOf(q, id, comment), (changed) =>
						changed === undefined ? err({ kind: 'CommentNotFound' }) : ok(changed)
					);
				})
			)
		);
	}

	/** Deletes a comment of the draft, under the same rule as `editDraftComment`. */
	deleteDraftComment(
		id: ReportId,
		seen: RevisionNumber,
		comment: DraftCommentId,
		edits: EditCount
	): Result<DraftComment, ReportError> {
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), () =>
				andThen(draftCommentOf(q, id, comment), (found): Result<DraftComment, ReportError> => {
					if (found === undefined) return notInDraft(q, id, comment);
					if (found.edits !== edits) return err({ kind: 'CommentChanged' });
					deleteDraftComment(q, comment);
					touchReport(q, id, this.#clock.now());
					return ok(found);
				})
			)
		);
	}

	/** The threads of earlier reviews the draft resolves or opens again. */
	draftResolutions(id: ReportId): Result<readonly ShownResolution[], ReportError> {
		return this.#db.read((q) =>
			andThen(current(q, id), () => map(draftResolutionsOf(q, id), shownResolutions))
		);
	}

	/**
	 * Saves the draft's reply to a thread of an earlier review (DESIGN 6.3),
	 * from a page that shows the current version: a comment of the draft that
	 * names the thread, on its lines in that version, or, when they are gone
	 * from it, on the lines it last had. A thread has one reply in a draft,
	 * whose words are edited as a comment's are.
	 */
	async replyToThread(
		id: ReportId,
		seen: RevisionNumber,
		thread: ThreadId,
		body: string
	): Promise<Result<DraftComment, ReportError>> {
		if (!isThreadBody('comment', body)) return err({ kind: 'InvalidCommentBody' });
		await this.#catchUpThreads(id);
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now): Result<DraftComment, ReportError> =>
				andThen(draftReplyTo(q, id, thread), (replied) => {
					if (replied !== undefined) return err({ kind: 'ThreadReplied' });
					return andThen(threadsOf(q, id), (stored): Result<DraftComment, ReportError> => {
						const found = stored.find((t) => t.id === thread);
						if (found === undefined || threadIn(found, now.revision) === undefined) {
							return err({ kind: 'ThreadNotFound' });
						}
						// On the version shown, so its status counts from there, on the lines the
						// thread has there or, when they are gone, the lines it last had.
						const lines = found.places
							.filter((p) => p.version <= now.revision.number && p.anchor !== undefined)
							.at(-1)?.anchor;
						if (lines === undefined) return err({ kind: 'ThreadNotFound' });
						const at = this.#clock.now();
						return andThen(
							insertDraftComment(q, now.revision.id, 'comment', lines, body, at, thread),
							(saved) => {
								touchReport(q, id, at);
								return ok(saved);
							}
						);
					});
				})
			)
		);
	}

	/**
	 * Resolves a thread of an earlier review in the draft, opens it again, or
	 * (`undefined`) takes back what the draft did to it, from a page that
	 * shows the current version. Resolving a thread already resolved, or
	 * opening one already open, takes back what the draft did. It is part of
	 * the draft, finished with it.
	 */
	async resolveThread(
		id: ReportId,
		seen: RevisionNumber,
		thread: ThreadId,
		resolved: boolean | undefined
	): Promise<Result<readonly ShownResolution[], ReportError>> {
		await this.#catchUpThreads(id);
		return this.#db.write((q) =>
			andThen(
				currentAsSeen(q, id, seen),
				(now): Result<readonly ShownResolution[], ReportError> => {
					const stored = threadsOf(q, id);
					if (!stored.ok) return stored;
					const found = stored.value.find((t) => t.id === thread);
					const shown = found === undefined ? undefined : threadIn(found, now.revision);
					if (shown === undefined) return err({ kind: 'ThreadNotFound' });
					const already = shown.status === 'resolved';
					if (resolved === undefined || resolved === already) deleteDraftResolution(q, thread);
					else setDraftResolution(q, thread, now.revision.id, resolved);
					touchReport(q, id, this.#clock.now());
					return map(draftResolutionsOf(q, id), shownResolutions);
				}
			)
		);
	}

	/**
	 * A thread's change (DESIGN 6.5), for a page that shows version
	 * `version`, or with `review` the Delve as of that finished review, its
	 * version, the thread as it stood then: its lines as they were in the
	 * last version anything was said or done on it in, against what is at
	 * their place now, from git's diff between the two versions' trees of its
	 * side, limited to its file's paths in each (`threadChange`). A thread on
	 * the old side is drawn instead against what stands at its place in the
	 * head shown (`threadChangeNow`), through that version's own diff when the
	 * bases do not differ in its file, unless the base changed under its
	 * lines and the version is not seen to stop removing any of them
	 * (`threadChangeBefore`): the earlier version's diff is read only when the
	 * bases changed its lines (`drawnAgainstByBases`, `drawnAgainstByDiffs`),
	 * and when it cannot be read, that is logged and nothing is claimed.
	 */
	async threadChange(
		id: ReportId,
		version: RevisionNumber,
		thread: ThreadId,
		review?: ReviewNumber
	): Promise<Result<ThreadChangeContent, ReportError>> {
		const found = this.#db.read((q) =>
			andThen(
				review === undefined
					? ok(undefined)
					: andThen(reviewOf(q, id, review), (finished): Result<FinishedReview, ReportError> =>
							finished === undefined
								? err({ kind: 'ReviewNotFound', number: review })
								: ok(finished)
						),
				(finished) =>
					andThen(asOf(q, id, finished?.version ?? version), (shown) =>
						andThen(threadsOf(q, id), (stored): Result<FoundThreadChange, ReportError> => {
							const stands = stored.find((t) => t.id === thread);
							// As of a finished review, only what was said by then, as the page shows it.
							const one =
								stands === undefined || finished === undefined
									? stands
									: threadAsOf(stands, finished.number);
							if (one === undefined || threadIn(one, shown.revision) === undefined) {
								return err({ kind: 'ThreadNotFound' });
							}
							const from = lastSpokenTo(one.messages, one.resolutions);
							if (from === undefined) return err({ kind: 'ThreadNotFound' });
							if (from > shown.revision.number) {
								return ok({ kind: 'none', from, why: { kind: 'later' } });
							}
							const anchor = one.places.find((p) => p.version === from)?.anchor;
							if (anchor === undefined) return ok({ kind: 'none', from, why: { kind: 'gone' } });
							const here = one.places.find((p) => p.revision === shown.revision.id)?.anchor;
							return andThen(
								revisionAt(q, id, from),
								(earlier): Result<FoundThreadChange, ReportError> =>
									earlier === undefined
										? err({
												kind: 'VersionNotFound',
												report: id,
												seen: from,
												current: shown.revision.number
											})
										: ok({
												kind: 'found',
												report: shown.report,
												shown: shown.revision,
												earlier,
												anchor,
												here
											})
							);
						})
					)
			)
		);
		if (!found.ok) return found;
		if (found.value.kind === 'none') {
			const { from, why } = found.value;
			return ok({ from, earlier: undefined, change: why });
		}
		const { report, shown, earlier, anchor, here } = found.value;
		const content = { from: earlier.number, earlier: anchor };
		if (earlier.store !== shown.store) {
			return ok({ ...content, change: threadChange(anchor, { kind: 'unrelated' }) });
		}
		const snapshot = await this.#snapshotOf(report, shown);
		if (!snapshot.ok) return snapshot;
		const store = snapshot.value.store;
		const side = anchor.side === 'new' ? 'headTree' : 'baseTree';
		const paths = new Set([anchor.path, ...(here === undefined ? [] : [here.path])]);
		const files = await readTreeDiff(store, earlier[side], shown[side], paths, this.#mostDiffBytes);
		if (!files.ok) return asComparison(files, 'thread');
		const same: TreeChanges = { kind: 'diff', files: files.value };
		if (anchor.side === 'new') return ok({ ...content, change: threadChange(anchor, same) });
		// On the old side, against what now stands at its place, unless only the base changed under it.
		const after = await this.#contentOf(report, shown);
		if (!after.ok) return after;
		let against = drawnAgainstByBases(anchor, same);
		if (against === undefined) {
			// The bases changed its lines: the two diffs tell whether the version still removes them.
			const before = await this.#contentOf(report, earlier);
			if (!before.ok) {
				this.#logOnce(
					`diff delver could not read version ${String(earlier.number)} of ${report.id} to tell whether version ${String(shown.number)} still removes the lines of a thread, so it does not say: ${describeReportError(before.error)}`
				);
			}
			against = drawnAgainstByDiffs(
				anchor,
				same,
				before.ok ? before.value.diff : undefined,
				after.value.diff
			);
		}
		if (against.kind === 'before') {
			return ok({ ...content, change: threadChangeBefore(anchor, same, against.why) });
		}
		const throughDiff = nowThroughVersionDiff(anchor, same, after.value.diff);
		if (throughDiff !== undefined) {
			return ok({ ...content, change: threadChangeNow(anchor, throughDiff) });
		}
		// The bases differ in its file: git's diff from the earlier base to the head shown.
		const headPaths = new Set(paths);
		for (const f of after.value.diff.files) {
			if (f.file.old !== undefined && paths.has(f.file.old.path) && f.file.new !== undefined) {
				headPaths.add(f.file.new.path);
			}
		}
		const now = await readTreeDiff(
			store,
			earlier.baseTree,
			shown.headTree,
			headPaths,
			this.#mostDiffBytes
		);
		if (!now.ok) return asComparison(now, 'thread');
		return ok({ ...content, change: threadChangeNow(anchor, { kind: 'diff', files: now.value }) });
	}

	/** Reads the overall review of the one private draft. */
	overallReview(id: ReportId): Result<OverallReview, ReportError> {
		return this.#db.read((q) => andThen(current(q, id), () => draftSummaryOf(q, id)));
	}

	/**
	 * Replaces the words of the draft's overall review, exactly as typed, or
	 * empties it when they are only white space. It is the Delve's whole, not
	 * any version's, so it is saved from a page on any version, but only while
	 * the Delve is open and only on the words the page read (`edits`, how many
	 * times they had been changed): otherwise nothing changes and the answer
	 * says why.
	 */
	saveOverallReview(
		id: ReportId,
		edits: EditCount,
		body: string
	): Result<OverallReview, ReportError> {
		if (!isOverallReviewBody(body)) return err({ kind: 'InvalidOverallReview' });
		const words = storedOverallReview(body);
		return this.#db.write((q) =>
			andThen(currentOpen(q, id), () =>
				andThen(draftSummaryOf(q, id), (found): Result<OverallReview, ReportError> => {
					if (found.edits !== edits) return err({ kind: 'OverallReviewChanged' });
					if (found.body === words) return ok(found);
					const at = this.#clock.now();
					writeDraftSummary(q, id, words, at);
					touchReport(q, id, at);
					return draftSummaryOf(q, id);
				})
			)
		);
	}

	/**
	 * What finishing the draft now would hand over (DESIGN 8.6), for the page to
	 * show before the reviewer finishes it: the same text `finishReview` would
	 * record, numbered as the next review. Like the draft itself, only the
	 * reviewer's page reads it; no agent ever does.
	 */
	async previewReview(
		id: ReportId,
		seen: RevisionNumber
	): Promise<Result<ReviewPreview, ReportError>> {
		const prepared = await this.#prepareReview(id, seen);
		if (!prepared.ok) return prepared;
		const { found, diff, draft, quoted, threads } = prepared.value;
		return this.#db.read((q) =>
			andThen(this.#reviewText(q, found, diff, draft, quoted, threads), (made) => {
				const { number, text } = made;
				const comments = made.comments.filter((r) => r.replyTo === undefined);
				const version = found.revision.number;
				const github: GitHubPreview | undefined =
					found.report.source.kind === 'github'
						? {
								body: gitHubReview({
									report: id,
									number,
									diff,
									version,
									overall: draft.overall.body,
									comments: comments.map((r) => r.comment),
									threads: made.threads.filter(touchedByReview),
									allInText: false,
									mark: undefined
								}).body,
								onLines: new Set(
									comments
										.filter((r) => placeComment(diff, version, r.comment).kind === 'line')
										.map((r) => r.draft)
								)
							}
						: undefined;
				return ok({
					number,
					text,
					comments: draft.comments,
					overall: draft.overall,
					resolutions: shownResolutions(draft.resolutions),
					github
				});
			})
		);
	}

	/**
	 * Finishes the draft as the report's next review (DESIGN 6.3), against the
	 * version on the reviewer's page (`seen`), and only when the draft holds
	 * exactly the comments the page showed (`shown`, each with how many times
	 * its words had been changed) and the overall review it showed, so nothing
	 * written in another tab is handed over unseen. It records the text that is
	 * handed over, the overall review, the comments with the code they are on,
	 * and a copy of the reviewed marks, all in one transaction, and empties the
	 * draft: the next comment, or overall review, starts the next review. A
	 * review is never changed once it is finished.
	 *
	 * On a pull request's Delve, an earlier post of the same review that went
	 * unanswered is looked for on GitHub first (`#earlierPost`), unless the
	 * reviewer chose `forgetEarlierPost`, as when GitHub can never be asked: the
	 * note is then forgotten and the review finished as copied only, though it
	 * may be on GitHub too.
	 */
	async finishReview(
		id: ReportId,
		seen: RevisionNumber,
		shown: ShownDraft,
		options: FinishOptions = {}
	): Promise<Result<JustFinished, ReportError>> {
		if (this.#finishing.has(id)) return this.#db.read((q) => beingFinished(q, id));
		this.#finishing.add(id);
		try {
			const finished = await this.#finish(id, seen, shown, options.forgetEarlierPost === true);
			// Its comments start threads on the versions they were written on: followed to this one.
			if (finished.ok) await this.#catchUpThreads(id);
			return finished;
		} finally {
			this.#finishing.delete(id);
		}
	}

	async #finish(
		id: ReportId,
		seen: RevisionNumber,
		shown: ShownDraft,
		forgetEarlierPost: boolean
	): Promise<Result<JustFinished, ReportError>> {
		const prepared = await this.#prepareReview(id, seen, shown);
		if (!prepared.ok) return prepared;
		const { found, diff, draft, quoted, threads } = prepared.value;
		if (!forgetEarlierPost) {
			const earlier = await this.#earlierPost(id, seen, found.report);
			if (!earlier.ok) return earlier;
			if (earlier.value !== undefined) return ok(earlier.value);
		}
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now): Result<JustFinished, ReportError> => {
				if (now.revision.id !== found.revision.id) {
					return err({ kind: 'RevisionChangedWhileSaving', report: id });
				}
				return andThen(draftOf(q, id), (draftNow): Result<JustFinished, ReportError> => {
					const may = finishable(q, id, draftNow, shown);
					if (!may.ok) return may;
					return andThen(
						this.#reviewText(q, found, diff, draft, quoted, threads),
						({ number, text, progress, comments }): Result<JustFinished, ReportError> => {
							const at = this.#clock.now();
							insertReview(
								q,
								id,
								number,
								found.revision.id,
								at,
								progress,
								text,
								draft.overall.body
							);
							insertReviewComments(q, id, number, comments);
							startThreads(q, id, number);
							insertReviewResolutions(q, id, number, draft.resolutions);
							for (const r of draft.resolutions) deleteDraftResolution(q, r.thread);
							copyReviewMarks(q, id, number, found.revision.id);
							// Asked for: an earlier post of it is never looked for on GitHub again.
							if (forgetEarlierPost) forgetPosting(q, id);
							for (const comment of draft.comments) deleteDraftComment(q, comment.id);
							if (draft.overall.body !== '') writeDraftSummary(q, id, '', at);
							touchReport(q, id, at);
							return andThen(reviewOf(q, id, number), (review) =>
								review === undefined
									? err({ kind: 'ReviewNotFound', number })
									: ok({ ...review, earlier: undefined })
							);
						}
					);
				});
			})
		);
	}

	/**
	 * Before the draft is finished and copied only: when an earlier post of
	 * the next review may have reached GitHub unanswered, looks there for it.
	 * One found is recorded as posted, as it was sent; when there is none, the
	 * note is forgotten and undefined lets the finish go on. When GitHub cannot
	 * be asked, nothing is finished, since the review may be on GitHub.
	 */
	async #earlierPost(
		id: ReportId,
		seen: RevisionNumber,
		report: Report
	): Promise<Result<JustFinished | undefined, ReportError>> {
		const noted = this.#db.read((q): Result<ReviewPostNote | undefined, ReportError> =>
			andThen(reviewBeingPosted(q, id), (note) =>
				andThen(latestReviewNumber(q, id), (latest) =>
					ok(note !== undefined && note.number === nextReviewNumber(latest) ? note : undefined)
				)
			)
		);
		if (!noted.ok) return noted;
		const note = noted.value;
		if (note === undefined || report.source.kind !== 'github') return ok(undefined);
		const pullRequest = report.source.pullRequest;
		const unchecked = (cause: ReviewPostProblem): Result<never, ReportError> => {
			if (cause.kind === 'rate-limited') this.#noteRateLimit(cause.limit, this.#clock.now());
			return err({
				kind: 'ReviewNotPosted',
				pullRequest,
				problem: { kind: 'earlier-post-unchecked', number: note.number, cause }
			});
		};
		const limited = await this.#rateLimited(pullRequest.repository.host);
		if (limited !== undefined) return unchecked({ kind: 'rate-limited', limit: limited });
		const found = await findReview(
			this.#github,
			pullRequest,
			reviewMarker(id, note.number, note.mark),
			this.#clock.now()
		);
		if (!found.ok) return unchecked(found.error);
		if (found.value !== undefined) {
			return this.#recordPosted(id, pullRequest, found.value, true);
		}
		// Not there yet, but GitHub may still be making it.
		const wait = this.#stillAnswering(note);
		if (wait !== undefined) {
			return err({
				kind: 'ReviewNotPosted',
				pullRequest,
				problem: { kind: 'earlier-post-recent', number: note.number, waitSeconds: wait }
			});
		}
		this.#db.write((q): Result<undefined, ReportError> => {
			forgetPosting(q, id);
			return ok(undefined);
		});
		return ok(undefined);
	}

	/**
	 * Finishes the draft as `finishReview` does, and posts it to the Delve's
	 * pull request as one GitHub review (DESIGN 8.6): published as the kind
	 * chosen, or left a draft on GitHub. Its comments go on their lines where
	 * GitHub shows them, and the rest, with the overall review, in its text
	 * (`core/github/github-review.ts`); when GitHub refuses the lines, it is
	 * posted again with every comment in its text.
	 *
	 * The order keeps it from being lost or posted twice. The draft is checked
	 * as the page showed it, and the pull request is asked whether it is still
	 * open. The review's number is noted as being posted, then it is sent, and
	 * only once GitHub has made it is it recorded, with where it was posted, in
	 * one transaction that empties the draft and forgets the note. When posting
	 * fails, nothing is finished and the draft stays. When it may have reached
	 * GitHub unanswered, or the daemon stopped before recording it, the note
	 * stays, and the next post of that number looks on GitHub for its mark
	 * (`reviewMarker`) first, and records the review found instead of posting.
	 * Only one post or finish of a Delve runs at a time.
	 */
	async postReview(
		id: ReportId,
		seen: RevisionNumber,
		shown: ShownDraft,
		posting: GitHubPosting
	): Promise<Result<JustFinished, ReportError>> {
		if (this.#finishing.has(id)) return this.#db.read((q) => beingFinished(q, id));
		this.#finishing.add(id);
		try {
			const posted = await this.#post(id, seen, shown, posting);
			if (posted.ok) await this.#catchUpThreads(id);
			return posted;
		} finally {
			this.#finishing.delete(id);
		}
	}

	async #post(
		id: ReportId,
		seen: RevisionNumber,
		shown: ShownDraft,
		posting: GitHubPosting
	): Promise<Result<JustFinished, ReportError>> {
		const prepared = await this.#prepareReview(id, seen, shown);
		if (!prepared.ok) return prepared;
		const { found, diff, draft, quoted, threads } = prepared.value;
		const { source } = found.report;
		if (source.kind !== 'github') return err({ kind: 'NotAPullRequest' });
		const pullRequest = source.pullRequest;
		const refused = (problem: ReviewPostProblem): Result<never, ReportError> => {
			if (problem.kind === 'rate-limited') this.#noteRateLimit(problem.limit, this.#clock.now());
			return err({ kind: 'ReviewNotPosted', pullRequest, problem });
		};
		const commit = found.revision.headCommit;
		if (commit === undefined) return refused({ kind: 'no-commit' });
		const limited = await this.#rateLimited(pullRequest.repository.host);
		if (limited !== undefined) return refused({ kind: 'rate-limited', limit: limited });
		const asked = await readPullRequest(this.#github, pullRequest, this.#clock.now());
		if (!asked.read.ok) return refused(problemOf(asked.read.error));
		if (asked.read.value.kind === 'read' && asked.read.value.details.state !== 'open') {
			return refused({ kind: 'closed', merged: asked.read.value.details.state === 'merged' });
		}
		const text = this.#db.read((q) => this.#reviewText(q, found, diff, draft, quoted, threads));
		if (!text.ok) return text;
		const { number } = text.value;
		const noted = this.#db.read((q) => reviewBeingPosted(q, id));
		if (!noted.ok) return noted;
		const earlier = noted.value?.number === number ? noted.value : undefined;
		if (earlier !== undefined) {
			const before = await findReview(
				this.#github,
				pullRequest,
				reviewMarker(id, number, earlier.mark),
				this.#clock.now()
			);
			if (!before.ok) return refused(before.error);
			if (before.value !== undefined) {
				return this.#recordPosted(id, pullRequest, before.value, true);
			}
			// Not there yet, but GitHub may still be making it: posting now could make two.
			const wait = this.#stillAnswering(earlier);
			if (wait !== undefined) {
				return refused({ kind: 'earlier-post-recent', number, waitSeconds: wait });
			}
		}
		// A mark of its own for each review, so it is not known before it is posted; posted
		// again, the same mark, so whichever of the two GitHub made is found by it.
		const mark = earlier?.mark ?? this.#ids.reviewMark();
		const review = (allInText: boolean): GitHubReviewDraft =>
			gitHubReview({
				report: id,
				number,
				diff,
				version: found.revision.number,
				overall: draft.overall.body,
				comments: text.value.comments.filter((r) => r.replyTo === undefined).map((r) => r.comment),
				threads: text.value.threads.filter(touchedByReview),
				allInText,
				mark
			});
		const first = review(false);
		const long = tooLongForGitHub(first);
		if (long !== undefined) return refused({ kind: 'too-long', length: long });
		const edits = new Map(draft.comments.map((c) => [c.id, c.edits]));
		const note = this.#db.write((q): Result<undefined, ReportError> => {
			// Checked again where it is noted: the draft as the page showed it, on its version,
			// and no review finished since the text was made.
			const still = andThen(currentAsSeen(q, id, seen), () =>
				andThen(draftOf(q, id), (draftNow) =>
					andThen(finishable(q, id, draftNow, shown), () =>
						andThen(latestReviewNumber(q, id), (latest) =>
							nextReviewNumber(latest) === number
								? ok(undefined)
								: err<ReportError>({ kind: 'DraftChanged' })
						)
					)
				)
			);
			if (!still.ok) return still;
			notePosting(
				q,
				id,
				{
					number,
					mark,
					revision: found.revision.id,
					text: text.value.text,
					progress: text.value.progress,
					overall: draft.overall.body,
					overallEdits: draft.overall.edits,
					postedAs: postedAs(posting),
					allInText: false,
					inText: first.inText,
					comments: text.value.comments.map((r) => ({
						...r,
						edits: edits.get(r.draft) ?? NO_EDITS
					})),
					resolutions: draft.resolutions
				},
				this.#clock.now()
			);
			return ok(undefined);
		});
		if (!note.ok) return note;
		const sent = await this.#send(id, pullRequest, commit, posting, first, () => review(true));
		if (!sent.ok) {
			if (surelyNotPosted(sent.error)) {
				this.#db.write((q): Result<undefined, ReportError> => {
					forgetPosting(q, id);
					return ok(undefined);
				});
			}
			return refused(sent.error);
		}
		return this.#recordPosted(id, pullRequest, sent.value, false);
	}

	/**
	 * How many more seconds GitHub may still be making the review noted as
	 * being posted, by the service's clock: twice the time a request is given,
	 * from when it was sent, since GitHub can go on to make a review after the
	 * request for it timed out. Undefined once that has passed.
	 */
	#stillAnswering(note: ReviewPostNote): number | undefined {
		const left = 2 * this.#github.seconds * 1000 - timeBetween(note.startedAt, this.#clock.now());
		return left > 0 ? Math.ceil(left / 1000) : undefined;
	}

	/**
	 * Records the review noted as being posted, which GitHub made as `made`,
	 * as the Delve's next review, exactly as it was sent: its text, its
	 * comments and marks, and how many comments went in its text, with what
	 * it is on GitHub taken from GitHub's own answer. What was sent leaves the
	 * draft; a comment added since, or one or an overall review whose words
	 * were changed since, stays in it, and the outcome says so. GitHub has
	 * the review, so it is recorded even when the Delve was updated or closed
	 * while it was being posted: the note holds the version it was on.
	 */
	#recordPosted(
		id: ReportId,
		pullRequest: PullRequestRef,
		made: GitHubReviewFound,
		earlier: boolean
	): Result<JustFinished, ReportError> {
		return this.#db.write((q) =>
			andThen(current(q, id), (): Result<JustFinished, ReportError> =>
				andThen(reviewBeingPosted(q, id), (note): Result<JustFinished, ReportError> => {
					if (note === undefined) {
						return err({
							kind: 'StoredRowInvalid',
							table: 'github_review_posts',
							detail: 'the review being posted was not noted'
						});
					}
					return andThen(draftOf(q, id), (draftNow): Result<JustFinished, ReportError> => {
						const at = this.#clock.now();
						const { number } = note;
						const as = made.postedAs ?? note.postedAs;
						let kept = false;
						insertReview(q, id, number, note.revision, at, note.progress, note.text, note.overall);
						copyNotedReview(q, id, number);
						startThreads(q, id, number);
						// What was sent leaves the draft; a resolution changed since stays.
						const sentResolutions = new Map(note.resolutions.map((r) => [r.thread, r.resolved]));
						for (const r of draftNow.resolutions) {
							if (sentResolutions.get(r.thread) === r.resolved) deleteDraftResolution(q, r.thread);
							else kept = true;
						}
						insertDelivery(q, id, number, made.id, {
							postedAs: as,
							address: gitHubReviewAddress(pullRequest, made.id, as === 'draft'),
							inText: note.inText,
							at
						});
						forgetPosting(q, id);
						const sent = new Map(note.comments.map((c) => [c.draft, c.edits]));
						for (const comment of draftNow.comments) {
							const edits = sent.get(comment.id);
							if (edits === comment.edits) {
								deleteDraftComment(q, comment.id);
								continue;
							}
							kept = true;
							// Its words were changed since they were sent: those stay, as a new comment.
							if (edits !== undefined) renumberDraftComment(q, comment.id);
						}
						if (draftNow.overall.edits === note.overallEdits) {
							if (note.overall !== '') writeDraftSummary(q, id, '', at);
						} else if (isWritten(draftNow.overall.body)) kept = true;
						touchReport(q, id, at);
						return andThen(reviewOf(q, id, number), (finished) =>
							finished === undefined
								? err({ kind: 'ReviewNotFound', number })
								: ok({ ...finished, earlier: earlier ? { draftKept: kept } : undefined })
						);
					});
				})
			)
		);
	}

	/**
	 * Sends the review to GitHub, its comments on their lines, and again with
	 * every comment in its text when GitHub refuses the lines, noting first
	 * that the review sent then has them all in its text.
	 */
	async #send(
		id: ReportId,
		pullRequest: PullRequestRef,
		commit: CommitId,
		posting: GitHubPosting,
		first: GitHubReviewDraft,
		allInText: () => GitHubReviewDraft
	): Promise<Result<GitHubReviewFound, ReviewPostProblem>> {
		const kind = posting.draft ? undefined : posting.kind;
		const sent = await postReview(
			this.#github,
			pullRequest,
			{ commit, kind, body: first.body, comments: first.comments },
			this.#clock.now()
		);
		if (sent.ok) return sent;
		if (sent.error.kind !== 'lines-refused') return sent;
		// No comment was on its lines: GitHub's complaint was about something else.
		if (first.comments.length === 0) return err({ kind: 'refused', allInText: false });
		const again = allInText();
		const long = tooLongForGitHub(again);
		if (long !== undefined) return err({ kind: 'too-long', length: long });
		this.#db.write((q): Result<undefined, ReportError> => {
			noteAllInText(q, id, again.inText);
			return ok(undefined);
		});
		const resent = await postReview(
			this.#github,
			pullRequest,
			{ commit, kind, body: again.body, comments: [] },
			this.#clock.now()
		);
		if (resent.ok || resent.error.kind !== 'lines-refused') return resent;
		return err({ kind: 'refused', allInText: true });
	}

	/**
	 * The Delve's history (DESIGN 6.4): every version, with when it arrived and
	 * what its update did, every finished review with its delivery log, and its
	 * threads with where each stands in the current version, by what is stored.
	 */
	history(id: ReportId): Result<DelveHistory, ReportError> {
		return this.#db.read((q) =>
			andThen(current(q, id), ({ report, revision }) =>
				andThen(revisionsOf(q, id), (revisions) =>
					andThen(reviewsOf(q, id), (reviews) =>
						andThen(threadsOf(q, id), (stored) => {
							const versions: TimelineVersion[] = [];
							for (const r of revisions) {
								const update = revisionUpdateFor(q, r.id);
								if (!update.ok) return update;
								versions.push({ number: r.number, arrivedAt: r.takenAt, update: update.value });
							}
							return ok({
								summary: summaryOf(report, revision),
								versions,
								reviews,
								threads: stored.map((t): ThreadToday => {
									const start = t.messages[0];
									return {
										id: t.id,
										kind: start?.kind ?? 'comment',
										messages: t.messages,
										resolutions: t.resolutions,
										status: threadStatus(
											t.messages,
											t.resolutions,
											t.places.filter((p) => p.version <= revision.number),
											revision.number
										)
									};
								})
							});
						})
					)
				)
			)
		);
	}

	/**
	 * Notes that a finished review was handed over once more (DESIGN 6.3's
	 * delivery log): copied from its page, or read by an agent. Nothing for a
	 * review the Delve does not have.
	 */
	noteHandover(
		id: ReportId,
		number: ReviewNumber,
		destination: 'clipboard' | 'agent'
	): Result<void, ReportError> {
		return this.#db.write((q) =>
			andThen(current(q, id), () => {
				noteHandover(q, id, number, destination, this.#clock.now());
				return ok(undefined);
			})
		);
	}

	/** The report's finished reviews, oldest first. */
	reviews(id: ReportId): Result<readonly FinishedReview[], ReportError> {
		return this.#db.read((q) => andThen(current(q, id), () => reviewsOf(q, id)));
	}

	/**
	 * One finished review of the report, by number, or its latest; undefined
	 * when it has none yet. A draft is never returned.
	 */
	review(id: ReportId, number?: ReviewNumber): Result<FinishedReview | undefined, ReportError> {
		return this.#db.read((q) =>
			andThen(current(q, id), () =>
				andThen(
					reviewOf(q, id, number),
					(review): Result<FinishedReview | undefined, ReportError> =>
						review === undefined && number !== undefined
							? err({ kind: 'ReviewNotFound', number })
							: ok(review)
				)
			)
		);
	}

	/**
	 * The draft, on the version the page saw, with the code each comment is on.
	 * Given the comments a page showed, only when it may be finished as shown.
	 */
	async #prepareReview(
		id: ReportId,
		seen: RevisionNumber,
		shown?: ShownDraft
	): Promise<Result<PreparedReview, ReportError>> {
		const read = this.#db.read((q): Result<{ found: Current; draft: Draft }, ReportError> =>
			andThen(currentAsSeen(q, id, seen), (found) =>
				andThen(draftOf(q, id), (draft): Result<{ found: Current; draft: Draft }, ReportError> => {
					if (shown === undefined) {
						return anythingToFinish(draft)
							? ok({ found, draft })
							: err({ kind: 'NothingToFinish' });
					}
					return andThen(finishable(q, id, draft, shown), () => ok({ found, draft }));
				})
			)
		);
		if (!read.ok) return read;
		const { found, draft } = read.value;
		const content = await this.#contentOf(found.report, found.revision);
		if (!content.ok) return content;
		const quoted: (readonly LineText[])[] = [];
		for (const comment of draft.comments) {
			// A flag quotes no code: it names its lines; a reply is on its thread's.
			if (comment.kind === 'flag' || comment.replyTo !== undefined) {
				quoted.push([]);
				continue;
			}
			const { side, path, first, last } = comment.anchor;
			const upTo = lineNumberOf(Math.min(last, first + MAX_QUOTED_LINES - 1));
			const lines = await this.#readLinesAt(id, comment.version, side, path, first, upTo);
			if (!lines.ok) return lines;
			quoted.push(lines.value.lines.map((l) => l.text));
		}
		await this.#catchUpThreads(id);
		const threads = this.#threadsNow(id);
		if (!threads.ok) return threads;
		return ok({
			found: { report: found.report, revision: content.value.revision },
			diff: content.value.diff,
			draft,
			quoted,
			threads: threads.value
		});
	}

	/**
	 * The text of the next review, from the draft and the revision's sorting and
	 * marks as the database holds them now, read in the caller's transaction.
	 */
	#reviewText(
		q: Queries,
		found: Current,
		diff: Diff,
		draft: Draft,
		quoted: readonly (readonly LineText[])[],
		threads: readonly EarlierThread[]
	): Result<ReviewText, ReportError> {
		const { report, revision } = found;
		return andThen(latestReviewNumber(q, report.id), (latest) =>
			andThen(stateOf(q, revision, diff), ({ state, marks }) =>
				andThen(sectionsOf(q, revision.id), (sections): Result<ReviewText, ReportError> => {
					const number = nextReviewNumber(latest);
					const progress = unitProgressOf(
						reviewProgress(
							diff,
							state,
							marks,
							'sections',
							sections.map((s) => s.id)
						)
					);
					const handed = exportedThreads(threads, draft, (t) => t.quoted);
					return andThen(frozenComments(q, report.id, draft.comments, quoted), (rows) =>
						ok({
							number,
							progress,
							comments: rows,
							threads: handed,
							text: renderReviewExport({
								number,
								report: report.id,
								title: reportTitle(report.source),
								repository: repositoryLabel(report.repositoryPath),
								version: revision.number,
								headCommit: revision.headCommit,
								overall: draft.overall.body,
								comments: rows.filter((r) => r.replyTo === undefined).map((r) => r.comment),
								threads: handed
							})
						})
					);
				})
			)
		);
	}

	/**
	 * The colours of lines of the file at `path` in the revision numbered
	 * `version`, by language (DESIGN 8.3): for each side, the lines asked for,
	 * coloured as part of the whole file, or why that side is shown plain. Each
	 * side is read at its own path, so a renamed or copied file's old side is
	 * its old file, in that file's language. A side the file does not have, or
	 * that no line was asked of, is undefined; a path not in the diff is
	 * `FileNotInDiff` unless the caller asks for the exact path on both sides.
	 * In the changes since `since` (DESIGN 6.5), the old side is the file's
	 * earlier code, the comparison's old tree, coloured from its blob, which is
	 * written again when collection took it (`#earlierBlob`).
	 * With `apart`, `path` is a file's path in the changes since, as for one
	 * they show apart that the diff may not have, and both sides are coloured
	 * from their blobs in them.
	 */
	async readColours(
		id: ReportId,
		version: RevisionNumber,
		path: RepoPath,
		wanted: Readonly<Record<Side, readonly LineSpan[]>>,
		exact = false,
		since?: SinceStart,
		apart = false
	): Promise<Result<PartColours, ReportError>> {
		if (since !== undefined && apart)
			return this.#sinceFileColours(id, version, since, path, wanted);
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const inDiff = diff.byPath.get(path);
		if (!exact && inDiff === undefined) return err({ kind: 'FileNotInDiff', path });
		const earlier = async (): Promise<Result<SideColours | undefined, ReportError>> => {
			if (since === undefined || wanted.old.length === 0) return ok(undefined);
			const compared = await this.#compare(id, version, since);
			if (!compared.ok) return compared;
			const file = compared.value.files.find((f) => f.inDiff === path && f.kind !== 'base-only');
			if (file === undefined) return ok(undefined);
			return this.#earlierColours(id, version, since, compared.value, file, wanted.old);
		};
		const side = async (which: Side): Promise<Result<SideColours | undefined, ReportError>> => {
			if (which === 'old' && since !== undefined) return earlier();
			const spans = wanted[which];
			const at = exact ? path : inDiff?.file[which]?.path;
			if (spans.length === 0 || at === undefined) return ok(undefined);
			// A file too large to colour is left plain from its size alone, before any of it is read.
			const file = await readSnapshotFileWithin(snapshot, which, at, MOST_BYTES_TO_COLOUR);
			if (!file.ok) {
				const { kind } = file.error;
				if (kind === 'FileTooLarge') return ok({ kind: 'plain', reason: 'large' });
				if (kind === 'PathNotFound') return ok(undefined);
				// Asked by its exact path, a folder or a submodule has nothing to colour.
				if (exact && (kind === 'PathIsDirectory' || kind === 'PathIsSubmodule'))
					return ok(undefined);
				return err(file.error);
			}
			if (exact && file.value.kind === 'symlink') return ok(undefined);
			if (file.value.binary) return ok({ kind: 'plain', reason: 'binary' });
			const lines = linesOf(file.value.bytes);
			const colours = await this.#colours.colours(
				file.value.blob,
				languageOf(at, lines[0]),
				file.value.size,
				lines
			);
			return ok(pickColours(colours, spans));
		};
		const old = await side('old');
		if (!old.ok) return old;
		const now = await side('new');
		if (!now.ok) return now;
		return ok({ old: old.value, new: now.value });
	}

	/**
	 * The colours of lines of both sides of a file of the changes since, by its
	 * path in them (`readColours` with `apart`), each side coloured from its
	 * blob in them, the earlier side's written again when collection took it,
	 * as a merged tree's may be (`#earlierBlob`).
	 */
	async #sinceFileColours(
		id: ReportId,
		version: RevisionNumber,
		since: SinceStart,
		path: RepoPath,
		wanted: Readonly<Record<Side, readonly LineSpan[]>>
	): Promise<Result<PartColours, ReportError>> {
		const compared = await this.#compare(id, version, since);
		if (!compared.ok) return compared;
		const file = compared.value.files.find((f) => f.change.path === path);
		if (file === undefined) {
			return err({ kind: 'FileNotChangedSince', path, from: compared.value.since.from });
		}
		const side = async (which: Side): Promise<Result<SideColours | undefined, ReportError>> => {
			const there = file.change[which];
			const spans = wanted[which];
			if (there === undefined || spans.length === 0 || file.change.content.kind === 'submodule')
				return ok(undefined);
			if (which === 'old')
				return this.#earlierColours(id, version, since, compared.value, file, spans);
			return this.#blobColours(compared.value.current, there, spans);
		};
		const old = await side('old');
		if (!old.ok) return old;
		const now = await side('new');
		if (!now.ok) return now;
		return ok({ old: old.value, new: now.value });
	}

	/**
	 * The colours of lines of one side of a file, from its blob in `snapshot`'s
	 * store, in the language of the path it has there; undefined when the
	 * store no longer has the blob.
	 */
	async #blobColours(
		snapshot: Snapshot,
		there: FileVersion,
		spans: readonly LineSpan[]
	): Promise<Result<SideColours | undefined, ReportError>> {
		// A file too large to colour is left plain from its size alone, before any of it is read.
		const read = await readBlobWithin(snapshot, there.blob, MOST_BYTES_TO_COLOUR);
		if (!read.ok) return read;
		if (read.value.kind === 'missing') return ok(undefined);
		return this.#colourBlob(there, read.value, spans);
	}

	/**
	 * The colours of lines of the earlier side of a file of the changes since,
	 * read through `#earlierBlob`, so a merged tree's blob that collection took
	 * is written again; undefined only when even that cannot have it.
	 */
	async #earlierColours(
		id: ReportId,
		version: RevisionNumber,
		since: SinceStart,
		compared: Comparison,
		file: SinceFile,
		spans: readonly LineSpan[]
	): Promise<Result<SideColours | undefined, ReportError>> {
		const before = file.change.old;
		// A submodule's blob is a commit the store never has, and nothing to colour.
		if (before === undefined || file.change.content.kind === 'submodule') return ok(undefined);
		const read = await this.#earlierBlob(
			id,
			version,
			since,
			compared,
			file,
			async (snapshot, blob) => {
				// A file too large to colour is left plain from its size alone, before any of it is read.
				const found = await readBlobWithin(snapshot, blob, MOST_BYTES_TO_COLOUR);
				if (!found.ok) return found;
				return ok(found.value.kind === 'missing' ? undefined : found.value);
			}
		);
		if (!read.ok) return read.error.kind === 'EarlierFileGone' ? ok(undefined) : read;
		return this.#colourBlob(before, read.value, spans);
	}

	/** The colours of lines of a blob read within the most a file may be and still be coloured. */
	async #colourBlob(
		there: FileVersion,
		read:
			| { readonly kind: 'read'; readonly bytes: Uint8Array; readonly size: ByteSize }
			| { readonly kind: 'large' },
		spans: readonly LineSpan[]
	): Promise<Result<SideColours, ReportError>> {
		if (read.kind === 'large') return ok({ kind: 'plain', reason: 'large' });
		if (looksBinary(read.bytes)) return ok({ kind: 'plain', reason: 'binary' });
		const lines = linesOf(read.bytes);
		const colours = await this.#colours.colours(
			there.blob,
			languageOf(there.path, lines[0]),
			read.size,
			lines
		);
		return ok(pickColours(colours, spans));
	}

	/**
	 * How the person likes diffs shown. A setting that cannot be read is logged
	 * once and has its default, the others kept, so a damaged row never stands
	 * between the person and their diffs; changing the setting stores it again.
	 * A setting only a newer diff delver knows is passed over.
	 */
	settings(): ViewSettings {
		const read = this.#db.read((q) => ok(readSettings(q)));
		if (!read.ok) {
			this.#logOnce(`Could not read the settings: ${JSON.stringify(read.error)}`);
			return DEFAULT_SETTINGS;
		}
		for (const problem of read.value.unreadable)
			this.#logOnce(`Could not read a setting: ${JSON.stringify(problem)}`);
		return read.value.settings;
	}

	/** Changes one setting, and gives the settings as they now are. */
	changeSetting(change: SettingChange): Result<ViewSettings, ReportError> {
		const written = this.#db.write((q): Result<void, ReportError> => {
			writeSetting(q, change);
			return ok(undefined);
		});
		if (!written.ok) return written;
		return ok(this.settings());
	}

	/** Closes a report at the reviewer's request. Closing a closed report changes nothing. */
	closeReport(id: ReportId): Result<ReportSummary, ReportError> {
		const closed = this.#db.write((q) =>
			andThen(current(q, id), ({ report, revision }): Result<ReportSummary, ReportError> => {
				if (report.state.kind === 'closed') return ok(summaryOf(report, revision));
				const state: ReportState = { kind: 'closed', reason: 'reviewer' };
				const now = this.#clock.now();
				setReportState(q, id, state, now);
				return ok(summaryOf({ ...report, state, lastActivityAt: now }, revision));
			})
		);
		// A closed report is not followed, so a snapshot kept for its update is not needed.
		if (closed.ok) void this.#forget(id);
		return closed;
	}

	/** Reopens a closed report, unless another report of its source is open. */
	reopenReport(id: ReportId): Result<ReportSummary, ReportError> {
		return this.#db.write((q) =>
			andThen(current(q, id), ({ report, revision }) => {
				if (report.state.kind === 'open') return ok(summaryOf(report, revision));
				return andThen(
					openReportFor(q, report.identity),
					(other): Result<ReportSummary, ReportError> => {
						if (other !== undefined)
							return err({ kind: 'AnotherReportOpen', report: id, open: other.id });
						const state: ReportState = { kind: 'open' };
						const now = this.#clock.now();
						setReportState(q, id, state, now);
						return ok(summaryOf({ ...report, state, lastActivityAt: now }, revision));
					}
				);
			})
		);
	}

	/**
	 * Deletes a report: its rows, then its snapshots from the store, then lets
	 * the store collect what nothing else uses (DESIGN 3.2). A damaged report
	 * can be deleted too; it needs only its id to be readable.
	 */
	async deleteReport(id: ReportId): Promise<Result<Deleted, ReportError>> {
		let stores: readonly StoreId[] = [];
		let pullRequest: PullRequestRef | undefined;
		const removed = this.#db.write((q): Result<readonly StoredSnapshot[], ReportError> => {
			if (!reportExists(q, id)) return err({ kind: 'ReportNotFound', report: id });
			// A damaged report's source cannot be read: its downloads are left to tidying.
			const report = reportById(q, id);
			if (report.ok && report.value?.source.kind === 'github') {
				pullRequest = report.value.source.pullRequest;
			}
			const snapshots = snapshotsOfReport(q, id);
			stores = [...new Set(snapshots.map((s) => s.store))];
			deleteReportRow(q, id);
			return ok(snapshots.filter((s) => !snapshotInUse(q, s)));
		});
		if (!removed.ok) return removed;
		await this.#forget(id);
		// A pull request's downloads go with its Delve, collected with its
		// snapshots; only its own, since another pull request's may be a moment
		// old, for a Delve not recorded yet, and tidying sees to the rest.
		const key = pullRequest === undefined ? undefined : fetchKey(pullRequest);
		for (const storeId of key === undefined ? [] : stores) {
			const store = await openStore(this.#dataDirectory, storeId);
			if (store.ok) await forgetPullRequestFetches(store.value, (kept) => kept.key === key);
		}
		const removedSnapshots = await this.#removeSnapshots(removed.value);
		// What the other Delves of its stores share with it is theirs alone now.
		for (const store of stores) this.#disk.storeChanged(store);
		// The collection just made kept what was written within the grace
		// period, so its stores are collected again once that has passed.
		const freedBy = this.#clock.now() + GRACE_PERIOD + COLLECT_FREED_MARGIN_MS;
		for (const store of stores) this.#collectAfter.set(store, freedBy);
		return ok(removedSnapshots);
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
		const found = this.#db.read((q) => current(q, id));
		if (!found.ok) return found;
		const { report, revision } = found.value;
		// A page showing an older revision must say so before anything else.
		if (seen !== undefined && seen !== revision.number) {
			return ok({ kind: 'updated', revision: revision.number });
		}
		if (report.state.kind === 'closed') return ok({ kind: 'report-closed' });
		// Several pages, or one that got the focus and became visible at once, share one look.
		const key = `${report.id}/${revision.id}`;
		const under = this.#checking.get(key);
		if (under !== undefined) return under;
		const checking = (async (): Promise<Result<SourceCheck, ReportError>> => {
			const repo = await this.#repositoryOf(report);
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
		const found = this.#db.read((q) => currentOpen(q, id));
		if (!found.ok) return found;
		const repo = await this.#repositoryOf(found.value.report);
		if (!repo.ok) return repo;
		return this.#update(id, repo.value);
	}

	/**
	 * Removes snapshots no revision refers to that have gone unreferenced for
	 * longer than the store's grace period, such as one a crash left between
	 * taking a snapshot and recording its revision, then collects the store.
	 * Never one this service holds (`#held`): the snapshot a check keeps for the
	 * next update, or one an open, a check or an update is using. The daemon
	 * calls this now and then; it returns what it removed.
	 */
	async removeUnusedSnapshots(): Promise<Result<readonly StoredSnapshot[], ReportError>> {
		const stores = await listStores(this.#dataDirectory);
		if (!stores.ok) return stores;
		const removed: StoredSnapshot[] = [];
		for (const store of stores.value) {
			const listed = await listSnapshots(store);
			if (!listed.ok) return listed;
			const now = this.#clock.now();
			const due = this.#db.write((q) =>
				andThen(snapshotsInUse(q), (inUse): Result<readonly SnapshotId[], ReportError> => {
					const used = new Set(inUse.filter((s) => s.store === store.id).map((s) => s.snapshot));
					for (const id of listed.value.map((s) => s.id)) {
						if (this.#held.has(heldKey(store.id, id))) used.add(id);
					}
					const present = new Set(listed.value.map((s) => s.id));
					for (const id of present) if (!used.has(id)) noticeSnapshot(q, store.id, id, now);
					return andThen(sightingsIn(q, store.id), (sightings) => {
						const old: SnapshotId[] = [];
						for (const sighting of sightings) {
							if (!present.has(sighting.snapshot) || used.has(sighting.snapshot)) {
								forgetSnapshot(q, store.id, sighting.snapshot);
							} else if (timeBetween(sighting.firstSeenAt, now) > GRACE_PERIOD) {
								old.push(sighting.snapshot);
							}
						}
						return ok(old);
					});
				})
			);
			if (!due.ok) return due;
			for (const snapshot of due.value) {
				const deleted = await deleteSnapshot(store, snapshot);
				if (!deleted.ok && deleted.error.kind !== 'SnapshotNotFound') return deleted;
				const forgotten = this.#db.write((q) => {
					forgetSnapshot(q, store.id, snapshot);
					return ok(undefined);
				});
				if (!forgotten.ok) return forgotten;
				removed.push({ store: store.id, snapshot });
			}
			if (due.value.length > 0) {
				const collected = await this.#collect(store);
				if (!collected.ok) return collected;
			}
		}
		return ok(removed);
	}

	/**
	 * What diff delver takes on disk (DESIGN 9.1): the database's size, and
	 * each store's with its Delves, by what each would free, all as last
	 * measured, from the database alone, so it never waits for a store. A
	 * Delve that cannot be read is left out; the list of Delves shows it.
	 */
	storage(): Result<Storage, ReportError> {
		const listed = this.list();
		if (!listed.ok) return listed;
		const found = this.#db.read((q) =>
			ok({
				sizes: everyDelveSize(q),
				stores: everyStoreSize(q),
				database: databaseSizeOf(q),
				storeOf: new Map(
					everyReport(q).flatMap((row) => (row.ok ? [[row.value.id, row.value.store]] : []))
				)
			})
		);
		if (!found.ok) return found;
		const { sizes, stores, database, storeOf } = found.value;
		const measured = new Map(stores.map((s) => [s.store, s]));
		const ids = [...new Set([...stores.map((s) => s.store), ...storeOf.values()])];
		const shown = ids.map((id): StoreStorage => {
			const delves = listed.value
				.flatMap((r) => (r.kind === 'report' && storeOf.get(r.id) === id ? [r] : []))
				.map((summary): StoredDelve => {
					const own = sizes.filter((s) => s.report === summary.id && s.store === id);
					return {
						summary,
						usage: own.length === 0 ? undefined : totalDiskUsage(own.map((s) => s.usage))
					};
				})
				.toSorted((a, b) => (b.usage?.own ?? -1) - (a.usage?.own ?? -1));
			const size = measured.get(id);
			return {
				store: id,
				repository: delves[0]?.summary.repository ?? storeName(size?.repository),
				size: size === undefined ? undefined : { onDisk: size.onDisk, measuredAt: size.measuredAt },
				delves
			};
		});
		return ok({
			database,
			stores: shown.toSorted((a, b) => (b.size?.onDisk ?? -1) - (a.size?.onDisk ?? -1))
		});
	}

	/**
	 * Measures what each Delve takes on disk (DESIGN 9.1) in every store a
	 * snapshot was added to or removed from since it last did, and, the first
	 * time, in every store with a Delve not measured yet; one store at a time,
	 * stopping before the next once `stop` fires. The daemon calls it in the
	 * background; nothing waits for it, and until a Delve is measured the list
	 * says nothing of its size. Returns the stores it measured.
	 */
	measureDiskUsage(stop?: AbortSignal): Promise<readonly StoreId[]> {
		return this.#disk.measure(stop);
	}

	/**
	 * Tidies the stores now and then (DESIGN 9.1): removes the snapshots nothing
	 * refers to (`removeUnusedSnapshots`), and collects every store this service
	 * discarded a snapshot from since the last tidy, such as one a check for
	 * changes took and did not need, so their objects do not pile up until the
	 * daemon next starts. The daemon calls it from time to time; it returns the
	 * stores it collected.
	 */
	async tidyStores(): Promise<Result<readonly StoreId[], ReportError>> {
		const removed = await this.removeUnusedSnapshots();
		if (!removed.ok) return removed;
		const collected = new Set(removed.value.map((r) => r.store));
		// Downloads kept for a pull request that has no Delve, such as one whose
		// opening failed after its fetch, and those a stopped move left half kept,
		// once a fetch under way cannot be adding one.
		const stores = await listStores(this.#dataDirectory);
		if (!stores.ok) return stores;
		const before = Date.now() - GRACE_PERIOD;
		for (const store of stores.value) {
			const live = new Set(this.#pullRequestsIn(store.id).map(fetchKey));
			const stray = (kept: KeptFetch): boolean => !live.has(kept.key) && kept.writtenAt < before;
			// A download under way that a stopped daemon left, in a folder of its own.
			await removeStaleFolders(store.dir, 'diff-delver-incoming-');
			// The half kept first, while their `.keep` files still name their packs.
			await removeHalfKeptFetches(store, before);
			if ((await forgetPullRequestFetches(store, stray)) > 0) this.#discarded.add(store.id);
		}
		// Taken now: a snapshot discarded while this runs is collected next time.
		const due = [...this.#discarded].filter((id) => !collected.has(id));
		this.#discarded.clear();
		for (const [i, id] of due.entries()) {
			const store = await openStore(this.#dataDirectory, id);
			const done = store.ok
				? await this.#collect(store.value)
				: store.error.kind === 'StoreNotFound'
					? ok(undefined)
					: store;
			if (!done.ok) {
				for (const left of due.slice(i)) this.#discarded.add(left);
				return done;
			}
			if (store.ok) collected.add(id);
		}
		return ok([...collected]);
	}

	/**
	 * Collects the stores Delves were deleted from once the store's grace
	 * period has passed since, by the service's clock, so that the objects the
	 * collection at deleting kept, as git keeps anything younger than that,
	 * are freed then, and "frees it within about an hour" is true. The daemon calls
	 * it from its repeating check; it returns the stores it collected. A store
	 * that could not be collected is tried again next time.
	 */
	async collectFreedStores(): Promise<Result<readonly StoreId[], ReportError>> {
		const now = this.#clock.now();
		const due = [...this.#collectAfter].filter(([, at]) => at <= now).map(([id]) => id);
		const collected: StoreId[] = [];
		for (const id of due) {
			this.#collectAfter.delete(id);
			const store = await openStore(this.#dataDirectory, id);
			if (!store.ok && store.error.kind === 'StoreNotFound') continue;
			const done = store.ok ? await this.#collect(store.value) : store;
			if (!done.ok) {
				// Tried again once the grace period has passed, not every few seconds.
				this.#collectAfter.set(id, now + GRACE_PERIOD);
				return done;
			}
			collected.push(id);
		}
		return ok(collected);
	}

	/**
	 * Queues for `collectFreedStores` every store a collection may have left
	 * something young in, so a Delve deleted just before the daemon last
	 * stopped is still freed within about an hour: those whose newest pack
	 * was written within the grace period, by the files' own times, each
	 * collected once that has passed. The daemon calls it once it is serving.
	 */
	async queueRecentlyPackedStores(): Promise<readonly StoreId[]> {
		const realNow = Date.now();
		const recent = await storesPackedSince(this.#dataDirectory, realNow - GRACE_PERIOD);
		const now = this.#clock.now();
		for (const [store, writtenAt] of recent) {
			const after = now + (writtenAt + GRACE_PERIOD - realNow) + COLLECT_FREED_MARGIN_MS;
			this.#collectAfter.set(store, Math.max(this.#collectAfter.get(store) ?? 0, after));
		}
		return [...recent.keys()];
	}

	// --- Inside -------------------------------------------------------------------

	/**
	 * Collects the store (`collectGarbage`), which changes its size on disk, so
	 * its figures are measured again.
	 */
	async #collect(store: Store): Promise<Result<void, StoreError>> {
		const collected = await collectGarbage(store);
		this.#disk.storeChanged(store.id);
		return collected;
	}

	/**
	 * The pull requests of the Delves whose snapshots are in `store`, whose
	 * downloads it keeps. One that cannot be read is left out, so its
	 * downloads may be forgotten, which costs only a longer download.
	 */
	#pullRequestsIn(store: StoreId): readonly PullRequestRef[] {
		const found = this.#db.read((q) =>
			ok(
				everyReport(q).flatMap((row) =>
					row.ok && row.value.store === store && row.value.source.kind === 'github'
						? [row.value.source.pullRequest]
						: []
				)
			)
		);
		return found.ok ? found.value : [];
	}

	/** Deletes a snapshot no revision will use, noting its store for the next tidy. */
	async #discard(store: Snapshot['store'], id: SnapshotId): Promise<void> {
		this.#discarded.add(store.id);
		await deleteSnapshot(store, id);
		this.#held.delete(heldKey(store.id, id));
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
			const details = await this.#pullRequestDetails(spec.pullRequest, 'just-asked');
			if (!details.ok) return details;
			into = store;
			take = (id) =>
				snapshotPullRequest(this.#dataDirectory, repo, store, details.value, this.#github, id);
		} else {
			take = (id) => snapshotGitSource(this.#dataDirectory, repo, spec, id);
		}
		const id = this.#ids.snapshotId();
		this.#held.add(heldKey(into, id));
		const taken = await take(id);
		if (!taken.ok) this.#held.delete(heldKey(into, id));
		return taken;
	}

	/**
	 * What GitHub says of a pull request, asked as `asking` says (see
	 * `GitHubAsking`), with the tag of its last answer so that an unchanged
	 * pull request costs a signed-in person nothing. A refusal is kept too: one
	 * for too many requests until GitHub said to try again, for every caller
	 * and every pull request of its host, while the person is signed in or out
	 * as they were when it was refused (`#rateLimited`); any other for
	 * `PULL_REQUEST_CHECK_EVERY_MS`, for a page's checks of this pull request only.
	 */
	async #pullRequestDetails(
		ref: PullRequestRef,
		asking: GitHubAsking
	): Promise<Result<PullRequestDetails, ReportError>> {
		const key = pullRequestIdentityParts(ref).join('/');
		const now = this.#clock.now();
		const kept = this.#pullRequests.get(key);
		if (asking === 'just-asked' && kept !== undefined) return ok(kept.details);
		if (asking === 'check' && kept !== undefined && now - kept.at < checkEvery(kept.signedIn)) {
			return ok(kept.details);
		}
		const limited = await this.#rateLimited(ref.repository.host);
		if (limited !== undefined) return err(limited);
		const refused = this.#pullRequestRefusals.get(key);
		if (
			asking === 'check' &&
			refused !== undefined &&
			timeBetween(refused.at, now) < refused.wait
		) {
			return err(refused.error);
		}
		const { signedIn, read } = await readPullRequest(this.#github, ref, now, kept?.etag);
		if (!read.ok) {
			const { error } = read;
			if (error.kind === 'GitHubRateLimited') this.#noteRateLimit(error, now);
			else
				this.#pullRequestRefusals.set(key, { error, at: now, wait: PULL_REQUEST_CHECK_EVERY_MS });
			return read;
		}
		this.#pullRequestRefusals.delete(key);
		if (read.value.kind === 'not-modified') {
			if (kept === undefined) {
				return err({ kind: 'GitHubAnswerUnreadable', host: ref.repository.host, status: 304 });
			}
			this.#pullRequests.set(key, { ...kept, at: now, signedIn });
			return ok(kept.details);
		}
		const { details, etag } = read.value;
		this.#pullRequests.set(key, { at: now, details, etag, signedIn });
		return ok(details);
	}

	/**
	 * GitHub's refusal for too many requests to `host` that still stands for
	 * the person as they are now, signed in or out, with how long is left; or
	 * undefined, when GitHub may be asked. Whether they are signed in is asked
	 * only while a refusal stands, so that signing in, or out, asks GitHub
	 * again at once.
	 */
	async #rateLimited(host: GitHubHost): Promise<GitHubRateLimited | undefined> {
		const now = this.#clock.now();
		let standing = false;
		for (const signedIn of [false, true]) {
			const key = rateLimitKey(host, signedIn);
			const limit = this.#rateLimits.get(key);
			if (limit === undefined) continue;
			if (timeBetween(limit.at, now) < limit.wait) standing = true;
			else this.#rateLimits.delete(key);
		}
		if (!standing) return undefined;
		const signedIn = (await this.#github.token(host)) !== undefined;
		const limit = this.#rateLimits.get(rateLimitKey(host, signedIn));
		if (limit === undefined) return undefined;
		const left = limit.wait - timeBetween(limit.at, now);
		return { ...limit.error, waitSeconds: Math.ceil(left / 1000) };
	}

	/** Keeps a refusal for too many requests until GitHub said to try again, or a minute. */
	#noteRateLimit(error: GitHubApiError, now: Timestamp): void {
		if (error.kind !== 'GitHubRateLimited') return;
		this.#rateLimits.set(rateLimitKey(error.host, error.signedIn), {
			error,
			at: now,
			wait: (error.waitSeconds ?? RATE_LIMIT_WAIT_SECONDS) * 1000
		});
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
		const kept = this.#pullRequests.get(pullRequestIdentityParts(spec.pullRequest).join('/'));
		return {
			kind: 'github',
			pullRequest: spec.pullRequest,
			title: kept?.details.title ?? pullRequestTitleOf(''),
			description: kept?.details.description
		};
	}

	/**
	 * A look at the report's source before any snapshot: its fingerprint now,
	 * or, for a pull request that has been merged or closed, that nothing is
	 * left. A pull request is asked of GitHub as `asking` says; a new title or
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
		const details = await this.#pullRequestDetails(source.pullRequest, asking);
		if (!details.ok) return details;
		const { title, description, state } = details.value;
		if (title !== source.title || description !== source.description) {
			const kept = this.#db.write((q) => {
				writePullRequestText(q, report.id, { title, description });
				return ok(undefined);
			});
			if (!kept.ok) return kept;
		}
		if (state !== 'open')
			return ok({ kind: 'nothing-left', ...pullRequestNothingLeft(source.pullRequest, state) });
		return ok({ kind: 'fingerprint', fingerprint: pullRequestFingerprint(details.value) });
	}

	#logOnce(line: string): void {
		if (this.#logged.has(line)) return;
		this.#logged.add(line);
		this.#log(line);
	}

	async #openIn(
		repo: LocalRepository,
		spec: SourceSpec
	): Promise<Result<OpenOutcome, ReportError>> {
		const identity =
			spec.kind === 'pull-request'
				? pullRequestReportIdentity(spec.pullRequest)
				: gitReportIdentity({ store: repo.storeId, spec, worktree: worktreeOf(repo) });
		const existing = this.#db.read((q) =>
			andThen(openReportFor(q, identity), (report) =>
				report === undefined ? ok(undefined) : current(q, report.id)
			)
		);
		if (!existing.ok) return existing;
		if (existing.value === undefined) return this.#create(repo, spec, identity, undefined);
		const { report, revision } = existing.value;
		const readable = await this.#snapshotOf(report, revision);
		if (readable.ok) {
			if (report.source.kind === 'git') return this.#resume(existing.value, repo);
			const own = await this.#pullRequestRepository(report, repo);
			return own.ok ? this.#resume(own.value.found ?? existing.value, own.value.repo) : own;
		}
		if (readable.error.kind !== 'SnapshotGone') return readable;
		// Its snapshot is gone, so it can never be shown: close it and start again.
		const closed = this.#db.write((q) => {
			setReportState(q, report.id, { kind: 'closed', reason: 'snapshot-gone' }, this.#clock.now());
			return ok(undefined);
		});
		if (!closed.ok) return closed;
		await this.#forget(report.id);
		return this.#create(repo, spec, identity, report.id);
	}

	/** The revision's snapshot, or `SnapshotGone` when its store or snapshot is no longer there. */
	async #snapshotOf(report: Report, revision: Revision): Promise<Result<Snapshot, ReportError>> {
		const snapshot = await openSnapshotRef(this.#dataDirectory, {
			store: revision.store,
			snapshot: revision.snapshot
		});
		if (snapshot.ok) return snapshot;
		const missing =
			snapshot.error.kind === 'StoreNotFound' || snapshot.error.kind === 'SnapshotNotFound';
		if (!missing) return snapshot;
		return err({
			kind: 'SnapshotGone',
			report: report.id,
			source: reportTitle(report.source),
			open: report.state.kind === 'open'
		});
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
				const closed = this.#db.write((q) =>
					andThen(reportById(q, found.report.id), (report): Result<void, ReportError> => {
						if (report?.state.kind === 'open') {
							setReportState(
								q,
								found.report.id,
								{ kind: 'closed', reason: 'source-empty' },
								this.#clock.now()
							);
						}
						return ok(undefined);
					})
				);
				if (!closed.ok) return closed;
				await this.#forget(found.report.id);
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
			const details = await this.#pullRequestDetails(spec.pullRequest, 'person');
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
			await this.#discard(snapshot.store, snapshot.id);
			return result;
		};
		const diff = await this.#diffOf(snapshot);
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
		const now = this.#clock.now();
		const report: Report = {
			id: this.#ids.reportId(),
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
			id: this.#ids.revisionId(),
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
		const written = this.#db.write((q) =>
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
			const found = this.#db.read((q) => current(q, other));
			if (!found.ok) return discard(found);
			return discard(await this.#resume(found.value, repo));
		}
		// Its revision refers to it now.
		this.#held.delete(heldKey(snapshot.store.id, snapshot.id));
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
	async #repositoryOf(report: Report): Promise<Result<LocalRepository, ReportError>> {
		const repo = await locateRepository(report.repositoryPath, this.#repository);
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
		const own = await this.#repositoryOf(report);
		if (own.ok) return ok({ repo: own.value, found: undefined });
		const moved = this.#db.write((q) => {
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
		if (look.value.kind === 'nothing-left') return ok(look.value);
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
					await this.#discard(prepared.taken.snapshot.store, prepared.taken.snapshot.id);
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
			await this.#discard(snapshot.store, snapshot.id);
			return result;
		};
		if (snapshot.base === revision.baseTree && snapshot.head === revision.headTree) {
			return discard(ok({ kind: 'unchanged' }));
		}
		const diff = await this.#diffOf(snapshot);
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
		const previous = await this.#contentOf(report, revision);
		if (!previous.ok) return discard(previous);
		const paths = new Set<RepoPath>();
		for (const version of [previous.value.diff, diff.value]) {
			for (const file of version.files) for (const path of filePaths(file.file)) paths.add(path);
		}
		const related = revision.store === snapshot.store.id;
		const changes = async (from: Revision['headTree'], to: Revision['headTree']) => {
			if (!related) return ok<TreeChanges>({ kind: 'unrelated' });
			const files = await readTreeDiffAround(snapshot.store, from, to, paths, this.#mostDiffBytes);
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
		const previous = await this.#contentOf(found.report, found.revision);
		if (!previous.ok) return previous;
		const { diff } = previous.value;
		return this.#db.read((q) =>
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
		const still = await openSnapshotRef(this.#dataDirectory, {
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
			await this.#discard(earlier.taken.snapshot.store, earlier.taken.snapshot.id);
		}
	}

	/** Forgets a report's last check, deleting the snapshot it kept. */
	async #forget(id: ReportId): Promise<void> {
		const prepared = this.#checks.get(id)?.prepared;
		this.#checks.delete(id);
		if (prepared !== undefined) {
			await this.#discard(prepared.taken.snapshot.store, prepared.taken.snapshot.id);
		}
	}

	/** See `update`; the repository is the report's, already checked. */
	async #update(id: ReportId, repo: LocalRepository): Promise<Result<UpdateOutcome, ReportError>> {
		const titled = await this.#keepCommitTitle(id, repo);
		if (!titled.ok) return titled;
		for (let attempt = 0; ; attempt += 1) {
			const found = this.#db.read((q) => currentOpen(q, id));
			if (!found.ok) return found;
			const { report, revision } = found.value;
			const unchanged = (): Result<UpdateOutcome, ReportError> =>
				ok({ kind: 'unchanged', report: summaryOf(report, revision) });
			// Asked for by a person, so GitHub is asked again.
			const look = await this.#lookAt(report, repo, 'person');
			if (!look.ok) return look;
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
				await this.#discard(snapshot.store, snapshot.id);
				if (!written.ok) return written;
				if (attempt + 1 >= RETRIES) return err({ kind: 'RevisionChangedWhileSaving', report: id });
				continue;
			}
			const made = written.value;
			await this.#followThreadsOrLog(found.value.report, made.revision, {
				from: revision.id,
				paths: prepared.paths,
				heads: prepared.heads,
				bases: prepared.bases
			});
			// Its revision refers to it now.
			this.#held.delete(heldKey(snapshot.store.id, snapshot.id));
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
		const found = this.#db.read((q) => currentOpen(q, id));
		if (!found.ok) return found;
		const { report, revision } = found.value;
		const { source } = report;
		if (source.kind !== 'git' || source.spec.kind !== 'commit' || source.run !== undefined) {
			return ok(undefined);
		}
		const run = await readCommitRun(repo, source.spec, revision.headCommit);
		if (run === undefined) return ok(undefined);
		return this.#db.write((q) =>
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
		const previous = await this.#contentOf(found.report, found.revision);
		if (!previous.ok) return previous;
		const before = previous.value.diff;
		const { taken, diff } = prepared;
		const id = found.report.id;
		return this.#db.write((q) =>
			andThen(currentOpen(q, id), (now): Result<Written, ReportError> => {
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
						const at = this.#clock.now();
						const revision: Revision = {
							id: this.#ids.revisionId(),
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
						replaceReferenceRows(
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

	/**
	 * Reads the revision `seen`'s diff, then runs `change` on its state in one
	 * write transaction and stores the state and marks it returns, with the
	 * revision's progress. Refused with `VersionOutOfDate`, changing nothing, when
	 * `seen` is not the current revision, also when a new one appears meanwhile.
	 */
	async #changeState<T>(
		id: ReportId,
		seen: RevisionNumber,
		change: StateChange<T>
	): Promise<Result<T, ReportError>> {
		return this.#changeStateThen(id, seen, change, (_q, _now, result) => ok(result));
	}

	/**
	 * `#changeState`, with `finish` run in the same transaction once the
	 * revision's progress and the report's activity are stored, given them as
	 * they now are.
	 */
	async #changeStateThen<T, U>(
		id: ReportId,
		seen: RevisionNumber,
		change: StateChange<T>,
		finish: (q: Queries, now: Current, result: T) => Result<U, ReportError>
	): Promise<Result<U, ReportError>> {
		const found = this.#db.read((q) => currentAsSeen(q, id, seen));
		if (!found.ok) return found;
		const { report, revision } = found.value;
		const content = await this.#contentOf(report, revision);
		if (!content.ok) return content;
		const { diff } = content.value;
		return this.#db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now): Result<U, ReportError> => {
				// The same number on another revision cannot happen; checked so it never goes unseen.
				if (now.revision.id !== revision.id) {
					return err({ kind: 'RevisionChangedWhileSaving', report: id });
				}
				return andThen(stateOf(q, revision, diff), ({ state, marks }) =>
					andThen(change(q, revision, diff, state, marks), (changed) => {
						setRevisionProgress(
							q,
							revision.id,
							unitProgressOf(reviewProgress(diff, changed.state, changed.marks, 'sections')),
							diffSizeOf(diff, changed.state)
						);
						touchReport(q, id, this.#clock.now());
						this.#frameVersions.edited(revision.id);
						return andThen(currentAsSeen(q, id, seen), (stored) =>
							finish(q, stored, changed.result)
						);
					})
				);
			})
		);
	}

	/**
	 * The revision's snapshot and diff, and the revision as stored once its rows
	 * are up to date (`#complete`). Everything that reads a revision's rows
	 * reads its diff through this first.
	 */
	async #contentOf(
		report: Report,
		revision: Revision
	): Promise<Result<{ snapshot: Snapshot; diff: Diff; revision: Revision }, ReportError>> {
		const snapshot = await this.#snapshotOf(report, revision);
		if (!snapshot.ok) return snapshot;
		const diff = await this.#diffOf(snapshot.value);
		if (!diff.ok) return diff;
		const completed = await this.#complete(revision, snapshot.value, diff.value);
		if (!completed.ok) return completed;
		return ok({ snapshot: snapshot.value, diff: diff.value, revision: completed.value });
	}

	/**
	 * Brings a revision an earlier diff delver saved up to date. One saved
	 * before a file with lines could also have a file-level unit
	 * (`revisions_to_check`) is brought up to date once: each such unit without
	 * a row gets what a first version would have given it (the built-in ignore
	 * rules and the snapshot's `linguist-generated` paths, the role its path
	 * suggests, and no reviewed mark), and the revision's stored progress and
	 * test lines are computed again from its rows. One whose binary files were
	 * not counted has them counted (`#countBinary`). Either way the list of
	 * diffs, the page and the command then agree. Reads the database and the
	 * store only, never the reviewed repository; for any other revision it is
	 * one small query. Returns the revision as now stored.
	 */
	async #complete(
		revision: Revision,
		snapshot: Snapshot,
		diff: Diff
	): Promise<Result<Revision, ReportError>> {
		const rows = this.#db.read((q) =>
			isToCheck(q, revision.id) ? map(assignmentRowsFor(q, revision.id), (r) => [r]) : ok([])
		);
		if (!rows.ok) return rows;
		const [stored] = rows.value;
		if (stored === undefined) {
			return revision.binary === undefined
				? this.#countBinary(revision, snapshot, diff)
				: ok(revision);
		}
		const missing = pathsMissingFileUnit(diff, stored);
		const generated =
			missing.size === 0 ? ok(new Set<RepoPath>()) : await generatedPaths(snapshot, [...missing]);
		if (!generated.ok) return generated;
		const binary =
			revision.binary === undefined ? await binaryOf(snapshot, diff) : ok(revision.binary);
		if (!binary.ok) return binary;
		const first = autoIgnore(diff, initialState(diff), { markedGenerated: generated.value }).state;
		return this.#db.write((q) => {
			if (!isToCheck(q, revision.id)) {
				return map(
					revisionsOf(q, revision.report),
					(all) => all.find((r) => r.id === revision.id) ?? revision
				);
			}
			return andThen(assignmentRowsFor(q, revision.id), (now) => {
				const lacking = pathsMissingFileUnit(diff, now);
				const added = assignmentRowsOf(diff, first, lacking).filter((r) => r.units.kind === 'file');
				const complete = [...now, ...added];
				return andThen(assignmentStateFromRows(diff, complete), (state) =>
					andThen(reviewedRowsFor(q, revision.id), (marked) =>
						andThen(reviewedMarksFromRows(diff, marked), (marks): Result<Revision, ReportError> => {
							const progress = unitProgressOf(reviewProgress(diff, state, marks, 'sections'));
							const size = diffSizeOf(diff, state);
							this.#sorting.replaceAssignmentRows(
								q,
								revision.id,
								lacking,
								complete.filter((r) => lacking.has(r.path))
							);
							setRevisionProgress(q, revision.id, progress, size);
							setRevisionBinary(q, revision.id, binary.value);
							checkedRevision(q, revision.id);
							return ok({ ...revision, size, binary: binary.value, progress });
						})
					)
				);
			});
		});
	}

	/** Counts the binary files of a revision an earlier diff delver did not, and records them. */
	async #countBinary(
		revision: Revision,
		snapshot: Snapshot,
		diff: Diff
	): Promise<Result<Revision, ReportError>> {
		const binary = await binaryOf(snapshot, diff);
		if (!binary.ok) return binary;
		return this.#db.write((q) => {
			setRevisionBinary(q, revision.id, binary.value);
			return ok({ ...revision, binary: binary.value });
		});
	}

	/** `#countBinary`, reading the diff past the cache of diffs, which is for the pages being read. */
	async #countFromStore(
		revision: Revision,
		snapshot: Snapshot
	): Promise<Result<Revision, ReportError>> {
		const files = await readSnapshotDiff(snapshot, this.#mostDiffBytes);
		const diff = files.ok ? makeDiff(files.value) : files;
		return diff.ok ? this.#countBinary(revision, snapshot, diff.value) : diff;
	}

	/**
	 * Counts the binary files of every revision an earlier diff delver saved
	 * without them, one revision at a time, each report's current one first,
	 * since the list shows those. The daemon starts it once it is serving, so a
	 * start is never held up by it: until a revision is counted, the list and
	 * its page say nothing of its binary files, and a revision read before its
	 * turn is counted then (`#complete`). Each count reads the diff from the
	 * store and writes one row in a transaction of its own that only fills
	 * columns still empty, so it never undoes another write; a revision
	 * deleted meanwhile is skipped. Stops before the next revision once `stop`
	 * fires. Returns the revisions it counted, in order.
	 */
	async countBinaryFiles(stop?: AbortSignal): Promise<readonly RevisionId[]> {
		const due = this.#db.read((q) => revisionsWithoutBinary(q));
		if (!due.ok) {
			this.#logOnce(
				`The binary files of diffs saved by an earlier diff delver could not be listed: ${JSON.stringify(due.error)}`
			);
			return [];
		}
		const counted: RevisionId[] = [];
		for (const { report: reportId, revision: revisionId } of due.value) {
			if (stop?.aborted === true) break;
			const found = this.#db.read((q) =>
				andThen(reportById(q, reportId), (report) =>
					map(revisionsOf(q, reportId), (revisions) => ({
						report,
						revision: revisions.find((r) => r.id === revisionId)
					}))
				)
			);
			if (!found.ok) {
				this.#logOnce(
					`A diff saved by an earlier diff delver (${reportId}) could not be read to count its binary files: ${JSON.stringify(found.error)}`
				);
				continue;
			}
			const { report, revision } = found.value;
			// Deleted, or counted when it was read, since the list was taken.
			if (report === undefined || revision === undefined || revision.binary !== undefined) continue;
			const snapshot = await this.#snapshotOf(report, revision);
			// A revision whose snapshot is gone can never be shown.
			if (!snapshot.ok && snapshot.error.kind === 'SnapshotGone') continue;
			const done = snapshot.ok ? await this.#countFromStore(revision, snapshot.value) : snapshot;
			if (done.ok) counted.push(revision.id);
			else {
				this.#logOnce(
					`The binary files of a diff saved by an earlier diff delver (${reportId}) could not be counted yet: ${JSON.stringify(done.error)}`
				);
			}
		}
		return counted;
	}

	/**
	 * Brings every revision written before a file with lines could also have a
	 * file-level unit up to date (`#complete`), when the service opens, before
	 * the daemon serves, so the list of diffs and its progress are right before
	 * any of them is opened. Only revisions from before migration 4 are listed,
	 * so a database that has none costs one query. Counting the binary files an
	 * earlier diff delver did not count is left to `countBinaryFiles`, after
	 * the daemon is serving. A revision whose snapshot is gone can never be
	 * shown and is left as it is; one that cannot be brought up to date now is
	 * tried again when it is next read.
	 */
	async #checkOldRevisions(): Promise<void> {
		const due = this.#db.read((q) => revisionsToCheck(q));
		if (!due.ok) {
			this.#logOnce(
				`Diffs saved by an earlier diff delver could not be listed: ${JSON.stringify(due.error)}`
			);
			return;
		}
		for (const { report: reportId, revision: revisionId } of due.value) {
			const found = this.#db.read((q) =>
				andThen(reportById(q, reportId), (report) =>
					map(revisionsOf(q, reportId), (revisions) => ({
						report,
						revision: revisions.find((r) => r.id === revisionId)
					}))
				)
			);
			if (!found.ok || found.value.report === undefined || found.value.revision === undefined) {
				this.#logOnce(
					`A diff saved by an earlier diff delver (${reportId}) could not be read: ${found.ok ? 'it has gone' : JSON.stringify(found.error)}`
				);
				continue;
			}
			const { report, revision } = found.value;
			const done = await this.#contentOf(report, revision);
			if (done.ok) continue;
			if (done.error.kind === 'SnapshotGone') {
				this.#db.write((q) => {
					checkedRevision(q, revision.id);
					return ok(undefined);
				});
			} else {
				this.#logOnce(
					`A diff saved by an earlier diff delver (${reportId}) could not be brought up to date yet: ${JSON.stringify(done.error)}`
				);
			}
		}
	}

	/** A snapshot's diff, read once and kept for the next few requests. */
	#diffOf(snapshot: Snapshot): Promise<Result<Diff, ReportError>> {
		const key = `${snapshot.store.id}/${snapshot.id}`;
		const cached = this.#diffs.get(key);
		if (cached !== undefined) {
			// Most recently used last.
			this.#diffs.delete(key);
			this.#diffs.set(key, cached);
			return cached;
		}
		const reading = readSnapshotDiff(snapshot, this.#mostDiffBytes).then(
			(files): Result<Diff, ReportError> => (files.ok ? makeDiff(files.value) : files)
		);
		this.#diffs.set(key, reading);
		void reading.then((result) => {
			if (!result.ok) this.#diffs.delete(key);
		});
		while (this.#diffs.size > CACHED_DIFFS) {
			const oldest = this.#diffs.keys().next();
			if (oldest.done === true) break;
			this.#diffs.delete(oldest.value);
		}
		return reading;
	}

	async #removeSnapshots(snapshots: readonly StoredSnapshot[]): Promise<Deleted> {
		const byStore = new Map<StoreId, SnapshotId[]>();
		for (const s of snapshots) byStore.set(s.store, [...(byStore.get(s.store) ?? []), s.snapshot]);
		let count = 0;
		for (const [storeId, ids] of byStore) {
			const store = await openStore(this.#dataDirectory, storeId);
			// A store that is gone holds nothing to remove.
			if (!store.ok && store.error.kind === 'StoreNotFound') continue;
			if (!store.ok)
				return { snapshots: snapshotCountOf(count), storeProblem: notFreed(store.error) };
			for (const id of ids) {
				this.#diffs.delete(`${storeId}/${id}`);
				const deleted = await deleteSnapshot(store.value, id);
				if (!deleted.ok && deleted.error.kind !== 'SnapshotNotFound') {
					return {
						snapshots: snapshotCountOf(count),
						storeProblem: notFreed(deleted.error)
					};
				}
				count += 1;
			}
			const collected = await this.#collect(store.value);
			if (!collected.ok)
				return {
					snapshots: snapshotCountOf(count),
					storeProblem: notFreed(collected.error)
				};
		}
		return { snapshots: snapshotCountOf(count), storeProblem: undefined };
	}
}

/**
 * Takes the changes the reviewer has just marked out of the units the update
 * that made this revision unmarked, for the files the mark touched.
 */
function forgetMarkedAgain(
	q: Queries,
	revision: RevisionId,
	diff: Diff,
	marks: ReviewedMarks,
	files: ReadonlySet<RepoPath>
): Result<void, ReportError> {
	const rows: UnitRow[] = [];
	for (const path of files) {
		const found = unmarkedUnitRowsFor(q, revision, path);
		if (!found.ok) return found;
		rows.push(...found.value);
	}
	if (rows.length === 0) return ok(undefined);
	const unmarked = unitSetFromRows(diff, rows, 'unmarked changes');
	if (!unmarked.ok) return unmarked;
	replaceUnmarkedUnitRows(
		q,
		revision,
		files,
		unitRowsOf(withoutUnits(unmarked.value, marks), files)
	);
	return ok(undefined);
}

/** The lines asked for of a file's colours, each that has any with its runs, or why it is plain. */
function pickColours(colours: FileColours, spans: readonly LineSpan[]): SideColours {
	if (colours.kind === 'plain') return colours;
	const found: { readonly number: LineNumber; readonly runs: readonly ColourRun[] }[] = [];
	for (const span of spans) {
		for (let n: number = span.first; n <= span.last; n += 1) {
			const runs = colours.lines.line(lineNumberOf(n));
			if (runs === undefined) break;
			if (runs.length > 0) found.push({ number: lineNumberOf(n), runs });
		}
	}
	return { kind: 'coloured', lines: found };
}

/** Whether a side of a file is a file of its own, and not a link or a submodule. */
function isPlainFile(version: FileVersion): boolean {
	const kind = fileModeKind(version.mode);
	return kind === 'regular' || kind === 'executable';
}

/**
 * A side of a file as a part shows it beside an image, read from the snapshot
 * by the path it has on that side, of which only the start is read: undefined
 * when the file does not have it; its format, its size and, when its start
 * says it, its width and height when it is an image,
 * marked when it is larger than the page shows; and what it is when it is no
 * picture.
 */
async function imageSideOf(
	snapshot: Snapshot,
	side: Side,
	version: FileVersion | undefined
): Promise<Result<ImageSide | undefined, ReportError>> {
	if (version === undefined) return ok(undefined);
	const entry = await snapshotEntry(snapshot, side, version.path);
	if (!entry.ok) return entry;
	if (entry.value.kind !== 'file') return err({ kind: 'PathNotFound', side, path: version.path });
	const size = entry.value.size;
	if (!isPlainFile(version)) return ok({ kind: 'other', what: 'link', size });
	// Only its start: enough to know its format, or whether it is binary, and its size in pixels.
	const read = await readSnapshotFileStart(
		snapshot,
		side,
		version.path,
		bytesToKnowDimensions(version.path)
	);
	if (!read.ok) return read;
	return ok(imageSideFrom(version, size, read.value.start));
}

/**
 * A side of a plain file as a part shows it beside an image, from its size
 * and the start of its bytes (`bytesToKnowDimensions`): an image, marked
 * when it is larger than the page shows, or what it is when it is no picture.
 */
function imageSideFrom(version: FileVersion, size: ByteSize, start: Uint8Array): ImageSide {
	if (!isPlainFile(version)) return { kind: 'other', what: 'link', size };
	const format = imageFormatOf(version.path, start);
	if (format === undefined) {
		return { kind: 'other', what: looksBinary(start) ? 'binary' : 'text', size };
	}
	const dimensions = imageDimensionsOf(format, start);
	return size > MAX_IMAGE_SIZE
		? { kind: 'too-large', format, size, dimensions }
		: { kind: 'image', format, size, dimensions };
}
