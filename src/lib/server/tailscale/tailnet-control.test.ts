/**
 * Serving on the tailnet through Tailscale (DESIGN 9.2), with a daemon in the
 * test's process and the stand-in `tailscale` (`tests/support/
 * tailscale-stand-in.ts`), never the machine's: turning it on and off through
 * the command's API, what the data folder remembers, a `serve` stopped before
 * the lockfile goes, one a killed daemon left behind, and trying again.
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { tailscaleCommand } from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parseAccountId, type AccountId } from '#lib/core/account-id.tiny.ts';
import { settableClock, type SettableClock } from '#lib/core/clock.ts';
import { TAILNET_RETRY_EVERY_MS } from '#lib/core/tailscale/tailnet-state.ts';
import { parseTimestamp } from '#lib/core/timestamp.tiny.ts';
import {
	defineFixture,
	tempDirectory,
	useFixture
} from '../../../../tests/support/fixture-repos.ts';
import {
	clientOf,
	rawRequest,
	testDaemon,
	version,
	type TestDaemonOptions
} from '../../../../tests/support/daemons.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import {
	STAND_IN_ADDRESS,
	tailscaleStandIn,
	type TailscaleStandIn
} from '../../../../tests/support/tailscale-stand-in.ts';
import type { RunningDaemon } from '../daemon/daemon.ts';
import { STOP_WITHIN_MS as REPLACED_STOPS_WITHIN_MS } from '../daemon/launcher.ts';
import { LOCKFILE_NAME } from '../daemon/lockfile.ts';
import { daemonAccount } from '../daemon/tailnet-listener.ts';
import { TAILNET_FILE } from './tailnet-file.ts';
import { STOP_WITHIN_MS } from './tailnet-control.ts';
import { ASK_WITHIN_MS } from './tailscale-command.ts';

const edited = defineFixture('tailscale-edited', async (repo) => {
	await repo.write('src/a.ts', 'export const a = 1;\n');
	await repo.commit('base');
	await repo.write('src/a.ts', 'export const a = 2;\n');
});

/** The account running the test, which makes every connection the stand-in makes. */
function testAccount(): AccountId {
	const parsed = parseAccountId(daemonAccount() ?? -1);
	if (!parsed.ok) throw new Error('These tests need a system with accounts.');
	return parsed.value;
}

function startClock(): SettableClock {
	const time = parseTimestamp(Date.UTC(2026, 0, 15, 9, 30));
	if (!time.ok) throw new Error('bad time');
	return settableClock(time.value);
}

interface World {
	readonly data: AbsolutePath;
	readonly standIn: TailscaleStandIn;
	readonly lines: string[];
	/** Starts a daemon of the machine's default data folder, `data`, on the stand-in. */
	readonly start: (options?: TestDaemonOptions) => Promise<RunningDaemon>;
	/** Settles once the log has a line that contains `text`, now or later. */
	readonly logged: (text: string) => Promise<void>;
}

async function world(): Promise<World> {
	const data = await tempDirectory();
	const standIn = await tailscaleStandIn();
	const lines: string[] = [];
	const waiting: { text: string; resolve: () => void }[] = [];
	const log = (...parts: unknown[]): void => {
		const line = parts.map(String).join(' ');
		lines.push(line);
		for (const wait of waiting.filter((w) => line.includes(w.text))) wait.resolve();
	};
	return {
		data,
		standIn,
		lines,
		start: (options = {}) =>
			testDaemon({
				dataDirectory: data,
				machine: { defaultDataDirectory: data },
				tailscale: { command: standIn.command, account: testAccount() },
				log,
				...options
			}),
		logged: (text) =>
			lines.some((line) => line.includes(text))
				? Promise.resolve()
				: new Promise((resolve) => {
						waiting.push({ text, resolve });
					})
	};
}

async function remembered(data: AbsolutePath): Promise<unknown> {
	return JSON.parse(await readFile(join(data, TAILNET_FILE), 'utf8'));
}

/**
 * What the data folder remembers, or off when it remembers nothing: a start
 * that fails leaves at most off, once the serve it recorded on starting has ended.
 */
async function rememberedOrOff(data: AbsolutePath): Promise<unknown> {
	return existsSync(join(data, TAILNET_FILE)) ? remembered(data) : { on: false };
}

