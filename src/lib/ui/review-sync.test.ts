import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApiClient } from '#lib/api/client.ts';
import { err, ok } from '#lib/core/result.ts';
import { parseReportId } from '#lib/core/report-id.tiny.ts';
import { value } from '../../../tests/support/git-source-helpers.ts';
import { ReviewSync } from './review-sync.svelte.ts';

const report = value(parseReportId('r_review'));
const write = { method: 'POST', path: `/api/diffs/${report}/comments` } as const;
const offline = err({ kind: 'interrupted', detail: 'connection dropped' } as const);

describe('pending review actions', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('waits for a slow action, backs off between attempts and dismisses success', async () => {
		vi.useFakeTimers();
		const sync = new ReviewSync();
		const held = Promise.withResolvers<typeof offline>();
		const attempts: string[] = [];
		const saving = sync.send(write, async (signal, key) => {
			expect(signal.aborted).toBe(false);
			attempts.push(key);
			if (attempts.length === 1) return held.promise;
			return attempts.length === 2 ? offline : ok(1);
		});
		expect(sync.pendingFor(report)).toBe(true);
		expect(sync.visible).toBe(false);
		await vi.advanceTimersByTimeAsync(600);
		expect(sync.visible).toBe(true);
		held.resolve(offline);
		await vi.advanceTimersByTimeAsync(29_999);
		expect(attempts).toHaveLength(1);
		expect(sync.retryAt).toBe(Date.now() + 1);
		await vi.advanceTimersByTimeAsync(1);
		expect(attempts).toHaveLength(2);
		expect(sync.pending).toBe(1);
		sync.retryNow();
		expect(await saving).toEqual(ok(1));
		expect(attempts).toHaveLength(3);
		expect(new Set(attempts).size).toBe(1);
		expect(sync.pending).toBe(0);
		await vi.advanceTimersByTimeAsync(999);
		expect(sync.visible).toBe(true);
		expect(sync.successful).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(sync.successful).toBe(true);
		await vi.advanceTimersByTimeAsync(2999);
		expect(sync.successful).toBe(true);
		await vi.advanceTimersByTimeAsync(1);
		expect(sync.successful).toBe(false);
	});

	it('waits through typing, the next autosave and its follow-up read before announcing success', async () => {
		vi.useFakeTimers();
		const sync = new ReviewSync();
		const held = Promise.withResolvers<ReturnType<typeof ok<number>>>();
		const saving = sync.send(write, () => held.promise);
		await vi.advanceTimersByTimeAsync(600);
		held.resolve(ok(1));
		await saving;
		expect(sync.successful).toBe(false);
		await vi.advanceTimersByTimeAsync(500);
		sync.edited();
		await vi.advanceTimersByTimeAsync(750);
		expect(sync.visible).toBe(true);
		expect(sync.successful).toBe(false);
		await sync.send(write, () => Promise.resolve(ok(2)));
		const refreshed = Promise.withResolvers<ReturnType<typeof ok<number>>>();
		const reading = sync.send({ ...write, method: 'GET' }, () => refreshed.promise);
		await vi.advanceTimersByTimeAsync(1200);
		expect(sync.successful).toBe(false);
		refreshed.resolve(ok(3));
		await reading;
		await vi.advanceTimersByTimeAsync(1000);
		expect(sync.successful).toBe(true);
		expect(sync.visible).toBe(false);

		const poll = Promise.withResolvers<ReturnType<typeof ok<number>>>();
		const checking = sync.send({ ...write, method: 'GET' }, () => poll.promise);
		expect(sync.successful).toBe(false);
		expect(sync.visible).toBe(false);
		await vi.advanceTimersByTimeAsync(600);
		expect(sync.visible).toBe(true);
		expect(sync.writing).toBe(false);
		poll.resolve(ok(4));
		await checking;
		expect(sync.visible).toBe(false);
		expect(sync.successful).toBe(false);
	});

	it('counts each action once and never celebrates a refusal or retries it', async () => {
		vi.useFakeTimers();
		const sync = new ReviewSync();
		const refusal = err({ kind: 'unreadable', status: 400, detail: 'invalid' } as const);
		let tried = false;
		const held = Promise.withResolvers<ReturnType<typeof ok<number>>>();
		const saving = sync.send(write, () => held.promise);
		const second = sync.send(write, () => {
			const result = tried ? refusal : offline;
			tried = true;
			return Promise.resolve(result);
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(sync.pending).toBe(2);
		sync.retryNow();
		expect(await second).toEqual(refusal);
		expect(sync.pending).toBe(1);
		expect(sync.successful).toBe(false);
		held.resolve(ok(1));
		await saving;
		expect(sync.pending).toBe(0);
		expect(sync.successful).toBe(false);
	});

	it('counts reads, cancels their retries immediately and does not block finishing', async () => {
		vi.useFakeTimers();
		const sync = new ReviewSync();
		const controller = new AbortController();
		const reading = sync.send(
			{ method: 'GET', path: `/api/diffs/${report}/reviews/preview`, signal: controller.signal },
			() => Promise.resolve(offline)
		);
		await vi.advanceTimersByTimeAsync(0);
		expect(sync.pending).toBe(1);
		expect(sync.writing).toBe(false);
		expect(sync.pendingFor(report)).toBe(false);
		expect(sync.retryAt).toBeDefined();
		controller.abort();
		expect(await reading).toMatchObject({ ok: false, error: { kind: 'interrupted' } });
		expect(sync.pending).toBe(0);
		expect(sync.retryAt).toBeUndefined();
		expect(sync.successful).toBe(false);
	});

	it('counts all browser requests, retires stale change checks and never retries unsafe commands', async () => {
		vi.useFakeTimers();
		const sync = new ReviewSync();
		const requests: string[] = [];
		const client = new ApiClient({
			base: '',
			sync: sync.send.bind(sync),
			fetch: (input) => {
				requests.push(input instanceof Request ? input.url : String(input));
				return requests.length === 4
					? Promise.resolve(Response.json({}, { status: 404 }))
					: Promise.reject(new TypeError('network down'));
			}
		});
		const first = client.checkForChanges(report);
		await vi.advanceTimersByTimeAsync(0);
		expect(sync.pending).toBe(1);
		const next = client.checkForChanges(report);
		await first;
		await vi.advanceTimersByTimeAsync(0);
		expect(sync.pending).toBe(1);
		const update = client.updateDiff(report);
		expect(sync.pending).toBe(2);
		expect(sync.writing).toBe(true);
		expect((await update).ok).toBe(false);
		expect(sync.pending).toBe(1);
		sync.retryNow();
		await vi.advanceTimersByTimeAsync(0);
		expect(requests.filter((path) => path.endsWith('/update'))).toHaveLength(1);
		expect(requests.filter((path) => path.endsWith('/changes'))).toHaveLength(3);
		await next;
		expect(sync.pending).toBe(0);
	});

	it('reuses the same submission key after losing the acknowledgement of a finished review', async () => {
		vi.useFakeTimers();
		const sync = new ReviewSync();
		const keys: string[] = [];
		const sent = sync.send(
			{ method: 'POST', path: `/api/diffs/${report}/reviews` },
			(_signal, key) => {
				keys.push(key);
				return Promise.resolve(keys.length === 1 ? offline : ok(1));
			}
		);
		await vi.advanceTimersByTimeAsync(0);
		expect(sync.pendingFor(report)).toBe(true);
		sync.retryNow();
		expect(await sent).toEqual(ok(1));
		expect(keys).toHaveLength(2);
		expect(keys[0]).toBe(keys[1]);
	});

	it('asks for the latest unsent line draft on each attempt and drops superseded retries', async () => {
		vi.useFakeTimers();
		const sync = new ReviewSync();
		const controller = new AbortController();
		const requests: unknown[] = [];
		const client = new ApiClient({
			base: '',
			sync: sync.send.bind(sync),
			fetch: (_input, init) => {
				requests.push(init?.body);
				return Promise.reject(new TypeError('offline'));
			}
		});
		let sequence = 1;
		const key = crypto.randomUUID();
		const saving = client.saveWriting(
			report,
			() => ({ key, sequence, content: null }),
			controller.signal
		);
		await vi.advanceTimersByTimeAsync(0);
		sequence = 4;
		sync.retryNow();
		await vi.advanceTimersByTimeAsync(0);
		expect(requests).toEqual(
			[1, 4].map((sequence) => JSON.stringify({ key, sequence, content: null }))
		);
		expect(sync.pending).toBe(1);
		controller.abort();
		expect((await saving).ok).toBe(false);
		expect(sync.pending).toBe(0);
		expect(sync.successful).toBe(false);
	});
});
