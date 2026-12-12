/**
 * The reviewer's requests to the agent (DESIGN 7.2), for the report service:
 * asking, cancelling and promoting them, the agent's answers, and its
 * `wait_for_requests`, a long poll woken when a request is asked, with which
 * Delves an agent is listening to. Closing it ends every wait.
 */
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { Report, Revision } from '#lib/core/reports/report.ts';
import type { AgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
import {
	isThreadBody,
	MAX_COMMENT_LENGTH,
	type DraftComment
} from '#lib/core/review/draft-comment.ts';
import { insertDraftComment } from '../db/tables/draft-comments.ts';
import { latestReviewNumber } from '../db/tables/reviews.ts';
import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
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
	type AgentRequest,
	type RequestAnchor,
	type RequestExcerpt
} from '#lib/core/review/agent-request.ts';
import type { AgentRequestId } from '#lib/core/agent-request-id.tiny.ts';
import { agentListening } from '#lib/core/daemon/agent-activity.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { touchReport } from '../db/tables/reports.ts';
import { sectionsOf } from '../db/tables/sections.ts';
import { snapshotLinesReach } from '../store/index.ts';
import { asOf, current, currentAsSeen } from './current-revision.ts';
import type { ReportError } from './report-error.ts';
import type { ServiceContext } from './service-context.ts';
import type { RequestAbout, Waited, Answered } from './service-types.ts';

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

export class AgentRequests {
	readonly #context: ServiceContext;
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

	constructor(context: ServiceContext) {
		this.#context = context;
		this.#listening = agentListening(context.clock);
	}

	/** Whether an agent is listening for the Delve's requests now (`agentListening`). */
	listening(id: ReportId): boolean {
		return this.#listening.listening(id);
	}

	/** Ends every wait, none of which touches the database again. */
	close(): void {
		this.#closing = true;
		for (const id of [...this.#waiters.keys()]) this.#wake(id);
	}

	/** Every request of a Delve to the agent, with their answers. */
	requests(id: ReportId): Result<readonly AgentRequest[], ReportError> {
		return this.#context.db.read((q) => andThen(current(q, id), () => agentRequestsOf(q, id)));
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
		const found = this.#context.db.read((q) => currentAsSeen(q, id, seen));
		if (!found.ok) return found;
		const content = await this.#context.contentOf(found.value.report, found.value.revision);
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
		const asked = this.#context.db.write((q) =>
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
						const at = this.#context.clock.now();
						const saved = insertAgentRequest(q, revision.id, anchor, question, at);
						if (saved === undefined) return err({ kind: 'RequestNotFound' });
						touchReport(q, id, at);
						this.#context.frameVersions.edited(revision.id);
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
		return this.#context.db.write((q) =>
			andThen(currentAsSeen(q, id, seen), ({ revision }) =>
				andThen(agentRequestOf(q, request), (held): Result<AgentRequest, ReportError> => {
					if (held === undefined || held.report !== id) return err({ kind: 'RequestNotFound' });
					if (!isOpenRequest(held.request.status)) return ok(held.request);
					setRequestStatus(q, request, 'cancelled');
					touchReport(q, id, this.#context.clock.now());
					this.#context.frameVersions.edited(revision.id);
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
		const found = this.#context.db.read((q) =>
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
		const content = await this.#context.contentOf(found.value.report, found.value.revision);
		if (!content.ok) return content;
		const { diff, revision } = content.value;
		const anchor = held.anchor;
		const side = diff.byPath.get(anchor.path)?.file[anchor.side];
		if (side === undefined) return err({ kind: 'InvalidCommentRange' });
		const body = promotedRequestBody(held, MAX_COMMENT_LENGTH);
		if (!isThreadBody('comment', body)) return err({ kind: 'InvalidCommentBody' });
		return this.#context.db.write((q) =>
			andThen(currentAsSeen(q, id, seen), (now) =>
				andThen(
					agentRequestOf(q, request),
					(again): Result<DraftComment | undefined, ReportError> => {
						if (again === undefined) return err({ kind: 'RequestNotFound' });
						if (again.request.promoted) return ok(undefined);
						const at = this.#context.clock.now();
						const lines = {
							path: side.path,
							side: anchor.side,
							first: anchor.first,
							last: anchor.last
						};
						return andThen(
							insertDraftComment(q, revision.id, 'comment', lines, body, at, true),
							(comment) => {
								setRequestPromoted(q, request);
								touchReport(q, id, at);
								this.#context.frameVersions.edited(now.revision.id);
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
		return this.#context.db.read((q) =>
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
		return this.#context.db.write((q) =>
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
					const at = this.#context.clock.now();
					insertRequestAnswer(q, request, revision, body, excerpts, at);
					touchReport(q, report, at);
					this.#context.frameVersions.edited(now.revision.id);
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
		return this.#context.db.write((q) =>
			andThen(current(q, id), ({ report, revision }) =>
				andThen(latestReviewNumber(q, id), (review) =>
					andThen(openAgentRequestsOf(q, id), (open): Result<Waited, ReportError> => {
						const waiting = open.filter((r) => r.status === 'waiting');
						const delivered = open.filter((r) => r.status === 'delivered');
						const handed = waiting.slice(0, MAX_REQUESTS_PER_WAIT);
						for (const request of handed) setRequestStatus(q, request.id, 'delivered');
						if (handed.length > 0) this.#context.frameVersions.edited(revision.id);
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
}
