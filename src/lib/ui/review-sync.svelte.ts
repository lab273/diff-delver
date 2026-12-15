/** Pending API calls for this browser tab. Keep the same action ID on every
 * attempt so a lost reply never turns one comment into two. */
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { err } from '#lib/core/result.ts';
import type { ApiError, SyncRequest } from '#lib/api/client.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { Result } from '#lib/core/result.ts';

const RETRY_MS = 30_000;
const SLOW_MS = 600;
// Leave room for a follow-up save after the editor's typing pause.
const QUIET_MS = 1000;

export function actionId(): string {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	bytes[6] = ((bytes[6] ?? 0) & 15) | 64;
	bytes[8] = ((bytes[8] ?? 0) & 63) | 128;
	const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
	return [
		hex.slice(0, 8),
		hex.slice(8, 12),
		hex.slice(12, 16),
		hex.slice(16, 20),
		hex.slice(20)
	].join('-');
}

function transient(error: ApiError): boolean {
	return (
		error.kind === 'unreachable' ||
		error.kind === 'interrupted' ||
		[408, 429, 502, 503, 504].includes(error.status)
	);
}

/** Reads and absolute marks are safe to repeat. The daemon keeps receipts for
 * comment and review submissions. Never replay a new command by default. */
function reading({ method, path }: SyncRequest): boolean {
	return method === 'GET' || /^\/api\/history\/(check|pull-requests)$/.test(path);
}

function retryable(request: SyncRequest): boolean {
	const { method, path } = request;
	if (reading(request)) return true;
	if (method === 'DELETE') return /^\/api\/diffs\/[^/]+\/comments\/[^/]+$/.test(path);
	return /^\/api\/diffs\/[^/]+\/(reviewed|read|declarations\/read|comments(?:\/[^/]+)?|overall|writing|threads|reviews)$/.test(
		path
	);
}

interface Action {
	readonly request: SyncRequest;
	readonly retryAt?: number;
	readonly wake?: () => void;
}

export class ReviewSync {
	#actions = $state.raw<readonly Action[]>([]);
	visible = $state(false);
	successful = $state(false);
	#failed = false;
	#acknowledged = false;
	#checks = new SvelteMap<string, AbortController>();
	#settle: ReturnType<typeof setTimeout> | undefined;
	#dismiss: ReturnType<typeof setTimeout> | undefined;
	get pending(): number {
		return this.#actions.length;
	}
	get writing(): boolean {
		return this.#actions.some(({ request }) => !reading(request));
	}
	pendingFor(id: ReportId): boolean {
		return this.#actions.some(
			({ request }) => !reading(request) && request.path.startsWith(`/api/diffs/${id}/`)
		);
	}
	get retryAt(): number | undefined {
		let next: number | undefined;
		for (const a of this.#actions)
			if (a.retryAt !== undefined && (next === undefined || a.retryAt < next)) next = a.retryAt;
		return next;
	}
	retryNow(): void {
		for (const a of this.#actions) a.wake?.();
	}

	/** A new keystroke can postpone a follow-up save before it reaches the API. */
	edited(): void {
		clearTimeout(this.#dismiss);
		this.successful = false;
		if (this.#settle !== undefined) this.#waitForQuiet();
	}

	#waitForQuiet(): void {
		clearTimeout(this.#settle);
		this.#settle = setTimeout(() => {
			this.#settle = undefined;
			this.visible = false;
			this.successful = true;
			this.#dismiss = setTimeout(() => {
				this.successful = false;
			}, 3000);
		}, QUIET_MS);
	}

	send<T>(
		request: SyncRequest,
		attempt: (signal: AbortSignal, key: string) => Promise<Result<T, ApiError>>
	): Promise<Result<T, ApiError>> {
		// Calls started in an effect must never subscribe it to the queue.
		return untrack(() => this.#run(request, attempt));
	}

	async #run<T>(
		request: SyncRequest,
		attempt: (signal: AbortSignal, key: string) => Promise<Result<T, ApiError>>
	): Promise<Result<T, ApiError>> {
		const { method, path } = request;
		// Unlike the serial review and daemon polls, a change check may be
		// superseded after its UI deadline. Retire its retries as soon as that happens.
		const check =
			method === 'GET' && /^\/api\/diffs\/[^/]+\/changes(?:\?|$)/.test(path)
				? new AbortController()
				: undefined;
		if (check) {
			this.#checks.get(path)?.abort();
			this.#checks.set(path, check);
		}
		const caller = check?.signal ?? request.signal;
		const key = actionId();
		const retry = retryable(request);
		clearTimeout(this.#dismiss);
		this.successful = false;
		if (this.#settle !== undefined) {
			clearTimeout(this.#settle);
			this.#settle = undefined;
		} else if (!this.pending) {
			this.#failed = false;
			this.#acknowledged = false;
		}
		const action = { request };
		this.#actions = [...this.#actions, action];
		const reveal = (): void => {
			clearTimeout(this.#dismiss);
			this.successful = false;
			this.visible = true;
		};
		const slow = setTimeout(reveal, SLOW_MS);
		let acknowledged = false;
		try {
			while (!caller?.aborted) {
				const timeout = retry ? AbortSignal.timeout(RETRY_MS) : new AbortController().signal;
				const signal = caller ? AbortSignal.any([caller, timeout]) : timeout;
				const result = await attempt(signal, key);
				if (result.ok || !retry || !transient(result.error)) {
					acknowledged =
						result.ok ||
						(method === 'DELETE' &&
							result.error.kind === 'refused' &&
							result.error.reason === 'CommentNotFound');
					return result;
				}
				if (signal.aborted && !timeout.aborted) break;
				reveal();
				await new Promise<void>((resolve) => {
					const wake = (): void => {
						clearTimeout(timer);
						caller?.removeEventListener('abort', wake);
						this.#actions = this.#actions.map((a) => (a === waiting ? action : a));
						resolve();
					};
					const timer = setTimeout(wake, RETRY_MS);
					const waiting = { request, retryAt: Date.now() + RETRY_MS, wake };
					this.#actions = this.#actions.map((a) => (a === action ? waiting : a));
					caller?.addEventListener('abort', wake, { once: true });
				});
			}
			return err({ kind: 'interrupted', detail: 'called off' });
		} finally {
			clearTimeout(slow);
			if (check && this.#checks.get(path) === check) this.#checks.delete(path);
			if (!caller?.aborted) {
				if (!acknowledged) this.#failed = true;
				else if (!reading(request)) this.#acknowledged = true;
			}
			this.#actions = this.#actions.filter((a) => a !== action);
			if (!this.pending && this.visible) {
				if (this.#acknowledged && !this.#failed) this.#waitForQuiet();
				else this.visible = false;
			}
		}
	}
}

export const reviewSync = new ReviewSync();