/** The calls that serve, or stop serving, a port. */
function serveCalls(calls: Awaited<ReturnType<TailscaleStandIn['calls']>>): string[] {
	return calls.flatMap((call) =>
		'args' in call && call.args[0] === 'serve' && call.args[1] !== 'status'
			? [call.args.join(' ')]
			: []
	);
}

/** Whether a process runs, by its id. */
function running(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/**
 * Every `tailscale` the stand-in was run as has ended: none was left to hang,
 * so what waited on it was cut short rather than waited out.
 */
async function noneLeftHanging(standIn: TailscaleStandIn): Promise<void> {
	const pids = (await standIn.calls()).map((call) => call.pid);
	expect(pids).not.toEqual([]);
	// Polled, as a process killed is gone only once its parent has reaped it, which takes
	// moments; well before each question's own time limit would have killed it anyway.
	await expect.poll(() => pids.filter(running), { timeout: ASK_WITHIN_MS / 2 }).toEqual([]);
}

/**
 * `work`, which must settle on its own, without the test letting the stand-in
 * stop hanging: a bound, `ASK_WITHIN_MS - STOP_WITHIN_MS`, three times what
 * stopping may take, so a busy machine never reaches it, and under
 * `ASK_WITHIN_MS`, the time limit each question to
 * Tailscale has of its own, so a stop that waits a question out, rather than
 * cutting it short, fails here, saying so.
 */
async function settlesThoughTailscaleHangs<T>(work: Promise<T>): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	const bound = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			reject(new Error('It waited on a tailscale that hangs, instead of cutting it short.'));
		}, ASK_WITHIN_MS - STOP_WITHIN_MS);
	});
	try {
		return await Promise.race([work, bound]);
	} finally {
		clearTimeout(timer);
	}
}

/** A port nothing listens on, for a listener an earlier daemon recorded. */
async function unusedPort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	await new Promise((resolve) => server.close(resolve));
	if (typeof address !== 'object' || address === null) throw new Error('no port');
	return address.port;
}

