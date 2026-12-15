/**
 * The threads of earlier reviews, for the report service (DESIGN 6.3, 6.5):
 * following them to each version, kept in `thread_places`; the draft's
 * replies to them and what it resolves or opens again; and a thread's
 * change, its lines as they were against what is at their place now.
 */
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { Report, Revision } from '#lib/core/reports/report.ts';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import type { ThreadId } from '#lib/core/thread-id.tiny.ts';
import { andThen, err, map, ok, type Result } from '#lib/core/result.ts';
import {
	isThreadBody,
	type CommentAnchor,
	type DraftComment
} from '#lib/core/review/draft-comment.ts';
import type { FinishedReview } from '#lib/core/review/review-export.ts';
import { lastSpokenTo, threadStatus, type EarlierThread } from '#lib/core/review/threads.ts';
import {
	drawnAgainstByBases,
	drawnAgainstByDiffs,
	nowThroughVersionDiff,
	threadChange,
	threadChangeBefore,
	threadChangeNow,
	type NoEarlierLines
} from '#lib/core/review/thread-change.ts';
import type { TreeChanges } from '#lib/core/update/line-map.ts';
import { followThread, type Reanchored, type VersionChanges } from '#lib/core/update/reanchor.ts';
import { diffFileAt } from '#lib/core/diff/diff.ts';
import { saveCommentOnce, savedComment } from './draft-action.ts';
import { draftActionOf, recordDraftAction, type DraftAction } from '../db/tables/draft-actions.ts';
import { draftReplyTo, insertDraftComment } from '../db/tables/draft-comments.ts';
import { touchReport } from '../db/tables/reports.ts';
import { reviewOf } from '../db/tables/reviews.ts';
import { revisionAt, revisionsOf } from '../db/tables/revisions.ts';
import {
	deleteDraftResolution,
	draftResolutionsOf,
	insertThreadPlace,
	setDraftResolution,
	threadsOf,
	type StoredThread
} from '../db/tables/threads.ts';
import { readTreeDiff, readTreeDiffAround } from '../store/index.ts';
import { asComparison } from './changes-since.ts';
import { asOf, current, currentAsSeen } from './current-revision.ts';
import { shownResolutions } from './finish-review.ts';
import { describeReportError, type ReportError } from './report-error.ts';
import type { ServiceContext } from './service-context.ts';
import type { ListedReport, ShownResolution, ThreadChangeContent } from './service-types.ts';

/** git's diffs between an earlier version's trees and a later one's, read already. */
export interface KnownTreeChanges {
	readonly from: RevisionId;
	/** The paths `heads` and `bases` are limited to, each file as the whole trees' diff has it. */
	readonly paths: ReadonlySet<RepoPath>;
	readonly heads: TreeChanges;
	readonly bases: TreeChanges;
}

