import { MAX_COMMENT_LENGTH } from '#lib/core/review/draft-comment.ts';
import { MAX_OVERALL_REVIEW_LENGTH } from '#lib/core/review/overall-review.ts';
import { formatCount } from '#lib/core/viewer/words.ts';
import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
/**
 * Everything the report service can fail with, each with a message for the
 * reviewer that says what happened and what to do next.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { DuplicateFilePath } from '#lib/core/diff/diff.ts';
import { describeDiffOutputError, type DiffOutputError } from '#lib/core/diff/diff-output-error.ts';
import {
	describeComparisonTooLarge,
	describeDiffTooLarge,
	type ComparisonTooLarge,
	type DiffTooLarge
} from '#lib/core/diff/diff-too-large.ts';
import { shownRepoPath } from '#lib/core/shown-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { describeSectionProblem, type SectionProblem } from '#lib/core/reports/section-requests.ts';
import { describeStepProblem, type StepProblem } from '#lib/core/reports/reading-order.ts';
import type { SectionId } from '#lib/core/section-id.tiny.ts';
import { describeNoteProblem, type NoteProblem } from '#lib/core/review/agent-note.ts';
import { MAX_QUESTION_LENGTH } from '#lib/core/review/agent-request.ts';
import { describeMarkError, type MarkError } from '#lib/core/review/mark-reviewed.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import {
	describeStoredStateMismatch,
	type StoredStateMismatch
} from '#lib/core/storage/stored-units.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import { MAX_IMAGE_SIZE } from '#lib/core/image/image-format.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { describeTooLarge } from '#lib/core/image/image-words.ts';
import { describeDatabaseError, type DatabaseError } from '../db/index.ts';
import {
	describeLinesError,
	type FileIsBinary,
	type FileTooLarge,
	type PathIsDirectory,
	type PathIsSubmodule,
	type PathNotFound
} from '../store/index.ts';
import { describeGitSourceError, type GitSourceError } from '../sources/git/index.ts';
import {
	describeGitHubSourceError,
	describeNotAPullRequest,
	describeReviewNotPosted,
	type GitHubSourceError,
	type NotAPullRequest,
	type ReviewNotPosted
} from '../sources/github/index.ts';

/** No report has this id: it was deleted, or the link is wrong. */
export interface ReportNotFound {
	readonly kind: 'ReportNotFound';
	readonly report: ReportId;
}

/** The report is closed, so its breakdown and marks cannot change. */
export interface ReportClosed {
	readonly kind: 'ReportClosed';
	readonly report: ReportId;
}

/** A closed report cannot reopen while another report of the same source is open. */
export interface AnotherReportOpen {
	readonly kind: 'AnotherReportOpen';
	readonly report: ReportId;
	readonly open: ReportId;
}

/** A report with no revision, which the service never makes: the database was changed by hand. */
export interface ReportHasNoRevision {
	readonly kind: 'ReportHasNoRevision';
	readonly report: ReportId;
}

/** The folder the report was opened in now holds a different repository. */
export interface RepositoryReplaced {
	readonly kind: 'RepositoryReplaced';
	readonly path: AbsolutePath;
}

/**
 * A new revision of the report appeared each time a change was about to be
 * saved, so the change was not saved: it was made against a diff that is no
 * longer the report's current one.
 */
export interface RevisionChangedWhileSaving {
	readonly kind: 'RevisionChangedWhileSaving';
	readonly report: ReportId;
}

/**
 * A change was asked for on a version of the report that is no longer its
 * current one: the diff was updated after the caller last looked at it. Nothing
 * was changed, since the change was meant for what the caller saw.
 */
export interface VersionOutOfDate {
	readonly kind: 'VersionOutOfDate';
	readonly report: ReportId;
	/** The version the caller saw. */
	readonly seen: RevisionNumber;
	/** The report's current version. */
	readonly current: RevisionNumber;
}

/**
 * A change was asked for on a version newer than any the report has, which no
 * page or agent could have seen. Nothing was changed.
 */