describe('serving on the tailnet through Tailscale', () => {
	it('turns on for the command, serves a Delve another device can comment on, and turns off at once', async () => {
		const { data, standIn, start } = await world();
		const daemon = await start();
		const client = clientOf(daemon);
		expect(value(await client.tailnetState())).toEqual({ kind: 'off' });

		const on = value(await client.changeTailnet(true));
		expect(on).toEqual({ kind: 'serving', address: STAND_IN_ADDRESS, newly: true });
		expect(value(await client.tailnetState())).toEqual({
			kind: 'serving',
			address: STAND_IN_ADDRESS
		});
		const [serve] = await standIn.serves();
		if (serve === undefined) throw new Error('no serve');
		expect(serve.proxy).toBe(`http://127.0.0.1:${String(daemon.tailnetPort())}`);
		expect(serveCalls(await standIn.calls())).toEqual([
			`serve --https=12321 http://127.0.0.1:${String(daemon.tailnetPort())}`
		]);
		expect(await remembered(data)).toEqual({
			on: true,
			serve: { pid: serve.pid, listener: daemon.tailnetPort() }
		});

		// Through Tailscale, another device reads the Delve and writes a comment with no code.
		const repo = await useFixture(edited);
		const opened = value(await client.start({ directory: repo.dir }));
		if (opened.kind !== 'opened') throw new Error(opened.kind);
		const comment = await rawRequest(serve.reachedAt, {
			method: 'POST',
			path: `/api/diffs/${opened.diff.id}/comments`,
			headers: { origin: STAND_IN_ADDRESS, 'content-type': 'application/json' },
			body: JSON.stringify({
				kind: 'comment',
				version: opened.diff.version,
				anchor: { path: 'src/a.ts', side: 'new', first: 1, last: 1 },
				body: 'From the tablet.'
			})
		});
		expect(comment.status).toBe(201);
		// The switch itself belongs to the machine.
		const switched = await rawRequest(serve.reachedAt, {
			method: 'POST',
			path: '/api/daemon/tailnet',
			headers: { origin: STAND_IN_ADDRESS, 'content-type': 'application/json' },
			body: '{"on":false}'
		});
		expect(switched.status).toBe(403);

		// Asked again, it is already on and says so without the warning.
		expect(value(await client.changeTailnet(true))).toEqual({
			kind: 'serving',
			address: STAND_IN_ADDRESS,
			newly: false
		});
		expect(await standIn.serves()).toHaveLength(1);

		expect(value(await client.changeTailnet(false))).toEqual({ kind: 'off', wasOn: true });
		expect(await standIn.serves()).toEqual([]);
		expect(daemon.tailnetPort()).toBeUndefined();
		expect(value(await client.tailnetState())).toEqual({ kind: 'off' });
		expect(await remembered(data)).toEqual({ on: false });
		expect(value(await client.changeTailnet(false))).toEqual({ kind: 'off', wasOn: false });
	});

	it('is turned on or off only by the command’s token', async () => {
		const { start } = await world();
		const daemon = await start();
		const refused = await rawRequest(daemon.port, {
			method: 'POST',
			path: '/api/daemon/tailnet',
			headers: { origin: daemon.origin, 'content-type': 'application/json' },
			body: '{"on":true}'
		});
		expect(refused.status).toBe(403);
	});

	it('is remembered across a restart until turned off', async () => {
		const { data, standIn, start } = await world();
		const first = await start();
		value(await clientOf(first).changeTailnet(true));
		await first.stop();
		expect(await standIn.serves()).toEqual([]);

		const second = await start();
		await second.tailnet.settled();
		expect(second.tailnet.state()).toEqual({ kind: 'serving', address: STAND_IN_ADDRESS });
		const [serve] = await standIn.serves();
		expect(serve?.proxy).toBe(`http://127.0.0.1:${String(second.tailnetPort())}`);
		value(await clientOf(second).changeTailnet(false));
		await second.stop();

		const third = await start();
		await third.tailnet.settled();
		expect(third.tailnet.state()).toEqual({ kind: 'off' });
		expect(await standIn.serves()).toEqual([]);
		expect(await remembered(data)).toEqual({ on: false });
	});

	it('stops its serve, and waits for it, before letting the lockfile go when replaced', async () => {
		const { data, standIn, start, logged } = await world();
		const daemon = await start();
		value(await clientOf(daemon).changeTailnet(true));
		const [serve] = await standIn.serves();
		if (serve === undefined) throw new Error('no serve');
		// Logged once the tailnet listener has closed, after its serve has ended.
		const seen = logged('stopped serving on the tailnet').then(() => ({
			serveRecord: existsSync(join(standIn.folder, 'serves', `${String(serve.pid)}.json`)),
			lockfile: existsSync(join(data, LOCKFILE_NAME))
		}));
		value(
			await clientOf(daemon).stopDaemon({
				by: { kind: 'replacement', version: version('999.0.0+aaaaaaaaaaaa') }
			})
		);
		await daemon.stopped;
		expect(await seen).toEqual({ serveRecord: false, lockfile: true });
		expect(existsSync(join(data, LOCKFILE_NAME))).toBe(false);
		expect(await standIn.calls()).toContainEqual({ pid: serve.pid, ended: true });
		// Still on, for the daemon that replaces it.
		expect(await remembered(data)).toEqual({ on: true });
	});

	it('takes over a serve a killed daemon left behind, and stops nothing it has no record of', async () => {
		const { data, standIn, start, logged } = await world();
		const listener = await unusedPort();
		const left = await standIn.leaveServe(listener);
		await writeFile(
			join(data, TAILNET_FILE),
			JSON.stringify({ on: true, serve: { pid: left.pid, listener } })
		);
		const daemon = await start();
		await daemon.tailnet.settled();
		await logged('an earlier diff delver left behind');
		expect(daemon.tailnet.state()).toEqual({ kind: 'serving', address: STAND_IN_ADDRESS });
		expect(await standIn.calls()).toContainEqual({ pid: left.pid, ended: true });
		const serves = await standIn.serves();
		expect(serves.map((s) => s.proxy)).toEqual([
			`http://127.0.0.1:${String(daemon.tailnetPort())}`
		]);
		expect(serveCalls(await standIn.calls())).not.toContain('serve --https=12321 off');
	});

	it('has Tailscale stop serving the port when the recorded serve is no longer one', async () => {
		const { data, standIn, start, logged } = await world();
		const listener = await unusedPort();
		await standIn.set({
			background: [{ port: 12321, proxy: `http://127.0.0.1:${String(listener)}` }]
		});
		// The recorded process is this test's, which is no tailscale serve and is never stopped.
		await writeFile(
			join(data, TAILNET_FILE),
			JSON.stringify({ on: true, serve: { pid: process.pid, listener } })
		);
		const daemon = await start();
		await daemon.tailnet.settled();
		await logged('had Tailscale stop serving port 12321');
		expect(serveCalls(await standIn.calls())).toContain('serve --https=12321 off');
		expect(daemon.tailnet.state()).toEqual({ kind: 'serving', address: STAND_IN_ADDRESS });
	});

	it('ends a serve a killed daemon left behind at its start, though it cannot serve, and leaves none once off', async () => {
		const { data, standIn, start } = await world();
		const listener = await unusedPort();
		const left = await standIn.leaveServe(listener);
		await writeFile(
			join(data, TAILNET_FILE),
			JSON.stringify({ on: true, serve: { pid: left.pid, listener } })
		);
		// A check that fails before anything is served: here, no HTTPS certificates.
		await standIn.set({ certDomains: [] });
		const daemon = await start();
		await daemon.tailnet.settled();
		expect(daemon.tailnet.state()).toMatchObject({ kind: 'not-serving' });
		expect(await standIn.serves()).toEqual([]);
		expect(await standIn.calls()).toContainEqual({ pid: left.pid, ended: true });
		expect(await remembered(data)).toEqual({ on: true });

		expect(value(await clientOf(daemon).changeTailnet(false))).toEqual({
			kind: 'off',
			wasOn: true
		});
		expect(await standIn.serves()).toEqual([]);
		expect(await remembered(data)).toEqual({ on: false });
	});

	it('keeps a serve left behind recorded while Tailscale cannot say it is gone, and ends it once it can', async () => {
		const { data, standIn, start } = await world();
		const listener = await unusedPort();
		const left = await standIn.leaveServe(listener);
		await writeFile(
			join(data, TAILNET_FILE),
			JSON.stringify({ on: true, serve: { pid: left.pid, listener } })
		);
		await standIn.set({ garbled: true });
		const first = await start();
		await first.tailnet.settled();
		value(await clientOf(first).changeTailnet(false));
		// Ended, but not seen gone: kept for the next daemon.
		expect(await remembered(data)).toEqual({ on: false, serve: { pid: left.pid, listener } });
		await first.stop();

		await standIn.set({ garbled: false });
		const second = await start();
		await second.tailnet.settled();
		expect(await remembered(data)).toEqual({ on: false });
		expect(await standIn.serves()).toEqual([]);
		expect(second.tailnet.state()).toEqual({ kind: 'off' });
	});

	it('forgets a serve left behind once it has ended, though tailscaled is not running to say so', async () => {
		const { data, standIn, start, lines } = await world();
		const listener = await unusedPort();
		const left = await standIn.leaveServe(listener);
		await writeFile(
			join(data, TAILNET_FILE),
			JSON.stringify({ on: false, serve: { pid: left.pid, listener } })
		);
		// With no tailscaled, nothing is served: a foreground serve's setting ends with it.
		await standIn.set({ running: false });
		const daemon = await start();
		await daemon.tailnet.settled();
		expect(await standIn.calls()).toContainEqual({ pid: left.pid, ended: true });
		expect(await remembered(data)).toEqual({ on: false });
		expect(lines.join('\n')).not.toContain('could not yet stop');
	});

	it('makes a serve left behind end when it will not when asked, and checks it is still one first', async () => {
		const { data, standIn, start, logged } = await world();
		const listener = await unusedPort();
		await standIn.set({ ignoreTerm: true });
		const left = await standIn.leaveServe(listener);
		await standIn.set({ ignoreTerm: false });
		await writeFile(
			join(data, TAILNET_FILE),
			JSON.stringify({ on: true, serve: { pid: left.pid, listener } })
		);
		const daemon = await start();
		await daemon.tailnet.settled();
		await logged('an earlier diff delver left behind');
		expect(daemon.tailnet.state()).toEqual({ kind: 'serving', address: STAND_IN_ADDRESS });
		expect((await standIn.serves()).map((s) => s.pid)).not.toContain(left.pid);
		expect(serveCalls(await standIn.calls())).not.toContain('serve --https=12321 off');
	});

	it('waits for Tailscale to stop listing its serve before the next daemon looks, so it is not taken for another’s', async () => {
		const { data, standIn, start, lines } = await world();
		// tailscaled lists a serve a moment after it ends.
		await standIn.set({ lingerMs: 600 });
		const first = await start();
		value(await clientOf(first).changeTailnet(true));
		await first.stop();
		expect(await remembered(data)).toEqual({ on: true });

		const second = await start();
		await second.tailnet.settled();
		expect(second.tailnet.state()).toEqual({ kind: 'serving', address: STAND_IN_ADDRESS });
		expect(lines.join('\n')).not.toContain('Something else already serves port 12321');
	});

	it('records its serve as soon as it is started, before Tailscale lists it, and forgets it once a start cut short has ended it', async () => {
		const { data, standIn, start } = await world();
		await standIn.set({ serveHeld: true });
		const daemon = await start();
		const turning = clientOf(daemon).changeTailnet(true);
		// Recorded while it starts, as a daemon killed now would leave it, and still off.
		await expect
			.poll(async () => (existsSync(join(data, TAILNET_FILE)) ? await remembered(data) : undefined))
			.toMatchObject({ on: false, serve: {} });
		const file = z.object({ serve: z.object({ pid: z.number() }) }).parse(await remembered(data));
		const pid = file.serve.pid;
		expect(await remembered(data)).toEqual({
			on: false,
			serve: { pid, listener: daemon.tailnetPort() }
		});
		expect(running(pid)).toBe(true);
		expect(await standIn.serves()).toEqual([]);
		// The process recorded is the serve, once it has begun.
		await expect
			.poll(async () =>
				(await standIn.calls()).some(
					(call) => call.pid === pid && 'args' in call && call.args[1] !== 'status'
				)
			)
			.toBe(true);
		expect(serveCalls(await standIn.calls())).toHaveLength(1);

		value(await clientOf(daemon).changeTailnet(false));
		expect(value(await turning)).toMatchObject({ kind: 'refused', stillOn: false });
		expect(running(pid)).toBe(false);
		expect(await remembered(data)).toEqual({ on: false });
	});

	it('says it is starting, to pages and the command, while a daemon started with it on starts to serve, and where once it serves', async () => {
		const { data, standIn, start } = await world();
		await writeFile(join(data, TAILNET_FILE), JSON.stringify({ on: true }));
		await standIn.set({ serveHeld: true });
		const daemon = await start();
		const client = clientOf(daemon);
		expect(value(await client.tailnetState())).toEqual({ kind: 'starting' });
		// Still starting once its serve runs and waits to serve, however long that is.
		await expect.poll(async () => serveCalls(await standIn.calls())).toHaveLength(1);
		expect(await standIn.serves()).toEqual([]);
		expect(value(await client.tailnetState())).toEqual({ kind: 'starting' });
		await standIn.set({ serveHeld: false });
		await expect
			.poll(async () => value(await client.tailnetState()))
			.toEqual({ kind: 'serving', address: STAND_IN_ADDRESS });
	});

	it('says it is starting while the command turns it on, and off again when that does not serve', async () => {
		const { standIn, start } = await world();
		await standIn.set({ serveHeld: true });
		const daemon = await start();
		const client = clientOf(daemon);
		const turning = client.changeTailnet(true);
		await expect.poll(async () => value(await client.tailnetState())).toEqual({ kind: 'starting' });
		// What was said to be starting is said to have been turned off, not that it was never on.
		expect(value(await client.changeTailnet(false))).toEqual({ kind: 'off', wasOn: true });
		expect(value(await turning)).toMatchObject({ kind: 'refused', stillOn: false });
		expect(value(await client.tailnetState())).toEqual({ kind: 'off' });

		// Refused by Tailscale, it is off again, not starting.
		await standIn.set({ serveHeld: false, backendState: 'NeedsLogin' });
		expect(value(await client.changeTailnet(true))).toMatchObject({
			kind: 'refused',
			stillOn: false
		});
		expect(value(await client.tailnetState())).toEqual({ kind: 'off' });
	});

	it('turns off at once while a start hangs, serving nothing', async () => {
		const { data, standIn, start } = await world();
		await writeFile(join(data, TAILNET_FILE), JSON.stringify({ on: true }));
		await standIn.set({ hang: true });
		const daemon = await start();
		// It has asked Tailscale, which hangs.
		await expect.poll(async () => (await standIn.calls()).length).toBeGreaterThan(0);
		const off = await settlesThoughTailscaleHangs(clientOf(daemon).changeTailnet(false));
		expect(value(off)).toEqual({ kind: 'off', wasOn: true });
		await settlesThoughTailscaleHangs(daemon.tailnet.settled());
		// What it asked was cut short, not waited out.
		await noneLeftHanging(standIn);
		expect(daemon.tailnet.state()).toEqual({ kind: 'off' });
		expect(await remembered(data)).toEqual({ on: false });
		await standIn.set({ hang: false });
		expect(serveCalls(await standIn.calls())).toEqual([]);
		expect(await standIn.serves()).toEqual([]);
		expect(daemon.tailnetPort()).toBeUndefined();
	});

	it('stops well within the time a replacing command allows, though Tailscale hangs', async () => {
		const { data, standIn, start } = await world();
		await writeFile(join(data, TAILNET_FILE), JSON.stringify({ on: true }));
		await standIn.set({ hang: true });
		// What it gives Tailscale fits in what the command that replaces it waits for.
		expect(STOP_WITHIN_MS).toBeLessThan(REPLACED_STOPS_WITHIN_MS);
		const starting = await start();
		await expect.poll(async () => (await standIn.calls()).length).toBeGreaterThan(0);
		await settlesThoughTailscaleHangs(starting.stop());
		await noneLeftHanging(standIn);

		await standIn.set({ hang: false });
		const serving = await start();
		await serving.tailnet.settled();
		const [serve] = await standIn.serves();
		if (serve === undefined) throw new Error('no serve');
		await standIn.set({ hang: true });
		const before = (await standIn.calls()).filter((call) => 'args' in call).length;
		// It asks Tailscale whether its serve is gone, which hangs, and stops all the same.
		await settlesThoughTailscaleHangs(serving.stop());
		expect((await standIn.calls()).filter((call) => 'args' in call).length).toBeGreaterThan(before);
		await noneLeftHanging(standIn);
		// Its serve ended, but Tailscale could not say so: the next daemon takes it as its own.
		expect(await remembered(data)).toEqual({
			on: true,
			serve: { pid: serve.pid, listener: Number(new URL(serve.proxy).port) }
		});
		await standIn.set({ hang: false });
		const next = await start();
		await next.tailnet.settled();
		expect(next.tailnet.state()).toEqual({ kind: 'serving', address: STAND_IN_ADDRESS });
	});

	it('takes an off the command wrote without it as final, never serving again on its own', async () => {
		const { data, standIn, start, logged } = await world();
		const clock = startClock();
		const checks: (() => Promise<void>)[] = [];
		const daemon = await start({
			clock,
			repeat: (check) => {
				checks.push(check);
				return () => undefined;
			}
		});
		const check = async (): Promise<void> => {
			for (const run of checks) await run();
			await daemon.tailnet.settled();
		};
		value(await clientOf(daemon).changeTailnet(true));
		const [serve] = await standIn.serves();
		if (serve === undefined) throw new Error('no serve');
		// As diff-delver tailscale off does when it takes the daemon for gone: off, and its serve ended.
		await writeFile(join(data, TAILNET_FILE), JSON.stringify({ on: false }));
		process.kill(serve.pid, 'SIGTERM');
		await logged('turned off for your tailnet by diff-delver tailscale off');
		await daemon.tailnet.settled();
		expect(daemon.tailnet.state()).toEqual({ kind: 'off' });
		expect(await remembered(data)).toEqual({ on: false });
		clock.advance(TAILNET_RETRY_EVERY_MS);
		await check();
		expect(await standIn.serves()).toEqual([]);
		expect(serveCalls(await standIn.calls())).toHaveLength(1);
	});

	it('reads the data folder again before it tries to serve, so an off written meanwhile wins', async () => {
		const { data, standIn, start } = await world();
		await writeFile(join(data, TAILNET_FILE), JSON.stringify({ on: true }));
		await standIn.set({ running: false });
		const clock = startClock();
		const checks: (() => Promise<void>)[] = [];
		const daemon = await start({
			clock,
			repeat: (check) => {
				checks.push(check);
				return () => undefined;
			}
		});
		await daemon.tailnet.settled();
		expect(daemon.tailnet.state()).toMatchObject({ kind: 'not-serving' });
		await writeFile(join(data, TAILNET_FILE), JSON.stringify({ on: false }));
		await standIn.set({ running: true });
		clock.advance(TAILNET_RETRY_EVERY_MS);
		for (const run of checks) await run();
		await daemon.tailnet.settled();
		expect(daemon.tailnet.state()).toEqual({ kind: 'off' });
		expect(serveCalls(await standIn.calls())).toEqual([]);
		expect(await remembered(data)).toEqual({ on: false });
	});

	it('says why it cannot serve when it starts, and tries again every minute, reading the name again', async () => {
		const { data, standIn, start, logged, lines } = await world();
		await writeFile(join(data, TAILNET_FILE), JSON.stringify({ on: true }));
		await standIn.set({ running: false });
		const clock = startClock();
		const checks: (() => Promise<void>)[] = [];
		const daemon = await start({
			clock,
			repeat: (check) => {
				checks.push(check);
				return () => undefined;
			}
		});
		const check = async (): Promise<void> => {
			for (const run of checks) await run();
			await daemon.tailnet.settled();
		};
		await daemon.tailnet.settled();
		await logged('cannot serve on your tailnet now: Tailscale is not running');
		expect(daemon.tailnet.state()).toMatchObject({ kind: 'not-serving' });
		expect(daemon.tailnetPort()).toBeUndefined();
		expect((await clientOf(daemon).daemonInfo()).ok).toBe(true);
		// Tried again for the same reason, it does not say it again.
		clock.advance(TAILNET_RETRY_EVERY_MS);
		await check();
		expect(lines.filter((line) => line.includes('Tailscale is not running'))).toHaveLength(1);

		await standIn.set({
			running: true,
			dnsName: 'desk.example-tailnet.ts.net.',
			certDomains: ['desk.example-tailnet.ts.net']
		});
		clock.advance(TAILNET_RETRY_EVERY_MS - 1);
		await check();
		expect(daemon.tailnet.state()).toMatchObject({ kind: 'not-serving' });
		clock.advance(1);
		await check();
		expect(daemon.tailnet.state()).toEqual({
			kind: 'serving',
			address: 'https://desk.example-tailnet.ts.net:12321'
		});

		// Its serve ends of itself: it says why, and serves again a minute later.
		const [serve] = await standIn.serves();
		if (serve === undefined) throw new Error('no serve');
		process.kill(serve.pid, 'SIGTERM');
		await logged('Tailscale stopped serving diff delver');
		await daemon.tailnet.settled();
		expect(daemon.tailnet.state()).toMatchObject({ kind: 'not-serving' });
		expect(daemon.tailnetPort()).toBeUndefined();
		await check();
		expect(daemon.tailnet.state()).toMatchObject({ kind: 'not-serving' });
		clock.advance(TAILNET_RETRY_EVERY_MS);
		await check();
		expect(daemon.tailnet.state()).toMatchObject({ kind: 'serving' });
		expect(await standIn.serves()).toHaveLength(1);
	});

	it('while serving, serves again at a new name, and stops when Tailscale does, reading its status every minute', async () => {
		const { standIn, start, logged } = await world();
		const clock = startClock();
		const checks: (() => Promise<void>)[] = [];
		const daemon = await start({
			clock,
			repeat: (check) => {
				checks.push(check);
				return () => undefined;
			}
		});
		const check = async (): Promise<void> => {
			for (const run of checks) await run();
			await daemon.tailnet.settled();
		};
		value(await clientOf(daemon).changeTailnet(true));
		await standIn.set({
			dnsName: 'desk.example-tailnet.ts.net.',
			certDomains: ['desk.example-tailnet.ts.net']
		});
		clock.advance(TAILNET_RETRY_EVERY_MS - 1);
		await check();
		expect(daemon.tailnet.state()).toEqual({ kind: 'serving', address: STAND_IN_ADDRESS });
		clock.advance(1);
		await check();
		await logged('now named desk.example-tailnet.ts.net');
		expect(daemon.tailnet.state()).toEqual({
			kind: 'serving',
			address: 'https://desk.example-tailnet.ts.net:12321'
		});
		const serves = await standIn.serves();
		expect(serves.map((s) => s.proxy)).toEqual([
			`http://127.0.0.1:${String(daemon.tailnetPort())}`
		]);

		// tailscale down: it stops serving there, says why, and tries again a minute later.
		await standIn.set({ backendState: 'Stopped' });
		clock.advance(TAILNET_RETRY_EVERY_MS);
		await check();
		expect(daemon.tailnet.state()).toMatchObject({ kind: 'not-serving' });
		await logged('cannot serve on your tailnet now: Tailscale is not running');
		expect(await standIn.serves()).toEqual([]);
		expect(daemon.tailnetPort()).toBeUndefined();
		await standIn.set({ backendState: 'Running' });
		clock.advance(TAILNET_RETRY_EVERY_MS);
		await check();
		expect(daemon.tailnet.state()).toMatchObject({ kind: 'serving' });
	});

	describe('checks what Tailscale needs before remembering anything', () => {
		const cases: readonly {
			readonly what: string;
			readonly set: Parameters<TailscaleStandIn['set']>[0];
			readonly says: string;
		}[] = [
			{ what: 'running', set: { running: false }, says: 'Tailscale is not running' },
			{ what: 'signed in', set: { backendState: 'NeedsLogin' }, says: 'not signed in' },
			{
				what: 'HTTPS certificates',
				set: { certDomains: [] },
				says: 'https://login.tailscale.com/admin/dns'
			},
			{
				what: 'operator rights',
				set: { operator: false },
				says:
					process.platform === 'darwin'
						? 'Tailscale denied permission'
						: 'sudo tailscale set --operator=$USER'
			},
			{
				what: 'port 12321 free',
				set: { background: [{ port: 12321, proxy: 'http://127.0.0.1:3000' }] },
				says: 'Something else already serves port 12321'
			}
		];
		for (const { what, set, says } of cases) {
			it(`: ${what}`, async () => {
				const { data, standIn, start } = await world();
				await standIn.set(set);
				const daemon = await start();
				const change = value(await clientOf(daemon).changeTailnet(true));
				expect(change).toMatchObject({ kind: 'refused', stillOn: false });
				if (change.kind !== 'refused') throw new Error(change.kind);
				expect(change.reason).toContain(says);
				expect(await rememberedOrOff(data)).toEqual({ on: false });
				expect(daemon.tailnetPort()).toBeUndefined();
				expect(await standIn.serves()).toEqual([]);
				expect(daemon.tailnet.state()).toEqual({ kind: 'off' });
			});
		}

		for (const saysOn of ['stdout', 'stderr'] as const) {
			it(`: Serve enabled on the tailnet, which serve asks for, on ${saysOn}, and waits`, async () => {
				const { data, standIn, start } = await world();
				await standIn.set({ serveNotEnabled: true, saysOn });
				const daemon = await start();
				const change = value(await clientOf(daemon).changeTailnet(true));
				expect(change).toEqual({
					kind: 'refused',
					reason:
						'Serve is not enabled on your tailnet. Turn it on at https://login.tailscale.com/f/serve?node=nExample, as Tailscale asks.',
					stillOn: false
				});
				expect(await rememberedOrOff(data)).toEqual({ on: false });
				expect(daemon.tailnetPort()).toBeUndefined();
				// The serve that waited is killed.
				const [serve] = (await standIn.calls()).filter(
					(call) => 'args' in call && call.args[0] === 'serve' && call.args[1] !== 'status'
				);
				if (serve === undefined) throw new Error('no serve');
				await expect.poll(() => running(serve.pid)).toBe(false);
			});
		}

		it(': nothing more than Tailscale listing it, for a serve that says nothing', async () => {
			const { data, standIn, start } = await world();
			await standIn.set({ quiet: true });
			const daemon = await start();
			expect(value(await clientOf(daemon).changeTailnet(true))).toEqual({
				kind: 'serving',
				address: STAND_IN_ADDRESS,
				newly: true
			});
			expect(await remembered(data)).toMatchObject({ on: true });
		});

		it(': the tailscale command', async () => {
			const { data, start } = await world();
			const daemon = await start({
				tailscale: {
					command: tailscaleCommand(join(data, 'no-such-tailscale')),
					account: testAccount()
				}
			});
			const change = value(await clientOf(daemon).changeTailnet(true));
			expect(change).toMatchObject({ kind: 'refused', stillOn: false });
			if (change.kind !== 'refused') throw new Error(change.kind);
			expect(change.reason).toContain('cannot find the tailscale command');
		});

		it(': the default data folder and a supported system', async () => {
			const { data, standIn, start } = await world();
			const other = await start({ machine: { defaultDataDirectory: await tempDirectory() } });
			const notDefault = value(await clientOf(other).changeTailnet(true));
			expect(notDefault).toMatchObject({ kind: 'refused', stillOn: false });
			if (notDefault.kind !== 'refused') throw new Error(notDefault.kind);
			expect(notDefault.reason).toContain('default instance');
			await other.stop();
			const elsewhere = await start({
				tailscale: { command: standIn.command, account: testAccount(), platform: 'win32' }
			});
			const unsupported = value(await clientOf(elsewhere).changeTailnet(true));
			expect(unsupported).toMatchObject({ kind: 'refused', stillOn: false });
			if (unsupported.kind !== 'refused') throw new Error(unsupported.kind);
			expect(unsupported.reason).toContain('not offered on Windows');
			expect(await standIn.calls()).toEqual([]);
			expect(existsSync(join(data, TAILNET_FILE))).toBe(false);
		});
	});
});
