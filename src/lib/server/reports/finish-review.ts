/**
 * Finishing the draft as a Delve's next review, for the report service
 * (DESIGN 6.3, 8.6): what finishing would hand over, finishing and copying
 * it, and posting it to a pull request as one GitHub review, with the note
 * that keeps a post from being lost or made twice; and the delivery log of
 * each review handed over.
 */
import type { CommitId } from '#lib/core/commit-id.tiny.ts';
import { diffFileAt, type Diff } from '#lib/core/diff/diff.ts';
import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { reportTitle, repositoryLabel } from '#lib/core/reports/describe-report.ts';
import type { Report, UnitProgress } from '#lib/core/reports/report.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import type { TextForAgent } from '#lib/core/text-for-agent.tiny.ts';
import { NO_EDITS } from '#lib/core/edit-count.tiny.ts';
import type { DraftComment } from '#lib/core/review/draft-comment.ts';
import { isWritten, type OverallReview } from '#lib/core/review/overall-review.ts';
import {
	deleteDraftComment,
	renumberDraftComment,
	draftCommentsOf
} from '../db/tables/draft-comments.ts';
import {
	deleteDraftResolution,
	draftResolutionsOf,
	insertReviewResolutions,
	startThreads,
	type ResolutionRow
} from '../db/tables/threads.ts';
import type { EarlierThread } from '#lib/core/review/threads.ts';
import { draftSummaryOf, writeDraftSummary } from '../db/tables/draft-summaries.ts';
import {
	insertReviewComments,
	reviewHolding,
	type ReviewCommentRow
} from '../db/tables/review-comments.ts';
import { copyReviewMarks } from '../db/tables/review-marks.ts';
import { draftActionOf, recordFinish, type DraftAction } from '../db/tables/draft-actions.ts';
import { insertReview, latestReviewNumber, reviewOf } from '../db/tables/reviews.ts';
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
	type GitHubReviewDraft,
	type LineLinks,
	type VersionCommits
} from '#lib/core/github/github-review.ts';
import type { GitHubRepository } from '#lib/core/github/github-repository.ts';
import type { SubmittedComment } from '#lib/core/review/review-export.ts';
import { gitHubReviewAddress } from '#lib/core/github/github-review-address.tiny.ts';
import {
	MAX_QUOTED_LINES,
	renderReviewExport,
	touchedByReview,
	type ExportedThread
} from '#lib/core/review/review-export.ts';
import { nextReviewNumber, type ReviewNumber } from '#lib/core/review-number.tiny.ts';
import { reviewProgress, unitProgressOf } from '#lib/core/review/progress.ts';
import { andThen, err, map, ok, type Result } from '#lib/core/result.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { PullRequestRef } from '#lib/core/github/pull-request.ts';
import {
	readPullRequest,
	findReview,
	postReview,
	problemOf,
	type DraftHeld,
	type GitHubReviewFound,
	type ReviewPostProblem
} from '../sources/github/index.ts';
import { timeBetween } from '#lib/core/timestamp.tiny.ts';
import type { Queries } from '../db/index.ts';
import { reportById, touchReport } from '../db/tables/reports.ts';
import { revisionAt } from '../db/tables/revisions.ts';
import { sectionsOf } from '../db/tables/sections.ts';
import type { SnapshotLines } from '../store/index.ts';
import { stateOf } from './revision-state.ts';
import { current, currentAsSeen, type Current } from './current-revision.ts';
import type { PullRequestChecks } from './pull-request-checks.ts';
import type { ServiceContext } from './service-context.ts';
import type { ReportError } from './report-error.ts';
import type {
	ShownResolution,
	ShownDraft,
	FinishOptions,
	ReviewPreview,
	GitHubPreview,
	JustFinished
} from './service-types.ts';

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
export function shownResolutions(rows: readonly ResolutionRow[]): readonly ShownResolution[] {
	return rows.map((r) => ({ thread: r.thread, resolved: r.resolved }));
}