export interface VersionNotFound {
	readonly kind: 'VersionNotFound';
	readonly report: ReportId;
	/** The version the caller named. */
	readonly seen: RevisionNumber;
	/** The report's current version, its newest. */
	readonly current: RevisionNumber;
}

/**
 * The report's saved snapshot is gone from the data folder (its store or its
 * snapshot was deleted or moved), so the report cannot be shown or changed.
 */
export interface SnapshotGone {
	readonly kind: 'SnapshotGone';
	readonly report: ReportId;
	/** The report's source in plain words. */
	readonly source: ReviewerMessage;
	/** Whether the report is still open, so that opening its source again replaces it. */
	readonly open: boolean;
}

/**
 * A part was asked for that the version does not have: its file has no changes
 * in that group. The page that asked shows a breakdown that has changed since.
 */
export interface PartNotFound {
	readonly kind: 'PartNotFound';
	readonly path: RepoPath;
}

/** A file's side asked for as a picture is not an image the page shows (DESIGN 8.4). */
export interface NotAnImage {
	readonly kind: 'NotAnImage';
	readonly side: Side;
	readonly path: RepoPath;
}

/** A file's side asked for as a picture is larger than the page shows (`MAX_IMAGE_SIZE`). */
export interface ImageTooLarge {
	readonly kind: 'ImageTooLarge';
	readonly side: Side;
	readonly path: RepoPath;
	readonly size: ByteSize;
}

/**
 * The changes since a version, or since a review, were asked for where there
 * are none to show: that version is the current one, as a review finished on
 * it is, so nothing has changed since (DESIGN 6.5).
 */
export interface NothingSince {
	readonly kind: 'NothingSince';
	readonly report: ReportId;
	/** The version asked to compare with. */
	readonly from: RevisionNumber;
	/** The review that version was asked for by, when it was. */
	readonly review: ReviewNumber | undefined;
}

/**
 * Two versions of a Delve whose snapshots are in different stores, so their
 * code cannot be compared; diff delver keeps a Delve's versions in one store,
 * so this means its data folder was changed by hand.
 */
export interface VersionsApart {
	readonly kind: 'VersionsApart';
	readonly report: ReportId;
	readonly from: RevisionNumber;
	readonly current: RevisionNumber;
}

/** A file asked for is not among the changes since a version: it did not change since. */
export interface FileNotChangedSince {
	readonly kind: 'FileNotChangedSince';
	readonly path: RepoPath;
	readonly from: RevisionNumber;
}

/**
 * A file's earlier side in the changes since is no longer in the store, even
 * after the comparison was made again (DESIGN 6.5).
 */
export interface EarlierFileGone {
	readonly kind: 'EarlierFileGone';
	readonly path: RepoPath;
	readonly from: RevisionNumber;
}

/** `upsertSections` was refused; nothing changed. */
export interface SectionsRefused {
	readonly kind: 'SectionsRefused';
	readonly problems: readonly SectionProblem[];
}

/** `setReadingOrder` was refused; nothing changed. */
export interface ReadingOrderRefused {
	readonly kind: 'ReadingOrderRefused';
	readonly problems: readonly StepProblem[];
}

/** `setReadingOrder` named a section the version does not have. */
export interface ReadingOrderSectionUnknown {
	readonly kind: 'ReadingOrderSectionUnknown';
	readonly section: string;
	readonly known: readonly SectionId[];
}

/** `addNotes` was refused; nothing changed. */
export interface NotesRefused {
	readonly kind: 'NotesRefused';
	readonly problems: readonly NoteProblem[];
}