/** Whether a thread was started before `version` and not yet followed to it. */
export function threadBehind(stored: StoredThread, version: Revision): boolean {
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
export function threadAsOf(stored: StoredThread, number: ReviewNumber): StoredThread | undefined {
	if ((stored.messages[0]?.review ?? number) > number) return undefined;
	const messages = stored.messages.filter((m) => m.review <= number);
	return {
		...stored,
		messages,
		resolutions: stored.resolutions.filter((r) => r.review <= number)
	};
}

/**
 * What `change` reads of the database: the thread's lines then and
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

/**
 * A stored thread as version `version` shows it, or undefined when it was
 * started on a later version than that, or not yet followed to it.
 */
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

/** The threads a version shows, from what is stored. */
export function shownThreads(
	stored: readonly StoredThread[],
	revision: Revision
): readonly EarlierThread[] {
	return stored.flatMap((t) => {
		const shown = threadIn(t, revision);
		return shown === undefined ? [] : [shown];
	});
}

export class Threads {
	readonly #context: ServiceContext;
	/** Every report, for following every Delve's threads. */
	readonly #list: () => Result<readonly ListedReport[], ReportError>;
	/** Threads being followed to a version, by Delve and version, so two runs are one. */
	readonly #following = new Map<string, Promise<Result<void, ReportError>>>();

	constructor(context: ServiceContext, list: () => Result<readonly ListedReport[], ReportError>) {
		this.#context = context;
		this.#list = list;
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
	#follow(
		report: Report,
		to: Revision,
		known?: KnownTreeChanges,
		stop?: AbortSignal
	): Promise<Result<void, ReportError>> {
		const key = `${report.id}:${to.id}`;
		const running = this.#following.get(key);
		if (running !== undefined) return running;
		const run = this.#followOnce(report, to, known, stop).finally(() => {
			this.#following.delete(key);
		});
		this.#following.set(key, run);
		return run;
	}

	async #followOnce(
		report: Report,
		to: Revision,
		known: KnownTreeChanges | undefined,
		stop: AbortSignal | undefined
	): Promise<Result<void, ReportError>> {
		const stored = this.#context.db.read((q) => threadsOf(q, report.id));
		if (!stored.ok) return stored;
		const behind = stored.value.filter((t) => threadBehind(t, to));
		if (behind.length === 0) return ok(undefined);
		const revisions = this.#context.db.read((q) => revisionsOf(q, report.id));
		if (!revisions.ok) return revisions;
		const byId = new Map(revisions.value.map((r) => [r.id, r]));
		const target = await this.#context.contentOf(report, to);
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
			const files = await readTreeDiffAround(store, a, b, paths, this.#context.mostDiffBytes);
			return files.ok ? ok({ kind: 'diff', files: files.value }) : files;
		};
		const covers = (paths: ReadonlySet<RepoPath>): boolean =>
			known !== undefined && [...paths].every((path) => known.paths.has(path));
		const problem = (from: Revision, error: ReportError): void => {
			this.#context.logOnce(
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
				const earlier = await this.#context.contentOf(report, from);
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
		const written = this.#context.db.write((q): Result<undefined, ReportError> => {
			for (const p of places) insertThreadPlace(q, p.thread, to.id, p.anchor, p.edited);
			return ok(undefined);
		});
		if (!written.ok) return written;
		// A page that read this version's frame before reads it again, with the threads.
		this.#context.frameVersions.edited(to.id);
		return ok(undefined);
	}

	/** `#follow`, saying in the log when it could not: what it was run for goes on. */
	async followOrLog(
		report: Report,
		to: Revision,
		known?: KnownTreeChanges,
		stop?: AbortSignal
	): Promise<void> {
		let followed: Result<void, ReportError>;
		try {
			followed = await this.#follow(report, to, known, stop);
		} catch (error) {
			this.#context.log(
				`diff delver stopped following the comments of earlier reviews of ${report.id}: ${error instanceof Error ? error.message : String(error)}`
			);
			return;
		}
		if (!followed.ok) {
			this.#context.log(
				`diff delver could not follow the comments of earlier reviews of ${report.id} to its version ${String(to.number)}: ${describeReportError(followed.error)}`
			);
		}
	}

	/** Follows a Delve's threads to its current version, saying in the log when it could not. */
	async catchUp(id: ReportId, stop?: AbortSignal): Promise<void> {
		const found = this.#context.db.read((q) => current(q, id));
		if (found.ok) {
			await this.followOrLog(found.value.report, found.value.revision, undefined, stop);
		}
	}

	/**
	 * Follows every Delve's threads to its current version, one Delve at a
	 * time, for the daemon once it is serving: threads an earlier diff delver
	 * made of its finished reviews, or a daemon stopped before following them.
	 * It stops between threads once `stop` fires, and never fails: what it
	 * could not follow is in the log.
	 */
	async followAll(stop?: AbortSignal): Promise<void> {
		try {
			const listed = this.#list();
			if (!listed.ok) return;
			for (const entry of listed.value) {
				if (stop?.aborted === true) return;
				if (entry.kind === 'report') await this.catchUp(entry.id, stop);
			}
		} catch (error) {
			this.#context.log(
				`diff delver stopped following the comments of earlier reviews: ${error instanceof Error ? error.message : String(error)}`
			);
		}
	}

	/** The Delve's threads as the current version has them, from what is stored. */
	now(id: ReportId): Result<readonly EarlierThread[], ReportError> {
		return this.#context.db.read((q) =>
			andThen(current(q, id), ({ revision }) =>
				map(threadsOf(q, id), (stored) => shownThreads(stored, revision))
			)
		);
	}

	/**
	 * Saves the draft's reply to a thread of an earlier review (DESIGN 6.3),
	 * from a page that shows the current version: a comment of the draft that
	 * names the thread, on its lines in that version, or, when they are gone
	 * from it, on the lines it last had. A thread has one reply in a draft,
	 * whose words are edited as a comment's are.
	 */
	async reply(
		id: ReportId,
		seen: RevisionNumber,
		thread: ThreadId,
		body: string,
		action?: DraftAction
	): Promise<Result<DraftComment, ReportError>> {
		if (!isThreadBody('comment', body)) return err({ kind: 'InvalidCommentBody' });
		// The Delve may have moved on since a successful write lost its reply.
		if (action !== undefined) {
			const saved = this.#context.db.read((q) => savedComment(q, id, action));
			if (!saved.ok) return saved;
			if (saved.value !== undefined) return ok(saved.value);
		}
		await this.catchUp(id);
		const shown = this.#context.db.read((q) => currentAsSeen(q, id, seen));
		if (!shown.ok) return shown;
		// The version's diff, to say whether the reply's lines are in it or read in the file reader.
		const content = await this.#context.contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { diff } = content.value;
		return this.#context.db.write((q) =>
			saveCommentOnce(q, id, action, () =>
				andThen(currentAsSeen(q, id, seen), (now): Result<DraftComment, ReportError> =>
					andThen(draftReplyTo(q, id, thread), (replied) => {
						if (now.revision.id !== content.value.revision.id) {
							return err({ kind: 'RevisionChangedWhileSaving', report: id });
						}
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
							const at = this.#context.clock.now();
							return andThen(
								// On a file of this version's diff, or one read in the file reader, as its lines are now.
								insertDraftComment(
									q,
									now.revision.id,
									'comment',
									lines,
									body,
									at,
									diffFileAt(diff, lines.path, lines.side) !== undefined,
									thread
								),
								(saved) => {
									touchReport(q, id, at);
									return ok(saved);
								}
							);
						});
					})
				)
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
	async resolve(
		id: ReportId,
		seen: RevisionNumber,
		thread: ThreadId,
		resolved: boolean | undefined,
		action?: DraftAction
	): Promise<Result<readonly ShownResolution[], ReportError>> {
		await this.catchUp(id);
		return this.#context.db.write((q) =>
			andThen(
				currentAsSeen(q, id, seen),
				(now): Result<readonly ShownResolution[], ReportError> => {
					const stored = threadsOf(q, id);
					if (!stored.ok) return stored;
					const found = stored.value.find((t) => t.id === thread);
					const shown = found === undefined ? undefined : threadIn(found, now.revision);
					if (shown === undefined) return err({ kind: 'ThreadNotFound' });
					if (action !== undefined) {
						const prior = draftActionOf(q, id, action);
						if (!prior.ok) return prior;
						if (prior.value !== undefined) {
							if (prior.value.fingerprint !== action.fingerprint)
								return err({ kind: 'CommentChanged' });
							return map(draftResolutionsOf(q, id), shownResolutions);
						}
						recordDraftAction(q, id, action);
					}
					const already = shown.status === 'resolved';
					if (resolved === undefined || resolved === already) deleteDraftResolution(q, thread);
					else setDraftResolution(q, thread, now.revision.id, resolved);
					touchReport(q, id, this.#context.clock.now());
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
	async change(
		id: ReportId,
		version: RevisionNumber,
		thread: ThreadId,
		review?: ReviewNumber
	): Promise<Result<ThreadChangeContent, ReportError>> {
		const found = this.#context.db.read((q) =>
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
		const snapshot = await this.#context.snapshotOf(report, shown);
		if (!snapshot.ok) return snapshot;
		const store = snapshot.value.store;
		const side = anchor.side === 'new' ? 'headTree' : 'baseTree';
		const paths = new Set([anchor.path, ...(here === undefined ? [] : [here.path])]);
		const files = await readTreeDiff(
			store,
			earlier[side],
			shown[side],
			paths,
			this.#context.mostDiffBytes
		);
		if (!files.ok) return asComparison(files, 'thread');
		const same: TreeChanges = { kind: 'diff', files: files.value };
		if (anchor.side === 'new') return ok({ ...content, change: threadChange(anchor, same) });
		// On the old side, against what now stands at its place, unless only the base changed under it.
		const after = await this.#context.contentOf(report, shown);
		if (!after.ok) return after;
		let against = drawnAgainstByBases(anchor, same);
		if (against === undefined) {
			// The bases changed its lines: the two diffs tell whether the version still removes them.
			const before = await this.#context.contentOf(report, earlier);
			if (!before.ok) {
				this.#context.logOnce(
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
			this.#context.mostDiffBytes
		);
		if (!now.ok) return asComparison(now, 'thread');
		return ok({ ...content, change: threadChangeNow(anchor, { kind: 'diff', files: now.value }) });
	}
}