/**
 * The threads as a finished review hands them over: each one this version
 * has, with what the draft replies to it and does to it.
 */
function exportedThreads(
	threads: readonly EarlierThread[],
	draft: Draft,
	diff: Diff,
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
					quoted: quotedOf(thread),
					fileInDiff: start.fileInDiff
				},
				from: start.review,
				replies: rest.map((m) => ({ review: m.review, body: m.body })),
				at: thread.at,
				...(thread.at === undefined
					? {}
					: { atFileInDiff: diffFileAt(diff, thread.at.path, thread.at.side) !== undefined }),
				status: thread.status,
				reply: replies.get(thread.id),
				action: action === undefined ? undefined : action ? 'resolved' : 'reopened'
			}
		];
	});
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

/**
 * Whether the draft holds anything to post: a comment, an overall review or
 * a resolution. An empty draft can be finished, as a mark of where the
 * reviewer got to, and posted to GitHub only as an approval, which alone
 * GitHub takes without words.
 */
function anythingToPost(draft: Draft): boolean {
	return draft.comments.length > 0 || isWritten(draft.overall.body) || draft.resolutions.length > 0;
}

/**
 * What the draft holds, for a refusal to post it to name only what the panel
 * offers instead: for an empty draft, the newest finished review when it is on
 * `version`, where the panel offers no finish but an approval.
 */
function draftHeld(
	q: Queries,
	report: ReportId,
	draft: Draft,
	version: RevisionNumber
): Result<DraftHeld, ReportError> {
	if (anythingToPost(draft)) return ok({ kind: 'written' });
	return map(reviewOf(q, report, undefined), (newest) => ({
		kind: 'empty',
		markedBy: newest?.version === version ? newest.number : undefined
	}));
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
 * exactly the comments shown, each with the words shown, the overall review
 * shown and the resolutions shown, any of which may be none (DESIGN 6.3), and,
 * when the page names the review it means to finish, only when that is still
 * the next. Comparing the draft cannot tell two finishes of an empty draft
 * apart, as from two tabs; the review's number can. When the comments shown
 * are no longer in the draft because they were finished, it says as which
 * review.
 */
function finishable(
	q: Queries,
	report: ReportId,
	draft: Draft,
	shown: ShownDraft
): Result<undefined, ReportError> {
	const same = sameDraft(draft, shown);
	if (!same) {
		const inDraft = new Set(draft.comments.map((c) => c.id));
		for (const comment of shown.comments) {
			if (inDraft.has(comment.id)) continue;
			const holding = reviewHolding(q, report, comment.id);
			if (!holding.ok) return holding;
			if (holding.value !== undefined)
				return err({ kind: 'CommentsFinished', number: holding.value });
		}
	}
	const meant = shown.review;
	if (meant === undefined) return same ? ok(undefined) : err({ kind: 'DraftChanged' });
	return andThen(latestReviewNumber(q, report), (latest): Result<undefined, ReportError> => {
		if (latest !== undefined && latest >= meant) {
			return err({ kind: 'ReviewFinishedSince', number: latest });
		}
		return same && nextReviewNumber(latest) === meant
			? ok(undefined)
			: err({ kind: 'DraftChanged' });
	});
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
				quoted: quoted[i] ?? [],
				fileInDiff: c.fileInDiff
			},
			writtenAt: c.writtenAt,
			replyTo: c.replyTo
		});
	}
	return ok(rows);
}

/**
 * What links the comments a review posted to GitHub puts in its text to their
 * lines: the pull request's repository, and the commits of each version they
 * are on.
 */
