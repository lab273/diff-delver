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
 *
 * It is made of collaborators that share a `ServiceContext`
 * (`service-context.ts`), one for each concern; what each method takes and
 * gives is in `service-types.ts`. Every error has a message for the reviewer
 * (`describeReportError`), and details only a bug report needs go to the
 * daemon's log, once.
 */
import type { ThreadToday, TimelineVersion } from '#lib/core/reports/timeline.ts';
import { isUtf8 } from 'node:buffer';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { MOST_FILE_BYTES } from '#lib/core/viewer/file-reader.ts';
import type { DiscussionView, FileMatch, FileReaderView } from '#lib/api/schemas.ts';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { Clock } from '#lib/core/clock.ts';
import type { CommitId } from '#lib/core/commit-id.tiny.ts';
import type { BranchRef } from '#lib/core/history/branch-ref.tiny.ts';
import {
	assign,
	NO_FILES_BESIDE,
	type AssignOutcome,
	type AssignRequest,
	type FilesBesideDiff
} from '#lib/core/diff/assign.ts';
import { autoIgnore } from '#lib/core/diff/auto-ignore.ts';
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import { makeDiff, type Diff, type DiffFile } from '#lib/core/diff/diff.ts';
import { MOST_DIFF_BYTES } from '#lib/core/diff/diff-too-large.ts';
import type { FileVersion } from '#lib/core/diff/file-diff.ts';
import { describeFileChange } from '#lib/core/diff/file-unit.ts';
import { imageFormatOf, MAX_IMAGE_SIZE, namedAsImage } from '#lib/core/image/image-format.ts';
import { fileSlices, placeId, type GroupKey, type ViewKind } from '#lib/core/diff/slices.ts';
import { lineCountOf, type LineCount } from '#lib/core/line-count.tiny.ts';
import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
import type { TextColumn } from '#lib/core/code/text-column.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { partBlocks, type LineSpan } from '#lib/core/viewer/part-lines.ts';
import type { DiffSearchOptions } from '#lib/core/search/diff-search.ts';
import type { SearchText } from '#lib/core/search/search-text.tiny.ts';
import { knownByFirstLine, languageOf, type Language } from '#lib/core/highlight/language.ts';
import { linesOf } from '#lib/core/file-text.ts';
import { MOST_MARKDOWN_BYTES } from '#lib/core/markdown/markdown-file.ts';
import { DEFAULT_SETTINGS, type SettingChange, type ViewSettings } from '#lib/core/settings.ts';
import { readSettings, writeSetting } from '../db/tables/settings.ts';
import { initialState, type AssignmentState } from '#lib/core/diff/state.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { reportTitle, repositoryLabel } from '#lib/core/reports/describe-report.ts';
import { diffSizeOf } from '#lib/core/reports/diff-size.ts';
import type { Report, ReportState, Revision, Section } from '#lib/core/reports/report.ts';
import { applySectionChange, type SectionRequest } from '#lib/core/reports/section-requests.ts';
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
import { referenceRowsFor } from '../db/tables/section-references.ts';
import { readingStepsFor, type StoredStep } from '../db/tables/reading-steps.ts';
import type { OrderStep } from '#lib/core/order-step.tiny.ts';
import {
	effectiveOrders,
	orderSection,
	StepLookup,
	type ReadingStep,
	type StepRequest
} from '#lib/core/reports/reading-order.ts';
import type { DraftCommentId } from '#lib/core/draft-comment-id.tiny.ts';
import type { EditCount } from '#lib/core/edit-count.tiny.ts';
import {
	isThreadBody,
	storedThreadBody,
	type CommentAnchor,
	type DraftComment,
	type ThreadKind
} from '#lib/core/review/draft-comment.ts';
import {
	isOverallReviewBody,
	storedOverallReview,
	type OverallReview
} from '#lib/core/review/overall-review.ts';
import {
	deleteDraftComment,
	draftCommentOf,
	draftCommentsOf,
	draftFlagOn,
	insertDraftComment,
	updateDraftComment
} from '../db/tables/draft-comments.ts';
import { draftResolutionsOf, threadsOf, type StoredThread } from '../db/tables/threads.ts';
import { threadStatus } from '#lib/core/review/threads.ts';
import type { ThreadId } from '#lib/core/thread-id.tiny.ts';
import { followsOwnSave, draftSummaryOf, writeDraftSummary } from '../db/tables/draft-summaries.ts';
import {
	agentNoteOf,
	agentNotesOf,
	notesLeftBehind,
	insertAgentNote,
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
import { unfinishedOf, storeWriting } from '../db/tables/unfinished-comments.ts';
import type { SaveWriting } from '#lib/api/schemas.ts';
import { saveCommentOnce, savedComment } from './draft-action.ts';
import type { DraftAction } from '../db/tables/draft-actions.ts';
import { reviewHolding } from '../db/tables/review-comments.ts';
import { reviewMarkRowsOf } from '../db/tables/review-marks.ts';
import { latestReviewNumber, reviewOf, reviewsOf, reviewTimesOf } from '../db/tables/reviews.ts';
import { sinceChoices } from '#lib/core/since/since-choices.ts';
import type { GitHubPosting } from '#lib/core/github/github-review.ts';
import type { FinishedReview } from '#lib/core/review/review-export.ts';
import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
import { markReviewed, type ReviewTarget } from '#lib/core/review/mark-reviewed.ts';
import { reviewProgress, unitProgressOf } from '#lib/core/review/progress.ts';
import type { ReviewedMarks } from '#lib/core/review/reviewed-marks.ts';
import { andThen, err, map, ok, type Result } from '#lib/core/result.ts';
import { agentRequestsOf } from '../db/tables/agent-requests.ts';
import {
	requestsAsOf,
	type AgentRequest,
	type RequestExcerpt
} from '#lib/core/review/agent-request.ts';
import type { AgentRequestId } from '#lib/core/agent-request-id.tiny.ts';
import type { RepositoryName } from '#lib/core/repository-name.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { GitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import type { SourceSpec } from '#lib/core/sources/source-spec.ts';
import type { PullRequestRef } from '#lib/core/github/pull-request.ts';
import {
	fetchKey,
	forgetPullRequestFetches,
	gitHubRemoteOf,
	listOpenPullRequests,
	readDiscussion,
	machineGitHubAccess,
	type GitHubAccess
} from '../sources/github/index.ts';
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
import { coverage } from '#lib/core/diff/coverage.ts';
import type { SectionId } from '#lib/core/section-id.tiny.ts';
import type { UpdateSummary } from '#lib/core/update/update-summary.ts';
import type { StoreId } from '#lib/core/store-id.tiny.ts';
import { NO_UNITS } from '#lib/core/unit-count.tiny.ts';
import { Database, type DatabaseError, type Queries } from '../db/index.ts';
import { assignmentRowsFor } from '../db/tables/assignments.ts';
import {
	deleteReportRow,
	everyReport,
	openReportFor,
	reportById,
	reportExists,
	setReportState,
	touchReport
} from '../db/tables/reports.ts';
import { newUnitRowsFor } from '../db/tables/new-units.ts';
import { replaceUnmarkedUnitRows, unmarkedUnitRowsFor } from '../db/tables/unmarked-units.ts';
import { replaceReviewedRows, reviewedRowsFor } from '../db/tables/reviewed-marks.ts';
import { revisionUpdateFor } from '../db/tables/revision-updates.ts';
import {
	currentRevisions,
	revisionsOf,
	revisionsWithoutBinary,
	setRevisionBinary,
	setRevisionProgress,
	snapshotInUse,
	snapshotsOfReport,
	versionTimesOf
} from '../db/tables/revisions.ts';
import { sectionsOf } from '../db/tables/sections.ts';
import { writesElsewhere } from '../db/data-version.ts';
import { SortingWrites } from './sorting-writes.ts';
import { FrameVersions } from './frame-versions.ts';
import { checkedRevision, isToCheck, revisionsToCheck } from '../db/tables/revisions-to-check.ts';
import {
	checkRemote,
	headCommit,
	lastFetch,
	listBranches,
	listCommits,
	mainBranch,
	rangeSize,
	remotesOf,
	trackedBranches,
	type CommitPage,
	type CommitSize,
	type PageStart,
	type RemoteOutcome,
	locateRepository,
	suggestSource,
	type RepositoryOptions,
	type SuggestedSource
} from '../sources/git/index.ts';
import {
	blobsHeld,
	describeStoreError,
	generatedPaths,
	snapshotBlob,
	snapshotEntry,
	snapshotLineCountWithin,
	snapshotLinesReach,
	openSnapshotRef,
	openStore,
	readSnapshotDiff,
	readSnapshotFile,
	readSnapshotFileWithin,
	readSnapshotFileStart,
	readSnapshotLinesWithin,
	listSnapshotPaths,
	snapshotEntries,
	type FileTooLarge,
	type LinesError,
	type Snapshot,
	type SnapshotEntry,
	type SnapshotLines,
	type StoreError,
	type TreeEntry
} from '../store/index.ts';
import { DiskUsage } from './disk-usage.ts';
import { Colours, type HeaderColourer } from './colours.ts';
import type { FileHeaderColours } from '#lib/core/code/header-colours.ts';
import { ColourWorker } from '#lib/server/highlight/colour-worker.ts';
import { CodeReader, type ReadCode } from '#lib/server/code/code-reader.ts';
import { KeptCode } from '#lib/server/code/kept-code.ts';
import { shellCommand } from '#lib/core/agent-setup/shell-words.ts';
import { textToCopy } from '#lib/core/agent-setup/text-to-copy.tiny.ts';
import { readAnalysis } from '../code/kotlin-analysis.ts';
import type { StructureView } from '#lib/api/schemas/structure.ts';
import { Declarations, type FoundDeclarations } from './declarations.ts';
import { DeclarationColours, type SidePaths } from './declaration-colours.ts';
import { TreeIndexes } from '#lib/server/code/tree-index.ts';
import {
	Definitions,
	type DefinitionAnswer,
	type NamesOnLines,
	type SideFile
} from './definitions.ts';
import { References, type ReferenceLimits, type ReferencesAnswer } from './references.ts';
import type { CodeName } from '#lib/core/code/code-name.tiny.ts';
import {
	placeDeclarations,
	type PartDeclarations,
	type PlacedDeclaration
} from '#lib/core/code/declaration-places.ts';
import { declarationReadText } from '#lib/core/code/declaration-read.ts';
import type { DeclarationToken } from '#lib/core/code/declaration-token.tiny.ts';
import {
	declarationToken,
	declarationsReadOf,
	markDeclarationsRead
} from '../db/tables/declarations-read.ts';
import { Housekeeping } from './housekeeping.ts';
import { ReviewFinishing, shownResolutions } from './finish-review.ts';
import { shownThreads, threadAsOf, threadBehind, Threads } from './threads.ts';
import { stateOf } from './revision-state.ts';
import { OpenUpdate } from './open-update.ts';
import { binaryOf, worktreeOf } from './source-reads.ts';
import { summaryOf } from './report-summary.ts';
import { referenceRowsOf, referencesFromRows, referencesOf } from './cross-references.ts';
import { Searches } from './searches.ts';
import {
	ordersForFile,
	ordersFromSteps,
	readingOrdersOf,
	sameOrders,
	stepsToStore
} from './reading-orders.ts';
import { AgentRequests } from './agent-requests.ts';
import type { PullRequestAuthorship } from '#lib/core/github/authorship.ts';
import { asOf, current, currentAsSeen, currentOpen, type Current } from './current-revision.ts';
import { PullRequestChecks } from './pull-request-checks.ts';
import type { ServiceContext } from './service-context.ts';
import { Comparisons } from './changes-since.ts';
import { imageSideOf, isPlainFile, mayHavePreview, previewImage } from './image-sides.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import { sincePartBlocks } from '#lib/core/since/since-view.ts';
import { everyStoreSize } from '../db/tables/store-sizes.ts';
import { databaseSizeOf } from '../db/tables/database-size.ts';
import { delveSizesOf, everyDelveSize, type StoredDelveSize } from '../db/tables/delve-sizes.ts';
import { totalDiskUsage, type DelveDiskUsage } from '#lib/core/disk-usage/delve-sizes.ts';
import { describeReportError, type ReportError } from './report-error.ts';
import type {
	ReportServiceOptions,
	ReportSummary,
	Storage,
	StoreStorage,
	StoredDelve,
	ListedReport,
	OpenOutcome,
	StartOutcome,
	DelveHistory,
	LoadedReport,
	UpdateOutcome,
	MarkOutcome,
	PartColours,
	ImageSide,
	PartImage,
	ImageFile,
	MarkdownSideText,
	MarkdownColours,
	MarkdownSides,
	PartContent,
	ChangesSince,
	SinceFileContent,
	SinceViewContent,
	SincePartContent,
	RepositoryMatches,
	PartMatches,
	ChangeCheck,
	Deleted,
	StoredSnapshot,
	RepositoryBranches,
	RepositoryPullRequests,
	RequestAbout,
	Waited,
	Answered,
	Promoted,
	NotesAdded,
	ShownResolution,
	ThreadChangeContent,
	ShownDraft,
	FinishOptions,
	ReviewPreview,
	JustFinished
} from './service-types.ts';

/** How much of a file is read to know its language by its first line. */
const FIRST_LINE_BYTES = 1024;
const NEWLINE = 0x0a;

/** How many diffs to keep in memory: the reports a reviewer has open at once. */
const CACHED_DIFFS = 8;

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

/** What names a row of Declarations changed as listed in a part, and whether it was read. */
export type DeclarationReadOf = (
	part: PartDeclarations,
	placed: PlacedDeclaration
) => {
	readonly token: DeclarationToken;
	readonly read: boolean;
	readonly newSince: ReviewNumber | null;
};

/** A change to a revision's assignment state or marks, for `#changeState`. */
type StateChange<T> = (
	q: Queries,
	revision: Revision,
	diff: Diff,
	state: AssignmentState,
	marks: ReviewedMarks
) => Result<{ result: T; state: AssignmentState; marks: ReviewedMarks }, ReportError>;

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

export class ReportService {
	readonly #db: Database;
	readonly #dataDirectory: AbsolutePath;
	readonly #clock: Clock;
	readonly #repository: RepositoryOptions;
	readonly #diffs = new Map<string, Promise<Result<Diff, ReportError>>>();
	readonly #log: (line: string) => void;
	/** What has been logged already, so a damaged entry is logged once, not on every listing. */
	readonly #logged = new Set<string>();
	/** What each Delve takes on disk, measured in the background (`measureDiskUsage`). */
	readonly #disk: DiskUsage;
	/**
	 * Every write of a revision's sorting, its sections and which lines are in
	 * them, counted: the count is part of a search index's key.
	 */
	readonly #sorting = new SortingWrites();
	readonly #frameVersions = new FrameVersions();
	readonly #github: GitHubAccess;
	readonly #mostDiffBytes: ByteSize;
	/** What it shares with the collaborators below. */
	readonly #context: ServiceContext;
	/** The changes since an earlier version, with the comparisons made last. */
	readonly #comparisons: Comparisons;
	/** What GitHub last said of each pull request, and its refusals. */
	readonly #pullRequestChecks: PullRequestChecks;
	/** The reviewer's requests to the agent, and the agent's waits for them. */
	readonly #agentRequests: AgentRequests;
	/** Searches of a diff, its files and the whole repository, with the diff's indexes. */
	readonly #search: Searches;
	/** Colouring code by language, with the colours kept and the worker that makes them. */
	readonly #colours: Colours;
	/** Reading code with its language's grammar, in the code worker, started when first needed (DESIGN 8.7). */
	readonly #code: CodeReader;
	readonly #ownedWorkers: ReportServiceOptions['sharedWorkers'];
	/** What reading code found, kept on disk by blob (DESIGN 8.7, 9.1). */
	readonly #keptCode: KeptCode;
	/** Declarations changed, matched from what reading code found (DESIGN 8.7). */
	readonly #declarations: Declarations;
	/** The colours of the headers of Declarations changed, kept by snapshot and file (DESIGN 8.3, 8.7). */
	readonly #declarationColours: DeclarationColours<Snapshot>;
	/** The indexes of trees' definitions by name, built when first needed (DESIGN 8.7). */
	readonly #treeIndexes: TreeIndexes;
	/** The names lines use, and where a name is defined (DESIGN 8.7). */
	readonly #definitions: Definitions;
	/** Where a definition's name is used (DESIGN 8.7). */
	readonly #references: References;
	/** Tidying the stores: the snapshots held from it, and the stores to collect. */
	readonly #housekeeping: Housekeeping;
	/** The threads of earlier reviews: following them, replies, resolutions and their changes. */
	readonly #threads: Threads;
	/** Finishing the draft as a review, copied or posted to GitHub. */
	readonly #reviewFinishing: ReviewFinishing;
	/** Opening sources and bringing reports up to date, with the checks of their sources. */
	readonly #openUpdate: OpenUpdate;

	private constructor(db: Database, options: ReportServiceOptions) {
		this.#db = db;
		this.#dataDirectory = options.dataDirectory;
		this.#clock = options.clock;
		// Its own data folder is never part of a snapshot, even inside a repository.
		this.#repository = { ...options.repository, dataDirectory: options.dataDirectory };
		this.#github = options.github ?? machineGitHubAccess();
		this.#mostDiffBytes = options.mostDiffBytes ?? MOST_DIFF_BYTES;
		this.#log =
			options.log ??
			((line) => {
				console.error(line);
			});
		this.#disk = new DiskUsage(db, options.dataDirectory, options.clock, this.#log, () =>
			this.#keptCode.size()
		);
		this.#context = {
			db,
			clock: options.clock,
			dataDirectory: options.dataDirectory,
			github: this.#github,
			repository: this.#repository,
			log: this.#log,
			logOnce: (line) => {
				this.#logOnce(line);
			},
			ids: options.ids,
			mostDiffBytes: this.#mostDiffBytes,
			snapshotOf: (report, revision) => this.#snapshotOf(report, revision),
			diffOf: (snapshot) => this.#diffOf(snapshot),
			contentOf: (report, revision) => this.#contentOf(report, revision),
			repositoryOf: (report) => this.#openUpdate.repositoryOf(report),
			frameVersions: this.#frameVersions,
			sortingOf: (revision, elsewhere) => this.#sortingOf(revision, elsewhere),
			assignmentsOf: (revision, elsewhere) => this.#assignmentsOf(revision, elsewhere)
		};
		this.#pullRequestChecks = new PullRequestChecks(this.#context);
		this.#agentRequests = new AgentRequests(this.#context);
		this.#comparisons = new Comparisons(this.#context);
		this.#search = new Searches(this.#context, (id, version, start) =>
			this.#comparisons.compare(id, version, start)
		);
		const workers = options.sharedWorkers ?? {
			colour: new ColourWorker(this.#log),
			code: new CodeReader(this.#log)
		};
		if (options.sharedWorkers === undefined) this.#ownedWorkers = workers;
		this.#colours = new Colours(
			this.#context,
			this.#comparisons,
			workers.colour,
			workers.code.read
		);
		this.#code = workers.code;
		this.#keptCode = new KeptCode(options.dataDirectory, this.#code.read, this.#log);
		this.#declarations = new Declarations(this.#keptCode, this.#log, this.#colours.share);
		this.#declarationColours = new DeclarationColours<Snapshot>(
			(snapshot) => `${snapshot.store.id}/${snapshot.id}`,
			(snapshot, side, path) => this.#colours.headerColourer(snapshot, side, path)
		);
		this.#treeIndexes = new TreeIndexes(this.#keptCode, this.#log, options.codeIndex);
		this.#definitions = new Definitions(this.#keptCode, this.#treeIndexes, this.#log);
		this.#references = new References(
			this.#keptCode,
			this.#treeIndexes,
			this.#definitions,
			this.#log
		);
		this.#threads = new Threads(this.#context, () => this.list());
		this.#reviewFinishing = new ReviewFinishing(this.#context, this.#pullRequestChecks, {
			catchUpThreads: (id) => this.#threads.catchUp(id),
			threadsNow: (id) => this.#threads.now(id),
			readLinesAt: (id, version, side, path, first, last) =>
				this.#readLinesAt(id, version, side, path, first, last)
		});
		this.#housekeeping = new Housekeeping(
			this.#context,
			this.#disk,
			(store, snapshot) => {
				this.#diffs.delete(`${store}/${snapshot}`);
			},
			() => this.#dropUnheldCode()
		);
		this.#openUpdate = new OpenUpdate(
			this.#context,
			this.#sorting,
			this.#disk,
			this.#pullRequestChecks,
			this.#housekeeping,
			this.#threads
		);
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
	prepareColouring(diff: LoadedReport['diff']): void {
		this.#colours.prepare(diff);
	}

	/** Closes the database. The service cannot be used afterwards. */
	close(): void {
		// Every wait ends first, and none touches the database again.
		this.#agentRequests.close();
		this.#treeIndexes.close();
		// End our own threads. Borrowed ones serve other daemons too.
		void this.#ownedWorkers?.colour.close();
		void this.#ownedWorkers?.code.close();
		this.#db.close();
	}

	/**
	 * What a side of a file's lines hold, read with its language's grammar in the
	 * code worker (DESIGN 8.7): for now, the lines with syntax errors. Undefined
	 * for a language with no grammar. Nothing calls it yet but the tests;
	 * codebase exploration builds on it.
	 */
	readonly readCode: ReadCode = (lines, language) => this.#code.read(lines, language);

	/** Drops what was kept of the code read from blobs no store holds any more (DESIGN 9.1). */
	async #dropUnheldCode(): Promise<void> {
		const dropped = await this.#keptCode.dropUnheld((blobs) =>
			blobsHeld(this.#dataDirectory, blobs)
		);
		if (!dropped.ok) {
			this.#logOnce(
				`diff delver could not tidy what it kept of the code it read: ${describeStoreError(dropped.error)}`
			);
		}
	}

	/** The no-argument start (DESIGN 3): opens what a person most plausibly wants to review. */
	start(directory: AbsolutePath): Promise<Result<StartOutcome, ReportError>> {
		return this.#openUpdate.start(directory);
	}

	/**
	 * What the no-argument start would offer in `directory`, without opening
	 * anything: for the start page and its choice, which may be reloaded.
	 */
	async suggest(directory: AbsolutePath): Promise<Result<SuggestedSource, ReportError>> {
		return suggestSource(directory, this.#repository);
	}

	/** Whether a source can be opened in the repository at `directory`, without making a report. */
	checkSource(
		directory: AbsolutePath,
		spec: GitSourceSpec
	): Promise<Result<'changes' | 'nothing', ReportError>> {
		return this.#openUpdate.checkSource(directory, spec);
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
		const limited = await this.#pullRequestChecks.rateLimited(repository.host);
		if (limited !== undefined) return err(limited);
		const now = this.#clock.now();
		const pulls = await listOpenPullRequests(this.#github, repository, now);
		if (!pulls.ok) {
			this.#pullRequestChecks.noteRateLimit(pulls.error, now);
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

	/** Opens a source in the repository at `directory`: resumes its open report, or makes one. */
	open(directory: AbsolutePath, spec: SourceSpec): Promise<Result<OpenOutcome, ReportError>> {
		return this.#openUpdate.open(directory, spec);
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
			void this.#threads.followOrLog(found.value.shown.report, revision);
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
					? shownThreads(threads, revision)
					: shownThreads(
							threads.flatMap((t) => {
								const then = threadAsOf(t, finished.number);
								return then === undefined ? [] : [then];
							}),
							revision
						),
			agentListening: this.#agentRequests.listening(id),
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

	/** Follows every Delve's threads to its current version, for the daemon once it is serving. */
	followAllThreads(stop?: AbortSignal): Promise<void> {
		return this.#threads.followAll(stop);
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
		const listening = this.#agentRequests.listening(report.id) ? 'listening' : 'alone';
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
							this.#sorting.replaceReferenceRows(
								q,
								revision.id,
								referenceRowsOf(next.value.references)
							);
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
							at,
							true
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
		return this.#agentRequests.requests(id);
	}

	/** The reviewer asks the agent something about lines, a file or a section of the version they see. */
	askAgent(
		id: ReportId,
		seen: RevisionNumber,
		about: RequestAbout,
		question: string
	): Promise<Result<AgentRequest, ReportError>> {
		return this.#agentRequests.askAgent(id, seen, about, question);
	}

	/** The reviewer cancels a request no agent has answered, from a page of the current version. */
	cancelRequest(
		id: ReportId,
		seen: RevisionNumber,
		request: AgentRequestId
	): Result<AgentRequest, ReportError> {
		return this.#agentRequests.cancelRequest(id, seen, request);
	}

	/** Promotes an answered request about lines into the draft (DESIGN 6.3). */
	promoteRequest(
		id: ReportId,
		seen: RevisionNumber,
		request: AgentRequestId
	): Promise<Result<DraftComment | undefined, ReportError>> {
		return this.#agentRequests.promoteRequest(id, seen, request);
	}

	/** The Delve a request belongs to, for `answer_request`, which names only the request. */
	requestOwner(
		request: AgentRequestId
	): Result<{ readonly report: ReportId; readonly version: RevisionNumber }, ReportError> {
		return this.#agentRequests.requestOwner(request);
	}

	/** The agent's `answer_request` (DESIGN 7.1). */
	answerRequest(
		request: AgentRequestId,
		revision: RevisionId,
		body: AgentMarkdown,
		excerpts: readonly RequestExcerpt[]
	): Result<Answered, ReportError> {
		return this.#agentRequests.answerRequest(request, revision, body, excerpts);
	}

	/** The agent's `wait_for_requests` (DESIGN 7.1). */
	waitForRequests(
		id: ReportId,
		timeout: number,
		signal?: AbortSignal
	): Promise<Result<Waited, ReportError>> {
		return this.#agentRequests.waitForRequests(id, timeout, signal);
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
			version !== undefined && mayHavePreview(version.path) && isPlainFile(version);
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

	/** Compare the declarations of the saved snapshots, regardless of the
	 * sections they were in or the review marks the reader has set. An old
	 * snapshot we cannot read must not hide today's declarations or tag
	 * every one of them as new. */
	async #newDeclarations(id: ReportId, version: RevisionNumber, found: FoundDeclarations) {
		if (version === 1 || found.rows.size === 0) return undefined;
		const reviews = this.#db.read((q) => reviewTimesOf(q, id));
		if (!reviews.ok) return undefined;
		const last = reviews.value.at(-1);
		if (last === undefined || last.version >= version) return undefined;
		const comparison = await this.#comparisons.compare(id, version, {
			kind: 'version',
			version: last.version
		});
		if (!comparison.ok) return undefined;
		const { current, files } = comparison.value;
		const changes = await this.#declarations.since(current, found, files);
		return { review: last.review, ...changes };
	}

	async readStructure(
		id: ReportId,
		version: RevisionNumber,
		home: AbsolutePath | undefined
	): Promise<Result<StructureView, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const found = await this.#declarations.of(snapshot, diff);
		if (!found.ok) return found;
		const packages: StructureView['packages'] = [];
		for (const [path, tags] of found.value.tags) {
			const name = (tags.new ?? tags.old)?.package;
			if (name !== undefined) packages.push({ path: escapedRepoPath(path), name });
		}
		const analysis = await readAnalysis(this.#dataDirectory, snapshot.base, snapshot.head);
		const kotlinCommand = textToCopy(
			shellCommand(
				[
					'node',
					'scripts/kotlin-review.ts',
					'--snapshot',
					this.#dataDirectory,
					snapshot.store.id,
					snapshot.id
				],
				home
			)
		);
		return ok({ packages, analysis, kotlinCommand });
	}

	/**
	 * Declarations changed (DESIGN 8.7) of a version, as the groups of `view`
	 * list them: each file's part's rows in each group. A file whose language
	 * has no pack, or whose sides could not be read, has none; those that
	 * could not be read are named, and those not read yet, which the code
	 * worker was not there for and are read when next asked for.
	 */
	async readDeclarations(
		id: ReportId,
		version: RevisionNumber,
		view: ViewKind
	): Promise<
		Result<
			{
				readonly parts: readonly PartDeclarations[];
				readonly unread: readonly RepoPath[];
				readonly pending: readonly RepoPath[];
				/** What names each row as listed, and whether the reviewer has read it. */
				readonly read: DeclarationReadOf;
			},
			ReportError
		>
	> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff, revision } = content.value;
		const rows = this.#db.read((q) => assignmentRowsFor(q, revision.id));
		if (!rows.ok) return rows;
		const state = assignmentStateFromRows(diff, rows.value);
		if (!state.ok) return state;
		const found = await this.#declarations.of(snapshot, diff);
		if (!found.ok) return found;
		const since = await this.#newDeclarations(id, version, found.value);
		const seen = this.#db.read((q) => declarationsReadOf(q, id));
		if (!seen.ok) return seen;
		return ok({
			parts: placeDeclarations(found.value.rows, diff, state.value, view),
			unread: [...found.value.unread],
			pending: [...found.value.pending, ...(since?.pending ?? [])],
			read: (part, placed) => {
				const token = declarationToken(declarationReadText(part.group, part.path, placed.row));
				const newSince =
					since?.fresh.get(part.path)?.has(placed.number) === true ? since.review : null;
				return { token, read: seen.value.has(token), newSince };
			}
		});
	}

	/**
	 * The reviewer marks rows of Declarations changed read or unread (DESIGN 8.7),
	 * by the tokens the page was sent for them: moving on from a panel reads
	 * the rows it lists. Never the agent's to say. A token of a row no
	 * version lists reads nothing that is ever shown.
	 */
	markDeclarationsRead(
		id: ReportId,
		tokens: readonly DeclarationToken[],
		read: boolean
	): Result<undefined, ReportError> {
		return this.#db.write((q) =>
			andThen(current(q, id), (): Result<undefined, ReportError> => {
				markDeclarationsRead(q, id, tokens, read);
				return ok(undefined);
			})
		);
	}

	/**
	 * The colours of the headers of a version's Declarations changed (DESIGN
	 * 8.3, 8.7), as the same code is coloured in each file: for each file's
	 * rows, by their place among them, the row's header, the old header of a
	 * signature change and the headers of what holds it, each laid over its
	 * lines (`header-colours.ts`), and empty where it is plain. Asked for
	 * apart from the rows, which never wait for it.
	 */
	async readDeclarationColours(
		id: ReportId,
		version: RevisionNumber
	): Promise<Result<readonly FileHeaderColours[], ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const found = await this.#declarations.of(snapshot, diff);
		if (!found.ok) return found;
		const sides = (path: RepoPath): SidePaths | undefined => {
			const file = diff.byPath.get(path)?.file;
			return file === undefined ? undefined : { old: file.old?.path, new: file.new?.path };
		};
		return ok(await this.#declarationColours.of(snapshot, sides, found.value));
	}

	/**
	 * The file a page names on one side of a version, by its path in the diff,
	 * whose old side is read at its old path, or with `exact` by its path on
	 * that side, any file of it.
	 */
	async #sideFile(
		snapshot: Snapshot,
		diff: Diff,
		side: Side,
		path: RepoPath,
		exact: boolean
	): Promise<Result<SideFile, ReportError>> {
		if (!exact) {
			const file = diff.byPath.get(path);
			if (file === undefined) return err({ kind: 'FileNotInDiff', path });
			const version = file.file[side];
			return version === undefined
				? err({ kind: 'PathNotFound', side, path })
				: ok({ path: version.path, blob: version.blob });
		}
		const blob = await snapshotBlob(snapshot, side, path);
		if (!blob.ok) return blob;
		return blob.value === undefined
			? err({ kind: 'PathNotFound', side, path })
			: ok({ path, blob: blob.value });
	}

	/**
	 * The names lines `first` to `last` of a file of a version use, each where
	 * it is written, to choose one to go to its definition (DESIGN 8.7).
	 */
	async readNames(
		id: ReportId,
		version: RevisionNumber,
		side: Side,
		path: RepoPath,
		exact: boolean,
		first: LineNumber,
		last: LineNumber
	): Promise<Result<NamesOnLines, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const file = await this.#sideFile(snapshot, diff, side, path, exact);
		if (!file.ok) return file;
		return ok(await this.#definitions.names(snapshot, file.value, first, last));
	}

	/**
	 * Where `name`, written on `line` of a file of a version, is defined,
	 * looked up on the side the line is on (DESIGN 8.7): ranked by nearness,
	 * with how far that side's index has got.
	 */
	async findDefinition(
		id: ReportId,
		version: RevisionNumber,
		side: Side,
		path: RepoPath,
		exact: boolean,
		line: LineNumber,
		name: CodeName,
		column?: TextColumn
	): Promise<Result<DefinitionAnswer, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const file = await this.#sideFile(snapshot, diff, side, path, exact);
		if (!file.ok) return file;
		const answer = await this.#definitions.find(
			snapshot,
			diff,
			side,
			file.value,
			line,
			name,
			column
		);
		if (!answer.ok || answer.value.found.kind !== 'found') return answer;
		// Each header coloured as its code, from colours already worked out: the peek never waits.
		const colourers = new Map<string, Promise<HeaderColourer | undefined>>();
		const candidates = await Promise.all(
			answer.value.found.candidates.map(async (candidate) => {
				const key = `${candidate.side}\u0000${candidate.path}`;
				let colourer = colourers.get(key);
				if (colourer === undefined) {
					colourer = this.#colours.headerColourer(snapshot, candidate.side, candidate.path, true);
					colourers.set(key, colourer);
				}
				const colour = await colourer;
				return {
					...candidate,
					colours: colour?.(candidate.header, candidate.first, candidate.last) ?? []
				};
			})
		);
		return ok({ ...answer.value, found: { ...answer.value.found, candidates } });
	}

	/**
	 * Where the definition of `name` that starts on `line` of the file at
	 * `path` on `side` of a version is used (DESIGN 8.7): grouped, ranked by
	 * nearness and cut to the search's limits, with how far that side's index
	 * has got.
	 */
	async findReferences(
		id: ReportId,
		version: RevisionNumber,
		side: Side,
		path: RepoPath,
		line: LineNumber,
		name: CodeName,
		limits: ReferenceLimits = {}
	): Promise<Result<ReferencesAnswer, ReportError>> {
		const shown = this.#db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const file = await this.#sideFile(snapshot, diff, side, path, true);
		if (!file.ok) return file;
		return this.#references.find(snapshot, diff, side, file.value, line, name, limits);
	}

	/** Declarations changed of the diff an agent reads (DESIGN 7.1), by file. */
	declarationsOf(page: LoadedReport): Promise<Result<FoundDeclarations, ReportError>> {
		return this.#declarations.of(page.snapshot, page.diff);
	}

	/** The changes since an earlier version of the Delve (DESIGN 6.5); see `Comparisons.changesSince`. */
	changesSince(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart
	): Promise<Result<ChangesSince, ReportError>> {
		return this.#comparisons.changesSince(id, version, start);
	}

	/** One file of the changes since an earlier version, by its path in the comparison. */
	readSinceFile(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		path: RepoPath
	): Promise<Result<SinceFileContent, ReportError>> {
		return this.#comparisons.readSinceFile(id, version, start, path);
	}

	/** The changes since as a view of the Delve (DESIGN 6.5); see `Comparisons.sinceView`. */
	sinceView(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart
	): Promise<Result<SinceViewContent, ReportError>> {
		return this.#comparisons.sinceView(id, version, start);
	}

	/**
	 * One part's lines in the changes since (DESIGN 6.5): the comparison's lines
	 * of the part's file, each change at home where the current version reads
	 * it, as `readPart` gives a part's. Its unchanged lines are opened from the
	 * current version, as a part's are. A binary file gives its sizes and an
	 * image its sides, as a part's do, its earlier side as it was then
	 * (`Comparisons.partFile`).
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
		const since = await this.#comparisons.partFile(id, version, start, path);
		if (!since.ok) return since;
		const { compared, file, lines, sides } = since.value;
		const part = await this.#partContext(id, version, view, group, path, assignments, step);
		if (!part.ok) return part;
		const { snapshot, diffFile, state, fresh, steps, sections } = part.value;
		const drawn = sincePartBlocks(
			{ file, blocks: lines.blocks },
			diffFile,
			{ group, step },
			state,
			view,
			fresh,
			compared.units,
			sections,
			steps
		);
		return ok({
			file,
			blocks: drawn.blocks,
			tooLarge: lines.tooLarge,
			nothingToTick: drawn.nothingToTick,
			sizes: sides.sizes,
			image: sides.image,
			language:
				diffFile.file.content.kind === 'text'
					? await this.#languageOfText(snapshot, diffFile)
					: undefined
		});
	}

	/**
	 * One side of an image of the revision numbered `version`, to show as a
	 * picture: the file at `path` in its diff, read from the snapshot by the
	 * path it has on that side. A side the file does not have is
	 * `PathNotFound`; one that is not an image the page shows, `NotAnImage`;
	 * one larger than `MAX_IMAGE_SIZE`, `ImageTooLarge`, from its size alone.
	 * In the changes since `since` (DESIGN 6.5), the old side is the file's
	 * earlier picture, read by its blob in the comparison (`Comparisons.earlierBlob`).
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
			return this.#comparisons.readSinceImage(id, version, since, side, path, apart);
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
		if (!mayHavePreview(there.path) || !isPlainFile(there)) {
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
		const image = previewImage(there.path, read.value.bytes);
		if (image === undefined) return err({ kind: 'NotAnImage', side, path });
		return ok(image);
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

	/** The colours of the fenced code blocks of both sides of a changed Markdown file (DESIGN 8.4). */
	readMarkdownColours(
		id: ReportId,
		version: RevisionNumber,
		path: RepoPath
	): Promise<Result<MarkdownColours, ReportError>> {
		return this.#colours.readMarkdownColours(id, version, path);
	}

	/** Searches the revision numbered `version` for `query` (DESIGN 8.3). */
	searchDiff(
		id: ReportId,
		version: RevisionNumber,
		view: ViewKind,
		query: SearchText,
		options: DiffSearchOptions,
		assignments?: string,
		compare?: SinceStart
	): Promise<Result<readonly PartMatches[], ReportError>> {
		return this.#search.searchDiff(id, version, view, query, options, assignments, compare);
	}

	/** The files of the revision numbered `version` whose paths match `name`, for Open file. */
	searchFiles(
		id: ReportId,
		version: RevisionNumber,
		name: string
	): Promise<Result<FileMatch[], ReportError>> {
		return this.#search.searchFiles(id, version, name);
	}

	/** Searches the whole repository as the revision numbered `version` has it (DESIGN 8.3). */
	searchRepository(
		id: ReportId,
		version: RevisionNumber,
		text: SearchText,
		matchCase: boolean,
		limits: { readonly timeLimitMs?: number; readonly stopWhen?: AbortSignal } = {}
	): Promise<Result<RepositoryMatches, ReportError>> {
		return this.#search.searchRepository(id, version, text, matchCase, limits);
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

	/**
	 * What is at each of some paths of one side of a loaded report's snapshot,
	 * from one `cat-file` call, without reading a file's bytes: for the MCP
	 * tools, to find which way of reading a path an agent meant.
	 */
	snapshotEntries(
		snapshot: Snapshot,
		side: Side,
		paths: readonly RepoPath[]
	): Promise<Result<ReadonlyMap<RepoPath, SnapshotEntry>, StoreError>> {
		return snapshotEntries(snapshot, side, paths);
	}

	/** Every file, symbolic link and submodule of one side of a loaded report's snapshot. */
	snapshotPaths(snapshot: Snapshot, side: Side): Promise<Result<readonly TreeEntry[], StoreError>> {
		return listSnapshotPaths(snapshot, side);
	}

	/**
	 * Lines `first` to `last` of one side of a loaded report's snapshot at that
	 * side's own path, any file of the tree, for the MCP tools; a file larger
	 * than `maxBytes` is `FileTooLarge`, from its size alone.
	 */
	snapshotLines(
		snapshot: Snapshot,
		side: Side,
		path: RepoPath,
		first: LineNumber,
		last: LineNumber,
		maxBytes: ByteSize
	): Promise<Result<SnapshotLines, LinesError | FileTooLarge>> {
		return readSnapshotLinesWithin(snapshot, side, path, first, last, maxBytes);
	}

	unfinishedComments(id: ReportId): Result<readonly SaveWriting[], ReportError> {
		return this.#db.read((q) => andThen(current(q, id), () => unfinishedOf(q, id)));
	}

	saveWriting(id: ReportId, writing: SaveWriting): Result<SaveWriting, ReportError> {
		return this.#db.write((q) => andThen(currentOpen(q, id), () => storeWriting(q, id, writing)));
	}

	/** Reads the one private draft, including comments anchored to earlier versions. */
	draftComments(id: ReportId): Result<readonly DraftComment[], ReportError> {
		return this.#db.read((q) => andThen(current(q, id), () => draftCommentsOf(q, id)));
	}

	/**
	 * Saves a comment, or a flag, on the version the reviewer saw, at the exact
	 * path in that side's tree. A flag needs no words; flagging lines that are
	 * flagged already gives back the flag they have, so there is never a second.
	 * Its lines may be in any text file of the version (DESIGN 8.7): one the
	 * diff does not change is the same on both sides, so its lines are taken
	 * only on the new side.
	 */
	async addDraftComment(
		id: ReportId,
		seen: RevisionNumber,
		anchor: CommentAnchor,
		body: string,
		kind: ThreadKind = 'comment',
		action?: DraftAction
	): Promise<Result<DraftComment, ReportError>> {
		if (!isThreadBody(kind, body)) return err({ kind: 'InvalidCommentBody' });
		if (anchor.last < anchor.first) return err({ kind: 'InvalidCommentRange' });
		// The Delve may have moved on since a successful write lost its reply.
		if (action !== undefined) {
			const saved = this.#db.read((q) => savedComment(q, id, action));
			if (!saved.ok) return saved;
			if (saved.value !== undefined) return ok(saved.value);
		}
		const found = this.#db.read((q) => currentAsSeen(q, id, seen));
		if (!found.ok) return found;
		const content = await this.#contentOf(found.value.report, found.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff, revision } = content.value;
		const file = diff.byPath.get(anchor.path);
		const fileInDiff = file !== undefined;
		const side = fileInDiff ? file.file[anchor.side] : { path: anchor.path };
		if (fileInDiff ? file.file.content.kind !== 'text' : anchor.side !== 'new') {
			return err({ kind: 'InvalidCommentRange' });
		}
		if (side === undefined) return err({ kind: 'InvalidCommentRange' });
		if (!fileInDiff) {
			// A symlink outside the diff is a path, not lines of code: it takes no comment.
			const entry = await snapshotEntry(snapshot, anchor.side, side.path);
			if (!entry.ok) return entry;
			if (entry.value.kind !== 'file' || entry.value.symlink) {
				return err({ kind: 'InvalidCommentRange' });
			}
		}
		// Only whether its last line is there is needed: the snapshot preserves the selected text.
		// It is counted only as far as that line, so a file of any size is cheap to check; a
		// file outside the diff is read as far, so a binary one is refused.
		const reach = await snapshotLinesReach(snapshot, anchor.side, side.path, anchor.last);
		if (!reach.ok) return reach;
		if (reach.value.lineCount !== undefined) return err({ kind: 'InvalidCommentRange' });
		return this.#db.write((q) =>
			saveCommentOnce(q, id, action, () =>
				andThen(currentAsSeen(q, id, seen), (now): Result<DraftComment, ReportError> => {
					if (now.revision.id !== revision.id) {
						return err({ kind: 'RevisionChangedWhileSaving', report: id });
					}
					const at = this.#clock.now();
					const place = { ...anchor, path: side.path };
					const insert = (): Result<DraftComment, ReportError> =>
						andThen(
							insertDraftComment(
								q,
								revision.id,
								kind,
								place,
								storedThreadBody(kind, body),
								at,
								fileInDiff
							),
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
			)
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
		body: string,
		action?: DraftAction
	): Result<DraftComment, ReportError> {
		if (!isThreadBody('flag', body)) return err({ kind: 'InvalidCommentBody' });
		return this.#db.write((q) =>
			saveCommentOnce(q, id, action, () =>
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

	/** Saves the draft's reply to a thread of an earlier review (DESIGN 6.3). */
	replyToThread(
		id: ReportId,
		seen: RevisionNumber,
		thread: ThreadId,
		body: string,
		action?: DraftAction
	): Promise<Result<DraftComment, ReportError>> {
		return this.#threads.reply(id, seen, thread, body, action);
	}

	/** Resolves a thread of an earlier review in the draft, opens it again, or takes that back. */
	resolveThread(
		id: ReportId,
		seen: RevisionNumber,
		thread: ThreadId,
		resolved: boolean | undefined,
		action?: DraftAction
	): Promise<Result<readonly ShownResolution[], ReportError>> {
		return this.#threads.resolve(id, seen, thread, resolved, action);
	}

	/** A thread's change (DESIGN 6.5), for a page that shows `version` or a finished review. */
	threadChange(
		id: ReportId,
		version: RevisionNumber,
		thread: ThreadId,
		review?: ReviewNumber
	): Promise<Result<ThreadChangeContent, ReportError>> {
		return this.#threads.change(id, version, thread, review);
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
		body: string,
		action?: DraftAction
	): Result<OverallReview, ReportError> {
		if (!isOverallReviewBody(body)) return err({ kind: 'InvalidOverallReview' });
		const words = storedOverallReview(body);
		return this.#db.write((q) =>
			andThen(currentOpen(q, id), () =>
				andThen(draftSummaryOf(q, id), (found): Result<OverallReview, ReportError> => {
					if (found.edits !== edits && !followsOwnSave(q, id, action))
						return err({ kind: 'OverallReviewChanged' });
					if (found.body === words) return ok(found);
					const at = this.#clock.now();
					writeDraftSummary(q, id, words, at, action);
					touchReport(q, id, at);
					return draftSummaryOf(q, id);
				})
			)
		);
	}

	/** What finishing the draft now would hand over (DESIGN 8.6); see `ReviewFinishing.previewReview`. */
	previewReview(id: ReportId, seen: RevisionNumber): Promise<Result<ReviewPreview, ReportError>> {
		return this.#reviewFinishing.previewReview(id, seen);
	}

	/** Finishes the draft as the report's next review (DESIGN 6.3), as the page showed it. */
	finishReview(
		id: ReportId,
		seen: RevisionNumber,
		shown: ShownDraft,
		options: FinishOptions = {},
		action?: DraftAction
	): Promise<Result<JustFinished, ReportError>> {
		return this.#reviewFinishing.finishReview(id, seen, shown, options, action);
	}

	/** The pull request's published comments, independent of the local review. */
	async discussion(id: ReportId): Promise<Result<DiscussionView, ReportError>> {
		const found = this.#db.read((q) => current(q, id));
		if (!found.ok) return found;
		const { report, revision } = found.value;
		if (report.source.kind !== 'github') return err({ kind: 'NotAPullRequest' });
		const ref = report.source.pullRequest;
		const limited = await this.#pullRequestChecks.rateLimited(ref.repository.host);
		if (limited !== undefined) return err(limited);
		const now = this.#clock.now();
		const answer = await readDiscussion(
			this.#github,
			ref,
			revision.number,
			revision.headCommit,
			now
		);
		if (!answer.ok) this.#pullRequestChecks.noteRateLimit(answer.error, now);
		return answer;
	}

	/**
	 * Whether the person signed in to GitHub now opened the Delve's pull
	 * request, so the review panel offers no approval GitHub would refuse
	 * (DESIGN 8.6); see `PullRequestChecks.authorship`.
	 */
	async pullRequestAuthorship(id: ReportId): Promise<Result<PullRequestAuthorship, ReportError>> {
		const found = this.#db.read((q) => current(q, id));
		if (!found.ok) return found;
		const { source } = found.value.report;
		if (source.kind !== 'github') return err({ kind: 'NotAPullRequest' });
		return ok(await this.#pullRequestChecks.authorship(source.pullRequest));
	}

	/** Finishes the draft and posts it to the Delve's pull request as one GitHub review (DESIGN 8.6). */
	postReview(
		id: ReportId,
		seen: RevisionNumber,
		shown: ShownDraft,
		posting: GitHubPosting,
		action?: DraftAction
	): Promise<Result<JustFinished, ReportError>> {
		return this.#reviewFinishing.postReview(id, seen, shown, posting, action);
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

	/** Notes that a finished review was handed over once more, copied or read by an agent. */
	noteHandover(
		id: ReportId,
		number: ReviewNumber,
		destination: 'clipboard' | 'agent'
	): Result<void, ReportError> {
		return this.#reviewFinishing.noteHandover(id, number, destination);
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

	/** The colours of lines of the file at `path` in the revision numbered `version`, by language (DESIGN 8.3). */
	readColours(
		id: ReportId,
		version: RevisionNumber,
		path: RepoPath,
		wanted: Readonly<Record<Side, readonly LineSpan[]>>,
		exact = false,
		since?: SinceStart,
		apart = false
	): Promise<Result<PartColours, ReportError>> {
		return this.#colours.readColours(id, version, path, wanted, exact, since, apart);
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
		if (closed.ok) void this.#openUpdate.forget(id);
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
		await this.#openUpdate.forget(id);
		// A pull request's downloads go with its Delve, collected with its
		// snapshots; only its own, since another pull request's may be a moment
		// old, for a Delve not recorded yet, and tidying sees to the rest.
		const key = pullRequest === undefined ? undefined : fetchKey(pullRequest);
		for (const storeId of key === undefined ? [] : stores) {
			const store = await openStore(this.#dataDirectory, storeId);
			if (store.ok) await forgetPullRequestFetches(store.value, (kept) => kept.key === key);
		}
		return ok(await this.#housekeeping.freeDeleted(removed.value, stores));
	}

	/** Whether the report's source has moved on since its current revision (DESIGN 6.2). */
	checkForChanges(id: ReportId, seen?: RevisionNumber): Promise<Result<ChangeCheck, ReportError>> {
		return this.#openUpdate.checkForChanges(id, seen);
	}

	/** Brings an open report up to date with its source, when asked (DESIGN 6.2). */
	update(id: ReportId): Promise<Result<UpdateOutcome, ReportError>> {
		return this.#openUpdate.update(id);
	}

	/** Links the version shown to a matching GitHub pull request. */
	linkPullRequest(
		id: ReportId,
		seen: RevisionNumber,
		pullRequest: PullRequestRef
	): Promise<Result<ReportSummary, ReportError>> {
		return this.#openUpdate.linkPullRequest(id, seen, pullRequest);
	}

	/** Removes snapshots nothing has referred to for the grace period, then collects their stores. */
	removeUnusedSnapshots(): Promise<Result<readonly StoredSnapshot[], ReportError>> {
		return this.#housekeeping.removeUnusedSnapshots();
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
				measured: databaseSizeOf(q),
				storeOf: new Map(
					everyReport(q).flatMap((row) => (row.ok ? [[row.value.id, row.value.store]] : []))
				)
			})
		);
		if (!found.ok) return found;
		const { sizes, stores, measured: database, storeOf } = found.value;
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
			database:
				database === undefined
					? undefined
					: { onDisk: database.onDisk, measuredAt: database.measuredAt },
			code:
				database?.code === undefined
					? undefined
					: { onDisk: database.code, measuredAt: database.measuredAt },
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

	/** Tidies the stores now and then (DESIGN 9.1); see `Housekeeping.tidyStores`. */
	tidyStores(): Promise<Result<readonly StoreId[], ReportError>> {
		return this.#housekeeping.tidyStores();
	}

	/** Collects the stores Delves were deleted from once their grace period has passed. */
	collectFreedStores(): Promise<Result<readonly StoreId[], ReportError>> {
		return this.#housekeeping.collectFreedStores();
	}

	/** Queues for `collectFreedStores` every store whose newest pack is younger than the grace period. */
	queueRecentlyPackedStores(): Promise<readonly StoreId[]> {
		return this.#housekeeping.queueRecentlyPackedStores();
	}

	// --- Inside -------------------------------------------------------------------

	#logOnce(line: string): void {
		if (this.#logged.has(line)) return;
		this.#logged.add(line);
		this.#log(line);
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