export type ReportError =
	| DatabaseError
	| GitSourceError
	| GitHubSourceError
	| DiffOutputError
	| DiffTooLarge
	| ComparisonTooLarge
	| StoredStateMismatch
	| DuplicateFilePath
	| MarkError
	| ReportNotFound
	| ReportClosed
	| AnotherReportOpen
	| ReportHasNoRevision
	| RepositoryReplaced
	| {
			readonly kind: 'CannotLinkPullRequest';
			readonly reason: 'duplicate' | 'linked' | 'closed' | 'merged' | 'moved' | 'base' | 'head';
	  }
	| RevisionChangedWhileSaving
	| VersionOutOfDate
	| { readonly kind: 'SortingChanged' }
	| { readonly kind: 'AssignmentsChanged' }
	| VersionNotFound
	| SnapshotGone
	| SectionsRefused
	| ReadingOrderRefused
	| ReadingOrderSectionUnknown
	| NotesRefused
	/** The Delve has no agent note with that id on any version. */
	| { readonly kind: 'NoteNotFound' }
	/** There is no request to the agent with that id, in this Delve or any. */
	| { readonly kind: 'RequestNotFound' }
	/** A question that is blank or too long, or about lines, a file or a section the version does not have. */
	| { readonly kind: 'InvalidRequest'; readonly reason: 'question' | 'anchor' }
	/** The reviewer cancelled the request, so it takes no answer. */
	| { readonly kind: 'RequestCancelled' }
	/** An answer that is blank, too long, points at code that is not there, or is one too many. */
	| { readonly kind: 'AnswerRefused'; readonly problems: readonly string[] }
	/** Only an answered request about lines can be promoted into the draft. */
	| { readonly kind: 'RequestNotPromotable'; readonly reason: 'unanswered' | 'not-on-lines' }
	| PartNotFound
	| { readonly kind: 'InvalidCommentRange' }
	| { readonly kind: 'InvalidCommentBody' }
	/** The Delve's draft has no comment with that id: it was deleted, as from another tab. */
	| { readonly kind: 'CommentNotFound' }
	/** The comment's words were changed since the caller read it, as from another tab. */
	| { readonly kind: 'CommentChanged' }
	/** The overall review's words are longer than it holds. */
	| { readonly kind: 'InvalidOverallReview' }
	/** The overall review's words were changed since the caller read them, as from another tab. */
	| { readonly kind: 'OverallReviewChanged' }
	/** The draft holds other comments, or other words, than the page that finished it showed. */
	| { readonly kind: 'DraftChanged' }
	/** The comments the page showed were finished since, as review `number`, as from another tab. */
	| { readonly kind: 'CommentsFinished'; readonly number: ReviewNumber }
	/**
	 * Review `number` was finished since the page showed the review it meant
	 * to finish, the one before it or earlier, as from another tab.
	 */
	| { readonly kind: 'ReviewFinishedSince'; readonly number: ReviewNumber }
	/** The comment was finished as part of review `number`, so it is no longer in the draft. */
	| { readonly kind: 'CommentFinished'; readonly number: ReviewNumber }
	/** The report has no finished review with that number. */
	| { readonly kind: 'ReviewNotFound'; readonly number: ReviewNumber }
	/** The Delve has no thread from an earlier review with that id, or none on the version shown. */
	| { readonly kind: 'ThreadNotFound' }
	/** The draft already has a reply to that thread, to edit instead. */
	| { readonly kind: 'ThreadReplied' }
	| PathNotFound
	| PathIsDirectory
	| PathIsSubmodule
	| FileIsBinary
	| NotAnImage
	| ImageTooLarge
	| FileTooLarge
	| ReviewNotPosted
	| NotAPullRequest
	| NothingSince
	| VersionsApart
	| FileNotChangedSince
	| EarlierFileGone;

function sideName(side: Side): string {
	switch (side) {
		case 'old':
			return 'the old version';
		case 'new':
			return 'the new version';
	}
}