function lineLinksOf(
	q: Queries,
	report: ReportId,
	repository: GitHubRepository,
	comments: readonly SubmittedComment[]
): Result<LineLinks, ReportError> {
	const commits = new Map<RevisionNumber, VersionCommits>();
	for (const { version } of comments) {
		if (commits.has(version)) continue;
		const revision = revisionAt(q, report, version);
		if (!revision.ok) return revision;
		commits.set(version, {
			base: revision.value?.baseCommit,
			head: revision.value?.headCommit
		});
	}
	return ok({ repository, commits });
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
		case 'empty':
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

/** What finishing a review reads of the service's threads and files. */
export interface FinishingReads {
	/** Follows the Delve's threads to its current version, logging what fails. */
	readonly catchUpThreads: (id: ReportId) => Promise<void>;
	/** The threads of earlier reviews as the current version has them. */
	readonly threadsNow: (id: ReportId) => Result<readonly EarlierThread[], ReportError>;
	/** Lines of a file of the revision numbered `version`, for the code a comment is on. */
	readonly readLinesAt: (
		id: ReportId,
		version: RevisionNumber,
		side: Side,
		path: RepoPath,
		first: LineNumber,
		last: LineNumber
	) => Promise<Result<SnapshotLines, ReportError>>;
}

export class ReviewFinishing {
	readonly #context: ServiceContext;
	/** What GitHub last said of each pull request, and its refusals. */
	readonly #pullRequestChecks: PullRequestChecks;
	readonly #reads: FinishingReads;
	/**
	 * Delves whose draft is being finished or posted to GitHub now, by either
	 * press, so it is neither posted nor finished twice.
	 */
	readonly #finishing = new Map<
		ReportId,
		{ action: DraftAction | undefined; result: Promise<Result<JustFinished, ReportError>> }
	>();

	// Join a retry while GitHub is answering. Once committed, look up the
	// finished review before looking at the (now different) draft.
	async #once(
		id: ReportId,
		action: DraftAction | undefined,
		run: () => Promise<Result<JustFinished, ReportError>>
	): Promise<Result<JustFinished, ReportError>> {
		const active = this.#finishing.get(id);
		if (action !== undefined) {
			if (active?.action?.key === action.key && active.action.fingerprint === action.fingerprint)
				return active.result;
			const prior = this.#context.db.read((q): Result<JustFinished | undefined, ReportError> => {
				const receipt = draftActionOf(q, id, action);
				if (!receipt.ok || receipt.value === undefined) return receipt.ok ? ok(undefined) : receipt;
				const { review, kept, fingerprint } = receipt.value;
				if (review === undefined || fingerprint !== action.fingerprint)
					return err({ kind: 'DraftChanged' });
				const found = reviewOf(q, id, review);
				if (!found.ok) return found;
				return found.value === undefined
					? err({ kind: 'ReviewNotFound', number: review })
					: ok({ ...found.value, earlier: kept === undefined ? undefined : { draftKept: kept } });
			});
			if (!prior.ok) return prior;
			if (prior.value !== undefined) return ok(prior.value);
		}
		if (active !== undefined) return this.#context.db.read((q) => beingFinished(q, id));
		const result = run();
		this.#finishing.set(id, { action, result });
		try {
			const finished = await result;
			if (finished.ok) await this.#reads.catchUpThreads(id);
			return finished;
		} finally {
			this.#finishing.delete(id);
		}
	}

	constructor(
		context: ServiceContext,
		pullRequestChecks: PullRequestChecks,
		reads: FinishingReads
	) {
		this.#context = context;
		this.#pullRequestChecks = pullRequestChecks;
		this.#reads = reads;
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
		return this.#context.db.read((q) =>
			andThen(this.#reviewText(q, found, diff, draft, quoted, threads), (made) => {
				const { number, text } = made;
				const comments = made.comments.filter((r) => r.replyTo === undefined);
				const version = found.revision.number;
				const { source } = found.report;
				let github: GitHubPreview | undefined;
				if (source.kind === 'github') {
					const submitted = comments.map((r) => r.comment);
					const links = lineLinksOf(q, id, source.pullRequest.repository, submitted);
					if (!links.ok) return links;
					github = {
						body: gitHubReview({
							report: id,
							number,
							diff,
							version,
							overall: draft.overall.body,
							comments: submitted,
							threads: made.threads.filter(touchedByReview),
							allInText: false,
							mark: undefined,
							links: links.value
						}).body,
						onLines: new Set(
							comments
								.filter((r) => placeComment(diff, version, r.comment).kind === 'line')
								.map((r) => r.draft)
						)
					};
				}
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
		options: FinishOptions = {},
		action?: DraftAction
	): Promise<Result<JustFinished, ReportError>> {
		return this.#once(id, action, () =>
			this.#finish(id, seen, shown, options.forgetEarlierPost === true)
		);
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
			const earlier = await this.#earlierPost(id, seen, found.report, draft);
			if (!earlier.ok) return earlier;
			if (earlier.value !== undefined) return ok(earlier.value);
		}
		return this.#context.db.write((q) =>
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
							const at = this.#context.clock.now();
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
							recordFinish(q, id, this.#finishing.get(id)?.action, number);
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
		report: Report,
		draft: Draft
	): Promise<Result<JustFinished | undefined, ReportError>> {
		const noted = this.#context.db.read((q): Result<ReviewPostNote | undefined, ReportError> =>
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
		const held = this.#context.db.read((q) => draftHeld(q, id, draft, seen));
		if (!held.ok) return held;
		const unchecked = (cause: ReviewPostProblem): Result<never, ReportError> => {
			if (cause.kind === 'rate-limited')
				this.#pullRequestChecks.noteRateLimit(cause.limit, this.#context.clock.now());
			return err({
				kind: 'ReviewNotPosted',
				pullRequest,
				problem: { kind: 'earlier-post-unchecked', number: note.number, cause },
				draft: held.value
			});
		};
		const limited = await this.#pullRequestChecks.rateLimited(pullRequest.repository.host);
		if (limited !== undefined) return unchecked({ kind: 'rate-limited', limit: limited });
		const found = await findReview(
			this.#context.github,
			pullRequest,
			reviewMarker(id, note.number, note.mark),
			this.#context.clock.now()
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
		this.#context.db.write((q): Result<undefined, ReportError> => {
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
		posting: GitHubPosting,
		action?: DraftAction
	): Promise<Result<JustFinished, ReportError>> {
		return this.#once(id, action, () => this.#post(id, seen, shown, posting));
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
		// The refusal names only what the panel offers instead, which depends on what the draft holds.
		const held = this.#context.db.read((q) => draftHeld(q, id, draft, found.revision.number));
		if (!held.ok) return held;
		const refused = (problem: ReviewPostProblem): Result<never, ReportError> => {
			if (problem.kind === 'rate-limited')
				this.#pullRequestChecks.noteRateLimit(problem.limit, this.#context.clock.now());
			return err({ kind: 'ReviewNotPosted', pullRequest, problem, draft: held.value });
		};
		// An approval alone may be empty: its text is then only the review's mark, which GitHub does
		// not show, so it reads there as an approval with no words.
		const as = postedAs(posting);
		if (held.value.kind === 'empty' && as !== 'approve') return refused({ kind: 'empty', as });
		const commit = found.revision.headCommit;
		if (commit === undefined) return refused({ kind: 'no-commit' });
		const limited = await this.#pullRequestChecks.rateLimited(pullRequest.repository.host);
		if (limited !== undefined) return refused({ kind: 'rate-limited', limit: limited });
		const asked = await readPullRequest(
			this.#context.github,
			pullRequest,
			this.#context.clock.now()
		);
		if (!asked.read.ok) return refused(problemOf(asked.read.error));
		if (asked.read.value.kind === 'read' && asked.read.value.details.state !== 'open') {
			return refused({ kind: 'closed', merged: asked.read.value.details.state === 'merged' });
		}
		const text = this.#context.db.read((q) =>
			this.#reviewText(q, found, diff, draft, quoted, threads)
		);
		if (!text.ok) return text;
		const { number } = text.value;
		const noted = this.#context.db.read((q) => reviewBeingPosted(q, id));
		if (!noted.ok) return noted;
		const earlier = noted.value?.number === number ? noted.value : undefined;
		if (earlier !== undefined) {
			const before = await findReview(
				this.#context.github,
				pullRequest,
				reviewMarker(id, number, earlier.mark),
				this.#context.clock.now()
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
		const mark = earlier?.mark ?? this.#context.ids.reviewMark();
		const submitted = text.value.comments
			.filter((r) => r.replyTo === undefined)
			.map((r) => r.comment);
		const links = this.#context.db.read((q) =>
			lineLinksOf(q, id, pullRequest.repository, submitted)
		);
		if (!links.ok) return links;
		const review = (allInText: boolean): GitHubReviewDraft =>
			gitHubReview({
				report: id,
				number,
				diff,
				version: found.revision.number,
				overall: draft.overall.body,
				comments: submitted,
				threads: text.value.threads.filter(touchedByReview),
				allInText,
				mark,
				links: links.value
			});
		const first = review(false);
		const long = tooLongForGitHub(first);
		if (long !== undefined) return refused({ kind: 'too-long', length: long });
		const edits = new Map(draft.comments.map((c) => [c.id, c.edits]));
		const note = this.#context.db.write((q): Result<undefined, ReportError> => {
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
				this.#context.clock.now()
			);
			return ok(undefined);
		});
		if (!note.ok) return note;
		const sent = await this.#send(id, pullRequest, commit, posting, first, () => review(true));
		if (!sent.ok) {
			if (surelyNotPosted(sent.error)) {
				this.#context.db.write((q): Result<undefined, ReportError> => {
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
		const left =
			2 * this.#context.github.seconds * 1000 -
			timeBetween(note.startedAt, this.#context.clock.now());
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
		return this.#context.db.write((q) =>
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
						const at = this.#context.clock.now();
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
						recordFinish(
							q,
							id,
							this.#finishing.get(id)?.action,
							number,
							earlier ? kept : undefined
						);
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
			this.#context.github,
			pullRequest,
			{ commit, kind, body: first.body, comments: first.comments },
			this.#context.clock.now()
		);
		if (sent.ok) return sent;
		if (sent.error.kind !== 'lines-refused') return sent;
		// No comment was on its lines: GitHub's complaint was about something else.
		if (first.comments.length === 0) return err({ kind: 'refused', allInText: false });
		const again = allInText();
		const long = tooLongForGitHub(again);
		if (long !== undefined) return err({ kind: 'too-long', length: long });
		this.#context.db.write((q): Result<undefined, ReportError> => {
			noteAllInText(q, id, again.inText);
			return ok(undefined);
		});
		const resent = await postReview(
			this.#context.github,
			pullRequest,
			{ commit, kind, body: again.body, comments: [] },
			this.#context.clock.now()
		);
		if (resent.ok || resent.error.kind !== 'lines-refused') return resent;
		return err({ kind: 'refused', allInText: true });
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
		return this.#context.db.write((q) =>
			andThen(current(q, id), () => {
				noteHandover(q, id, number, destination, this.#context.clock.now());
				return ok(undefined);
			})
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
		const read = this.#context.db.read((q): Result<{ found: Current; draft: Draft }, ReportError> =>
			andThen(currentAsSeen(q, id, seen), (found) =>
				andThen(draftOf(q, id), (draft): Result<{ found: Current; draft: Draft }, ReportError> => {
					if (shown === undefined) return ok({ found, draft });
					return andThen(finishable(q, id, draft, shown), () => ok({ found, draft }));
				})
			)
		);
		if (!read.ok) return read;
		const { found, draft } = read.value;
		const content = await this.#context.contentOf(found.report, found.revision);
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
			const lines = await this.#reads.readLinesAt(id, comment.version, side, path, first, upTo);
			if (!lines.ok) return lines;
			quoted.push(lines.value.lines.map((l) => l.text));
		}
		await this.#reads.catchUpThreads(id);
		const threads = this.#reads.threadsNow(id);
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
					const handed = exportedThreads(threads, draft, diff, (t) => t.quoted);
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
}
