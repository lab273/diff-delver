/**
 * The report service's errors as HTTP answers: the status for each
 * (`statusOf`), and the answer with its message for the reviewer.
 */
import type { ReviewPostProblem } from '../../sources/github/index.ts';
import type { ReportError } from '../../reports/index.ts';
import { type ReviewerMessage, reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { ApiErrorBody } from '#lib/api/schemas.ts';
// Its errors' messages from their own module, so the app's build does not take in
// the report service, which runs in the daemon.
import { describeReportError } from '../../reports/report-error.ts';

/** The HTTP status a review that was not posted is answered with. */
function postStatusOf(problem: ReviewPostProblem): number {
	switch (problem.kind) {
		case 'rate-limited':
			return 429;
		case 'unreachable':
		case 'unreadable':
			return 502;
		case 'unanswered':
			return 504;
		case 'being-posted':
		case 'earlier-post-recent':
			return 409;
		case 'earlier-post-unchecked':
			return postStatusOf(problem.cause);
		case 'signed-out':
		case 'sign-in-refused':
		case 'not-allowed':
		case 'pending-review-exists':
		case 'own-pull-request':
		case 'refused':
		case 'lines-refused':
		case 'too-long':
		case 'moved-on':
		case 'closed':
		case 'no-commit':
		case 'empty':
			return 422;
	}
}

/** The HTTP status a service error is answered with. */
export function statusOf(error: ReportError): number {
	switch (error.kind) {
		case 'ReviewNotPosted':
			return postStatusOf(error.problem);
		case 'NotAPullRequest':
			return 422;
		case 'ReportNotFound':
		case 'StoreNotFound':
		case 'SnapshotNotFound':
		case 'SnapshotGone':
		case 'PartNotFound':
		case 'FileNotChangedSince':
		case 'EarlierFileGone':
		case 'PathNotFound':
		case 'CommentNotFound':
		case 'NoteNotFound':
		case 'RequestNotFound':
		case 'ReviewNotFound':
		case 'PullRequestNotFound':
		case 'ThreadNotFound':
			return 404;
		case 'GitHubRateLimited':
			return 429;
		case 'GitHubUnreachable':
		case 'GitHubAnswerUnreadable':
		case 'PullRequestFetchFailed':
			return 502;
		case 'GitHubTimedOut':
			return 504;
		case 'ReportClosed':
		case 'AnotherReportOpen':
		case 'CannotLinkPullRequest':
		case 'RevisionChangedWhileSaving':
		case 'CommentChanged':
		case 'RequestCancelled':
		case 'OverallReviewChanged':
		case 'DraftChanged':
		case 'CommentsFinished':
		case 'ReviewFinishedSince':
		case 'CommentFinished':
		case 'ThreadReplied':
		case 'VersionOutOfDate':
		case 'SortingChanged':
		case 'AssignmentsChanged':
		case 'VersionNotFound':
		case 'DatabaseBusy':
			return 409;
		case 'SectionsRefused':
		case 'ReadingOrderRefused':
		case 'ReadingOrderSectionUnknown':
		case 'NotesRefused':
		case 'InvalidRequest':
		case 'AnswerRefused':
		case 'RequestNotPromotable':
		case 'InvalidCommentRange':
		case 'InvalidCommentBody':
		case 'InvalidOverallReview':
		case 'NothingSince':
		case 'VersionsApart':
		case 'FileNotInDiff':
		case 'NothingToMark':
		case 'PathIsDirectory':
		case 'PathIsSubmodule':
		case 'FileIsBinary':
		case 'NotAnImage':
		case 'ImageTooLarge':
		case 'FileTooLarge':
		case 'UnresolvedConflict':
		case 'NoWorkingTree':
		case 'UnknownRevision':
		case 'NoCommitsYet':
		case 'ShallowHistory':
		case 'NoCommonHistory':
		case 'PartialCloneMissing':
		case 'DataFolderIsWorkTree':
		case 'NoSuchDirectory':
		case 'NotARepository':
		case 'DubiousOwnership':
		case 'BadRevision':
		case 'RepositoryReplaced':
		case 'GitHubSignInNeeded':
		case 'GitHubSignInRefused':
		case 'GitHubNoAccess':
		case 'PullRequestNoMergeBase':
		case 'NotACloneOf':
		case 'NotOnGitHub':
		case 'NonUtf8Path':
		case 'DiffTooLarge':
		case 'ComparisonTooLarge':
			return 422;
		case 'GitNotFound':
		case 'GitTooOld':
		case 'MissingObject':
		case 'GitFailed':
		case 'DataDirectoryUnusable':
		case 'StoreDamaged':
		case 'DatabaseUnusable':
		case 'NotADatabase':
		case 'DatabaseCorrupt':
		case 'DatabaseTooNew':
		case 'MigrationFailed':
		case 'StoredRowInvalid':
		case 'DatabaseFailed':
		case 'StoredStateMismatch':
		case 'DuplicateFilePath':
		case 'ReportHasNoRevision':
		case 'MalformedRawListing':
		case 'MalformedPatch':
		case 'PatchCountMismatch':
		case 'PatchMismatch':
			return 500;
	}
}

/** An error the API answers with, with its message. */
export function failure(status: number, kind: string, message: ReviewerMessage): Response {
	const body: ApiErrorBody = { error: { kind, message } };
	return Response.json(body, { status });
}

export function serviceFailure(error: ReportError): Response {
	return failure(statusOf(error), reasonOf(error), describeReportError(error));
}

/**
 * The kind of error a page is told: the service's, but for a review not
 * posted because an earlier post of it could not be looked for on GitHub,
 * `EarlierPostUnchecked`, so the page can offer to finish and copy it anyway.
 */
function reasonOf(error: ReportError): string {
	return error.kind === 'ReviewNotPosted' && error.problem.kind === 'earlier-post-unchecked'
		? 'EarlierPostUnchecked'
		: error.kind;
}

/** A request whose body or query did not hold what the API expects. */
export function badRequest(what: string): Response {
	return failure(
		400,
		'BadRequest',
		reviewerMessage(
			`diff delver could not read this request (${what}). Reload the page and try again.`
		)
	);
}