/** What happened and what to do next, for the reviewer. */
export function describeReportError(error: ReportError): ReviewerMessage {
	switch (error.kind) {
		case 'ReportNotFound':
			return reviewerMessage(
				'This Delve is not in diff delver any more: it may have been deleted. Go to the list of Delves to find the one you want, or open its changes again.'
			);
		case 'ReportClosed':
			return reviewerMessage(
				'This Delve is closed, so it can be read but not changed. Reopen it to carry on with it.'
			);
		case 'AnotherReportOpen':
			return reviewerMessage(
				'This Delve cannot be reopened while another Delve for the same changes is open. Carry on in that one, or close it first.'
			);
		case 'ReportHasNoRevision':
			return reviewerMessage(
				'This Delve has no saved version of its changes, so the database has been changed by hand or damaged. Delete it from the list of Delves and open its changes again.'
			);
		case 'RepositoryReplaced':
			return reviewerMessage(
				`${error.path} now holds a different repository from the one this Delve was opened in, so its changes cannot be checked. Open the changes again from the repository you want to review.`
			);
		case 'CannotLinkPullRequest':
			return reviewerMessage(
				{
					duplicate:
						'Another open Delve already follows this pull request. Continue there, or close it before linking this Delve.',
					linked: 'This Delve already follows a different pull request. Reload to see it.',
					closed:
						'This pull request is closed. Reopen it on GitHub or choose an open pull request.',
					merged: 'This pull request has already been merged. Choose an open pull request.',
					moved: 'The pull request changed while its files were being checked. Try linking again.',
					base: 'The pull request starts from different files. Check its base branch or open the pull request in a separate Delve.',
					head: 'The files on the pull request’s branch differ from this version. Push any missing changes or check the pull request address.'
				}[error.reason]
			);
		case 'RevisionChangedWhileSaving':
			return reviewerMessage(
				'The Delve was updated while your change was being saved, so it was not saved: it was made on a version of the Delve that is no longer current. Reload the page to see the new version, then make the change again.'
			);
		case 'SortingChanged':
			return reviewerMessage(
				'The agent’s sorting changed. Check the refreshed section before marking it again.'
			);
		case 'AssignmentsChanged':
			return reviewerMessage(
				'The sections may have changed. Wait for the page to refresh them, then try again.'
			);
		case 'VersionOutOfDate':
			return reviewerMessage(
				`This Delve was updated to version ${String(error.current)} after you last looked at it, so nothing was changed: what you did was meant for version ${String(error.seen)}. Show the new version first, then do it again there.`
			);
		case 'VersionNotFound':
			return reviewerMessage(
				`This Delve has no version ${String(error.seen)}: its newest is version ${String(error.current)}, so nothing was changed. Reload the page to see the current version, then do it again there.`
			);
		case 'SnapshotGone':
			return reviewerMessage(
				error.open
					? `The saved copy of this Delve's changes is gone from diff delver's data folder (it was deleted or moved), so the diff cannot be shown. Open ${error.source} again to start a new Delve; this one will then be closed.`
					: `The saved copy of this Delve's changes is gone from diff delver's data folder (it was deleted or moved), so the diff cannot be shown, and nothing can bring it back. Delete it from the list of Delves.`
			);
		case 'SectionsRefused':
			return reviewerMessage(
				`The sections were not changed: ${error.problems.map(describeSectionProblem).join(' ')}`
			);
		case 'ReadingOrderRefused':
			return reviewerMessage(
				`The reading order was not changed: ${error.problems.map(describeStepProblem).join(' ')}`
			);
		case 'ReadingOrderSectionUnknown':
			return reviewerMessage(
				`There is no section ${JSON.stringify(error.section)} in this version, so its reading order was not changed.`
			);
		case 'NotesRefused':
			return reviewerMessage(
				`The notes were not added: ${error.problems.map(describeNoteProblem).join(' ')}`
			);
		case 'RequestNotFound':
			return reviewerMessage(
				'This question for the agent is no longer in this Delve. Reload the page to see the questions there are now.'
			);
		case 'InvalidRequest':
			return reviewerMessage(
				error.reason === 'question'
					? `Write a question of at most ${String(MAX_QUESTION_LENGTH)} characters, or choose one of the ready-made ones.`
					: 'What this question is about is not in this version of the Delve. Ask about lines, a file or a section the page shows.'
			);
		case 'RequestCancelled':
			return reviewerMessage('This question was cancelled, so it takes no answer.');
		case 'AnswerRefused':
			return reviewerMessage(`The answer was not saved: ${error.problems.join(' ')}`);
		case 'RequestNotPromotable':
			return reviewerMessage(
				error.reason === 'unanswered'
					? 'This question has no answer yet, so there is nothing to add to your review.'
					: 'Only a question about lines can go into your review, since a comment is on lines.'
			);
		case 'NoteNotFound':
			return reviewerMessage(
				'This agent note is no longer in this Delve: the agent replaced its notes since this page read them. Reload the page to see the notes there are now.'
			);
		case 'DuplicateFilePath':
			return reviewerMessage(
				`git listed ${shownRepoPath(error.path)} twice in one diff, which it never does, so diff delver read its output wrongly. Please report this as a bug.`
			);
		case 'StoredStateMismatch':
			return describeStoredStateMismatch(error);
		case 'InvalidCommentRange':
			return reviewerMessage(
				'Those lines are unavailable on that side of this file. Choose a range from the lines in the diff.'
			);
		case 'InvalidCommentBody':
			return reviewerMessage(`Write a comment of up to ${String(MAX_COMMENT_LENGTH)} characters.`);
		case 'CommentChanged':
			return reviewerMessage(
				'This comment’s words were changed since this page read them, perhaps in another tab, so nothing was changed here. Look at its words as they are now, then do it again if you still want to.'
			);
		case 'CommentNotFound':
			return reviewerMessage(
				'This comment is no longer in your draft: it was deleted, perhaps in another tab, so nothing was changed. If you still want what you wrote, copy it and write it as a new comment.'
			);
		case 'InvalidOverallReview':
			return reviewerMessage(
				`Write an overall review of up to ${formatCount(MAX_OVERALL_REVIEW_LENGTH)} characters.`
			);
		case 'OverallReviewChanged':
			return reviewerMessage(
				'Your overall review was changed since this page read it, perhaps in another tab, so nothing was changed here. Look at its words as they are now, then save again if you still want yours in their place.'
			);
		case 'DraftChanged':
			return reviewerMessage(
				'Your draft changed since this page showed it, perhaps in another tab, so the review was not finished. Look at what it will hand over now, then finish it again.'
			);
		case 'CommentsFinished':
			return reviewerMessage(
				`These comments were finished already, as review ${String(error.number)}, perhaps in another tab, so nothing more was finished. Review ${String(error.number)} is listed under Finished reviews, to copy or read.`
			);
		case 'ReviewFinishedSince':
			return reviewerMessage(
				`Review ${String(error.number)} was finished since, perhaps in another tab, so nothing more was finished here. Review ${String(error.number)} is listed under Finished reviews; finish again only if you mean another review after it.`
			);
		case 'CommentFinished':
			return reviewerMessage(
				`This comment was finished as part of review ${String(error.number)}, perhaps in another tab, so it can no longer be changed and nothing was changed. If you want to add to it, write a new comment: it starts the next review.`
			);
		case 'ThreadNotFound':
			return reviewerMessage(
				'That comment from an earlier review is not on this version of the Delve. Reload the page to see the comments it has.'
			);
		case 'ThreadReplied':
			return reviewerMessage(
				'Your draft already has a reply to this comment, perhaps written in another tab. Edit that reply instead; reload the page if you cannot see it.'
			);
		case 'ReviewNotFound':
			return reviewerMessage(
				`This Delve has no review ${String(error.number)}. Its finished reviews are listed beside the draft.`
			);
		case 'NothingSince':
			return reviewerMessage(
				error.review === undefined
					? `Version ${String(error.from)} is this Delve's current version, so there is nothing to compare it with. Choose an earlier version.`
					: `Review ${String(error.review)} was finished on version ${String(error.from)}, which is this Delve's current version, so nothing has changed since it. Once the Delve is updated, its changes since review ${String(error.review)} can be shown.`
			);
		case 'VersionsApart':
			return reviewerMessage(
				`Version ${String(error.from)} and version ${String(error.current)} of this Delve are kept in different copies of the repository in diff delver's data folder, so their code cannot be compared. Read version ${String(error.current)}'s whole diff instead.`
			);
		case 'FileNotChangedSince':
			return reviewerMessage(
				`${shownRepoPath(error.path)} did not change since version ${String(error.from)}, so it is not among the changes since then. Reload the page to see the files that did.`
			);
		case 'EarlierFileGone':
			return reviewerMessage(
				`${shownRepoPath(error.path)} as it was in version ${String(error.from)} is no longer in diff delver's copy of this Delve, so it cannot be compared with how it is now. Show the whole diff to see its change.`
			);
		case 'PartNotFound':
			return reviewerMessage(
				`This part of ${shownRepoPath(error.path)} is not where the page showed it any more: the Delve was sorted again since. Reload the page to see where it is now.`
			);
		case 'PathNotFound':
		case 'PathIsDirectory':
		case 'PathIsSubmodule':
		case 'FileIsBinary':
			return describeLinesError(error);
		case 'NotAnImage':
			return reviewerMessage(
				`${shownRepoPath(error.path)} in ${sideName(error.side)} is not an image diff delver can show: only PNG, JPEG, GIF, WebP and SVG files are shown as pictures. Its change is still listed, and can be marked as reviewed.`
			);
		case 'ImageTooLarge': {
			const tooLarge = describeTooLarge(error.size, MAX_IMAGE_SIZE);
			return reviewerMessage(
				`${shownRepoPath(error.path)} in ${sideName(error.side)} is too large to show as a picture: ${tooLarge.size}, and diff delver shows images of up to ${tooLarge.largest}. Open it in another program to look at it.`
			);
		}
		case 'FileTooLarge': {
			const tooLarge = describeTooLarge(error.size, error.limit);
			return reviewerMessage(
				`${shownRepoPath(error.path)} in ${sideName(error.side)} is too large for diff delver to read its lines: ${tooLarge.size}, and it reads files of up to ${tooLarge.largest}. Its changes are still shown; open the file in your editor to read the rest.`
			);
		}
		case 'FileNotInDiff':
		case 'NothingToMark':
			return describeMarkError(error);
		case 'NonUtf8Path':
		case 'MalformedRawListing':
		case 'MalformedPatch':
		case 'PatchCountMismatch':
		case 'PatchMismatch':
			return describeDiffOutputError(error);
		case 'DiffTooLarge':
			return describeDiffTooLarge(error);
		case 'ComparisonTooLarge':
			return describeComparisonTooLarge(error);
		case 'DatabaseUnusable':
		case 'NotADatabase':
		case 'DatabaseCorrupt':
		case 'DatabaseTooNew':
		case 'MigrationFailed':
		case 'DatabaseBusy':
		case 'StoredRowInvalid':
		case 'DatabaseFailed':
			return describeDatabaseError(error);
		case 'UnresolvedConflict':
		case 'NoWorkingTree':
		case 'UnknownRevision':
		case 'NoCommitsYet':
		case 'ShallowHistory':
		case 'NoCommonHistory':
		case 'PartialCloneMissing':
		case 'DataFolderIsWorkTree':
		case 'GitNotFound':
		case 'GitTooOld':
		case 'NoSuchDirectory':
		case 'NotARepository':
		case 'DubiousOwnership':
		case 'BadRevision':
		case 'MissingObject':
		case 'GitFailed':
		case 'DataDirectoryUnusable':
		case 'StoreNotFound':
		case 'SnapshotNotFound':
		case 'StoreDamaged':
			return describeGitSourceError(error);
		case 'ReviewNotPosted':
			return describeReviewNotPosted(error);
		case 'NotAPullRequest':
			return describeNotAPullRequest();
		case 'GitHubUnreachable':
		case 'GitHubTimedOut':
		case 'GitHubSignInNeeded':
		case 'GitHubSignInRefused':
		case 'GitHubNoAccess':
		case 'GitHubRateLimited':
		case 'PullRequestNotFound':
		case 'GitHubAnswerUnreadable':
		case 'PullRequestFetchFailed':
		case 'PullRequestNoMergeBase':
		case 'NotACloneOf':
		case 'NotOnGitHub':
			return describeGitHubSourceError(error);
	}
}
