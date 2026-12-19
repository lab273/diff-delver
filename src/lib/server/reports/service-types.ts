/**
 * What the report service's methods take and give (`report-service.ts`): the
 * options it is opened with and the results its routes, the MCP tools and the
 * command read. `index.ts` exports those its callers need.
 */
import type { CodeReader } from '../code/code-reader.ts';
import type { ColourWorker } from '../highlight/colour-worker.ts';
import type { TreeIndexOptions } from '../code/tree-index.ts';
import type { ThreadToday, TimelineVersion } from '#lib/core/reports/timeline.ts';
import type {
	MatchingFile,
	SearchStopped,
	ShownMatchLine
} from '#lib/core/search/repository-search.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { Clock } from '#lib/core/clock.ts';
import type { LastFetch } from '#lib/core/history/history-words.ts';
import type { AutoIgnored } from '#lib/core/diff/auto-ignore.ts';
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import type { Diff, DiffFile } from '#lib/core/diff/diff.ts';
import type { ImageFormat, NotImageKind } from '#lib/core/image/image-format.ts';
import type { Dimensions } from '#lib/core/image/image-words.ts';
import type { GroupKey } from '#lib/core/diff/slices.ts';
import type { LineNumber } from '#lib/core/line-number.tiny.ts';
import type { PartBlock } from '#lib/core/viewer/part-lines.ts';
import type { MatchCount } from '#lib/core/search/match-count.tiny.ts';
import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
import type { Language } from '#lib/core/highlight/language.ts';
import type { PlainReason } from '#lib/server/highlight/file-colours.ts';
import type { AssignmentState } from '#lib/core/diff/state.ts';
import type { IdSource } from '#lib/core/ids.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { NextSource, NothingLeft } from '#lib/core/reports/nothing-left.ts';
import type { Report, ReportState, Revision, Section } from '#lib/core/reports/report.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import type { Revision as GitRevision } from '#lib/core/revision.tiny.ts';
import type { TextForAgent } from '#lib/core/text-for-agent.tiny.ts';
import type { SectionReferences } from '#lib/core/reports/section-requests.ts';
import type { AgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
import type { SummariesRead } from '#lib/core/review/summary-read.ts';
import type { OrderStep } from '#lib/core/order-step.tiny.ts';
import type { RangeSet } from '#lib/core/range-set.ts';
import type { ReadingOrders } from '#lib/core/reports/reading-order.ts';
import type { DraftCommentId } from '#lib/core/draft-comment-id.tiny.ts';
import type { EditCount } from '#lib/core/edit-count.tiny.ts';
import type { CommentAnchor, DraftComment } from '#lib/core/review/draft-comment.ts';
import type { OverallReview } from '#lib/core/review/overall-review.ts';
import type { EarlierThread } from '#lib/core/review/threads.ts';
import type { ThreadChangeOutcome } from '#lib/core/review/thread-change.ts';
import type { ThreadId } from '#lib/core/thread-id.tiny.ts';
import type { AgentNote, EarlierNotes } from '#lib/core/review/agent-note.ts';
import type { SinceChoice } from '#lib/core/since/since-choices.ts';
import type { FinishedReview } from '#lib/core/review/review-export.ts';
import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
import type { Progress } from '#lib/core/review/progress.ts';
import type { ReviewedMarks } from '#lib/core/review/reviewed-marks.ts';
import type { AgentRequest, RequestAnchor } from '#lib/core/review/agent-request.ts';
import type { ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { SnapshotId } from '#lib/core/snapshot-id.tiny.ts';
import type { RemoteName } from '#lib/core/history/remote-name.tiny.ts';
import type { GitHubRepository } from '#lib/core/github/github-repository.ts';
import type {
	PullRequestChange,
	PullRequestRef,
	PullBranches,
	PullRequestStatus
} from '#lib/core/github/pull-request.ts';
import type { GitHubAccess, OpenPullRequests } from '../sources/github/index.ts';
import type { UnitSet } from '#lib/core/diff/unit-set.ts';
import type { SectionId } from '#lib/core/section-id.tiny.ts';
import type { UpdateSummary } from '#lib/core/update/update-summary.ts';
import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
import type { StoreId } from '#lib/core/store-id.tiny.ts';
import type { FileCount } from '#lib/core/file-count.tiny.ts';
import type { SnapshotCount } from '#lib/core/snapshot-count.tiny.ts';
import type { UnitCount } from '#lib/core/unit-count.tiny.ts';
import type { Branches, RepositoryOptions, SourceCandidate } from '../sources/git/index.ts';
import type { Snapshot } from '../store/index.ts';
import type { SinceFile, SourceMovement } from '#lib/core/since/since-files.ts';
import type { SinceBlock } from '#lib/core/since/since-lines.ts';
import type { DelveDiskUsage } from '#lib/core/disk-usage/delve-sizes.ts';
import type { ReportError } from './report-error.ts';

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
	/**
	 * How trees' definitions are indexed (DESIGN 8.7): the most files a tree
	 * may have and be indexed, `MOST_INDEXED_FILES` by default; tests give a
	 * small one, and may hold an index part way.
	 */
	readonly codeIndex?: TreeIndexOptions;
	/** Borrowed grammar workers. The caller owns their lifetime. All result caches stay local. */
	readonly sharedWorkers?: { readonly code: CodeReader; readonly colour: ColourWorker };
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
	readonly pullRequest:
		| (PullRequestRef & {
				readonly branches?: PullBranches | undefined;
				readonly status: PullRequestStatus | undefined;
		  })
		| undefined;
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
	/** What codebase exploration has kept of the code it read, when last measured (DESIGN 8.7, 9.1). */
	readonly code: MeasuredSize | undefined;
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

/** Everything a report page needs, read from the database and the store only. */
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
	| { readonly kind: 'unavailable-vector'; readonly problem: string; readonly size: ByteSize }
	| {
			readonly kind: 'image';
			readonly drawable?: true;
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

/** Whether an open report's source has moved on since its current revision. */
export type SourceCheck =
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
	/**
	 * The review the page means to finish, the next one it shows: refused
	 * when another was finished since. Left out, whichever is next.
	 */
	readonly review?: ReviewNumber;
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
