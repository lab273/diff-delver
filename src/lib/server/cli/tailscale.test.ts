/**
 * `diff-delver --tailscale`, `diff-delver tailscale` and `diff-delver
 * tailscale off` (DESIGN 9.2), run from the build as a person runs them, with
 * the stand-in `tailscale` (`tests/support/tailscale-stand-in.ts`), never the
 * machine's. A daemon the test starts in its own process stands in for the
 * machine's default data folder's, at a free port, never 12321: it reports
 * the built command's own version, so the command uses it as it is.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
	tailscaleCommand,
	type TailscaleCommand
} from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parseAccountId, type AccountId } from '#lib/core/account-id.tiny.ts';
import { FIRST_PAGE_SLOWER, WHO_CAN_REACH } from '#lib/core/tailscale/tailnet-state.ts';
import { BUILT_COMMAND } from '../../../../tests/support/build.ts';
import type { CodeVersion } from '#lib/core/code-version.tiny.ts';
import { versionOfLine } from '#lib/core/cli/version-line.ts';
import { clientOf, testDaemon, version } from '../../../../tests/support/daemons.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import {
	defineFixture,
	tempDirectory,
	useFixture
} from '../../../../tests/support/fixture-repos.ts';
import { reviewer, type Reviewer } from '../../../../tests/support/reviewer-git.ts';
import {
	STAND_IN_ADDRESS,
	tailscaleStandIn,
	type StandInState,
	type TailscaleStandIn
} from '../../../../tests/support/tailscale-stand-in.ts';
import type { RunningDaemon } from '../daemon/daemon.ts';
import { daemonAccount } from '../daemon/tailnet-listener.ts';
import { TAILNET_FILE } from '../tailscale/tailnet-file.ts';

const edited = defineFixture('tailscale-command-edited', async (repo) => {
	await repo.write('src/a.ts', 'export const a = 1;\n');
	await repo.commit('base');
	await repo.write('src/a.ts', 'export const a = 2;\n');
});

interface Ran {
	readonly code: number;
	readonly stdout: string;
	readonly stderr: string;
}

function testAccount(): AccountId {
	const parsed = parseAccountId(daemonAccount() ?? -1);
	if (!parsed.ok) throw new Error('These tests need a system with accounts.');
	return parsed.value;
}

/** Runs the built command in `cwd`, with the stand-in first on `PATH` and no display. */
function run(
	args: readonly string[],
	cwd: string,
	who: Reviewer,
	standIn: TailscaleStandIn
): Promise<Ran> {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		...who.gitEnv,
		PATH: `${standIn.folder}:${process.env['PATH'] ?? ''}`
	};
	delete env['DISPLAY'];
	delete env['WAYLAND_DISPLAY'];
	delete env['DIFF_DELVER_DATA_DIRECTORY'];
	return new Promise((resolve) => {
		execFile(process.execPath, [BUILT_COMMAND, ...args], { cwd, env }, (error, stdout, stderr) => {
			const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
			resolve({ code, stdout, stderr });
		});
	});
}

let builtVersion: Promise<CodeVersion> | undefined;

/** The built command's version, which a daemon must report for the command to use it as it is. */
function commandVersion(who: Reviewer): Promise<CodeVersion> {
	builtVersion ??= tempDirectory().then(async (folder) => {
		const standIn = await tailscaleStandIn();
		const printed = await run(['--version'], folder, who, standIn);
		const found = versionOfLine(printed.stdout.trim());
		if (found === undefined) throw new Error(`No version in: ${printed.stdout}`);
		return found;
	});
	return builtVersion;
}

interface World {
	readonly who: Reviewer;
	readonly data: AbsolutePath;
	readonly standIn: TailscaleStandIn;
	readonly daemon: RunningDaemon;
	readonly repo: string;
	readonly diffDelver: (...args: readonly string[]) => Promise<Ran>;
}

/** A daemon of the machine's default data folder, as the test plays it, with the stand-in. */
async function world(
	state: Partial<StandInState> = {},
	command?: TailscaleCommand,
	daemonVersion?: CodeVersion
): Promise<World> {
	const who = await reviewer();
	const data = await tempDirectory();
	const standIn = await tailscaleStandIn();
	await standIn.set(state);
	const daemon = await testDaemon({
		dataDirectory: data,
		who,
		version: daemonVersion ?? (await commandVersion(who)),
		machine: { defaultDataDirectory: data },
		tailscale: { command: command ?? standIn.command, account: testAccount() }
	});
	const repo = (await useFixture(edited)).dir;
	return {
		who,
		data,
		standIn,
		daemon,
		repo,
		diffDelver: (...args) =>
			run([...args, '--no-open', '--data-directory', data], repo, who, standIn)
	};
}

describe('diff-delver --tailscale', () => {
	it('turns serving on the tailnet on, says who can reach it, and still opens the diff', async () => {
		const { diffDelver, standIn } = await world();
		const on = await diffDelver('--tailscale');
		expect(on.code).toBe(0);
		const lines = on.stdout.trimEnd().split('\n');
		expect(lines).toContain(`diff delver is on your tailnet too, at ${STAND_IN_ADDRESS}`);
		expect(lines.filter((line) => line === WHO_CAN_REACH)).toHaveLength(1);
		expect(lines).toContain(FIRST_PAGE_SLOWER);
		expect(on.stdout).toContain('Uncommitted changes in');
		expect(on.stdout).toMatch(/Open this in your browser: http:\/\/127\.0\.0\.1:\d+\/diffs\//);
		expect(await standIn.serves()).toHaveLength(1);

		// Given again, it says where, and nothing more.
		const again = await diffDelver('open', 'working-tree', '--tailscale');
		expect(again.stdout).toContain(`diff delver is on your tailnet, at ${STAND_IN_ADDRESS}`);
		expect(again.stdout).not.toContain(WHO_CAN_REACH);

		const status = await diffDelver('tailscale');
		expect(status.code).toBe(0);
		expect(status.stdout).toContain(`diff delver is on your tailnet, at ${STAND_IN_ADDRESS}`);
		expect(status.stdout).toContain('Run diff-delver tailscale off');

		const off = await diffDelver('tailscale', 'off');
		expect(off.code).toBe(0);
		expect(off.stdout).toContain('diff delver is no longer on your tailnet.');
		expect(await standIn.serves()).toEqual([]);
		const after = await diffDelver('tailscale');
		expect(after.stdout).toContain('diff delver is not on your tailnet.');
	});

	describe('says what is missing and carries on without it, remembering nothing', () => {
		const cases: readonly {
			readonly what: string;
			readonly state: Partial<StandInState>;
			readonly says: string;
		}[] = [
			{
				what: 'Tailscale not running',
				state: { running: false },
				says:
					process.platform === 'darwin'
						? 'Open the Tailscale app and connect'
						: 'Start it with tailscale up'
			},
			{
				what: 'signed out',
				state: { backendState: 'NeedsLogin' },
				says: 'not signed in to a tailnet'
			},
			{
				what: 'no HTTPS certificates',
				state: { certDomains: [] },
				says: 'public log of certificates'
			},
			{
				what: 'no operator rights',
				state: { operator: false },
				says:
					process.platform === 'darwin'
						? 'Tailscale denied permission'
						: 'sudo tailscale set --operator=$USER'
			},
			{
				what: 'the port served by another',
				state: { background: [{ port: 12321, proxy: 'http://127.0.0.1:3000' }] },
				says: 'already serves port 12321'
			}
		];
		for (const { what, state, says } of cases) {
			it(what, async () => {
				const { diffDelver, data, standIn } = await world(state);
				const ran = await diffDelver('--tailscale');
				expect(ran.code).toBe(0);
				expect(ran.stdout).toContain(says);
				expect(ran.stdout).toContain(
					'diff delver is not on your tailnet. Once that is done, run diff-delver --tailscale again.'
				);
				expect(ran.stdout).toContain('Open this in your browser:');
				// Nothing on: at most off, once a serve it started and recorded has ended.
				if (existsSync(join(data, TAILNET_FILE))) {
					expect(JSON.parse(await readFile(join(data, TAILNET_FILE), 'utf8'))).toEqual({
						on: false
					});
				}
				expect(await standIn.serves()).toEqual([]);
			});
		}

		it('no tailscale command', async () => {
			const data = await tempDirectory();
			const { diffDelver } = await world({}, tailscaleCommand(join(data, 'tailscale')));
			const ran = await diffDelver('--tailscale');
			expect(ran.code).toBe(0);
			expect(ran.stdout).toContain('cannot find the tailscale command');
			expect(ran.stdout).toContain('Open this in your browser:');
		});
	});

	it('is turned off with no daemon running without starting one, ending a serve left behind', async () => {
		const who = await reviewer();
		const standIn = await tailscaleStandIn();
		const data = await tempDirectory();
		const listener = 40000 + (process.pid % 20000);
		const left = await standIn.leaveServe(listener);
		await writeFile(
			join(data, TAILNET_FILE),
			JSON.stringify({ on: true, serve: { pid: left.pid, listener } })
		);
		const off = await run(['tailscale', 'off', '--data-directory', data], data, who, standIn);
		expect(off.code).toBe(0);
		expect(off.stdout).toContain('diff delver is no longer on your tailnet.');
		expect(existsSync(join(data, 'daemon.lock'))).toBe(false);
		expect(await standIn.serves()).toEqual([]);
		expect(JSON.parse(await readFile(join(data, TAILNET_FILE), 'utf8'))).toEqual({ on: false });
		// Nothing was served first.
		const serves = (await standIn.calls()).flatMap((call) =>
			'args' in call && call.args[0] === 'serve' && call.args[1] !== 'status'
				? [call.args.join(' ')]
				: []
		);
		expect(serves).toEqual([`serve --https=12321 http://127.0.0.1:${String(listener)}`]);

		const again = await run(['tailscale', 'off', '--data-directory', data], data, who, standIn);
		expect(again.stdout).toContain('diff delver was not on your tailnet.');
		expect(existsSync(join(data, 'daemon.lock'))).toBe(false);
	});

	it('is turned off with no daemon running though tailscaled is not, forgetting a serve that has ended', async () => {
		const who = await reviewer();
		const standIn = await tailscaleStandIn();
		const data = await tempDirectory();
		const listener = 40000 + ((process.pid + 1) % 20000);
		const left = await standIn.leaveServe(listener);
		await writeFile(
			join(data, TAILNET_FILE),
			JSON.stringify({ on: true, serve: { pid: left.pid, listener } })
		);
		await standIn.set({ running: false });
		const off = await run(['tailscale', 'off', '--data-directory', data], data, who, standIn);
		expect(off.stderr).toBe('');
		expect(off.code).toBe(0);
		expect(off.stdout).toContain('diff delver is no longer on your tailnet.');
		expect(JSON.parse(await readFile(join(data, TAILNET_FILE), 'utf8'))).toEqual({ on: false });
	});

	it('waits for a daemon whose process runs but does not answer, never taking it for gone', async () => {
		const who = await reviewer();
		const standIn = await tailscaleStandIn();
		const data = await tempDirectory();
		await writeFile(join(data, TAILNET_FILE), JSON.stringify({ on: true }));
		// A daemon slow to answer: its process runs, and its port drops every connection.
		let asked = 0;
		const port = createServer((socket) => {
			asked += 1;
			socket.destroy();
		});
		await new Promise<void>((resolve) => port.listen(0, '127.0.0.1', resolve));
		onTestFinished(() => {
			port.close();
		});
		const address = port.address();
		if (typeof address !== 'object' || address === null) throw new Error('no port');
		const slow = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], {
			stdio: 'ignore'
		});
		onTestFinished(() => {
			slow.kill('SIGKILL');
		});
		await writeFile(
			join(data, 'daemon.lock'),
			JSON.stringify({
				port: address.port,
				pid: slow.pid,
				token: 'a'.repeat(64),
				version: '0.0.1',
				startedAt: Date.UTC(2026, 0, 15)
			})
		);
		let done = false;
		const off = run(['tailscale', 'off', '--data-directory', data], data, who, standIn).then(
			(ran) => {
				done = true;
				return ran;
			}
		);
		// Asked again and again, rather than taken for gone.
		await expect.poll(() => asked).toBeGreaterThanOrEqual(3);
		expect(done).toBe(false);
		expect(JSON.parse(await readFile(join(data, TAILNET_FILE), 'utf8'))).toEqual({ on: true });
		// Gone, it is no daemon, and the command turns it off itself.
		slow.kill('SIGKILL');
		const ran = await off;
		expect(ran.code).toBe(0);
		expect(ran.stdout).toContain('diff delver is no longer on your tailnet.');
		expect(JSON.parse(await readFile(join(data, TAILNET_FILE), 'utf8'))).toEqual({ on: false });
	});

	it('is turned off through a daemon of another version, which is never replaced to do it', async () => {
		const { diffDelver, daemon, data, standIn } = await world({}, undefined, version('test'));
		value(await clientOf(daemon).changeTailnet(true));
		const lock = await readFile(join(data, 'daemon.lock'), 'utf8');
		const off = await diffDelver('tailscale', 'off');
		expect(off.stderr).toBe('');
		expect(off.code).toBe(0);
		expect(off.stdout).toContain('diff delver is no longer on your tailnet.');
		expect(off.stdout).not.toContain('replaced');
		expect(await standIn.serves()).toEqual([]);
		expect(daemon.tailnet.state()).toEqual({ kind: 'off' });
		// The same daemon, still running.
		expect(await readFile(join(data, 'daemon.lock'), 'utf8')).toBe(lock);
		expect((await clientOf(daemon).daemonInfo()).ok).toBe(true);
	});

	it('is turned off alone beside a daemon from before serving on the tailnet, which cannot be asked', async () => {
		const who = await reviewer();
		const standIn = await tailscaleStandIn();
		const data = await tempDirectory();
		// An older diff delver: it answers who it is, and knows no tailnet.
		const older = createHttpServer((request, response) => {
			if (request.url === '/api/daemon') {
				response.writeHead(200, { 'content-type': 'application/json' });
				response.end(JSON.stringify({ version: '0.0.1', pid: process.pid }));
				return;
			}
			response.writeHead(404, { 'content-type': 'text/plain' });
			response.end('Not Found');
		});
		await new Promise<void>((resolve) => older.listen(0, '127.0.0.1', resolve));
		onTestFinished(() => {
			older.close();
		});
		const address = older.address();
		if (typeof address !== 'object' || address === null) throw new Error('no port');
		await writeFile(
			join(data, 'daemon.lock'),
			JSON.stringify({
				port: address.port,
				pid: process.pid,
				token: 'a'.repeat(64),
				version: '0.0.1',
				startedAt: Date.UTC(2026, 0, 15)
			})
		);
		const listener = 40000 + ((process.pid + 2) % 20000);
		const left = await standIn.leaveServe(listener);
		await writeFile(
			join(data, TAILNET_FILE),
			JSON.stringify({ on: true, serve: { pid: left.pid, listener } })
		);
		const off = await run(['tailscale', 'off', '--data-directory', data], data, who, standIn);
		expect(off.stderr).toBe('');
		expect(off.code).toBe(0);
		expect(off.stdout).toContain('diff delver is no longer on your tailnet.');
		expect(await standIn.serves()).toEqual([]);
		expect(JSON.parse(await readFile(join(data, TAILNET_FILE), 'utf8'))).toEqual({ on: false });
	});

	it('is only for the default data folder’s diff delver, and carries on for any other', async () => {
		const who = await reviewer();
		const standIn = await tailscaleStandIn();
		const data = await tempDirectory();
		onTestFinished(async () => {
			await run(['stop', '--data-directory', data], data, who, standIn);
		});
		const repo = (await useFixture(edited)).dir;
		const ran = await run(
			['--tailscale', '--no-open', '--data-directory', data],
			repo,
			who,
			standIn
		);
		expect(ran.code).toBe(0);
		expect(ran.stdout).toContain('Only diff delver’s default instance can be served');
		expect(ran.stdout).toContain('Open this in your browser:');
		expect(await standIn.calls()).toEqual([]);
	});

	it('is never taken by diff-delver mcp, and by nothing that opens nothing', async () => {
		const who = await reviewer();
		const standIn = await tailscaleStandIn();
		const data = await tempDirectory();
		const mcp = await run(['mcp', '--tailscale', '--data-directory', data], data, who, standIn);
		expect(mcp.code).toBe(2);
		expect(mcp.stderr).toContain('diff-delver mcp never takes --tailscale');
		const stop = await run(['stop', '--tailscale', '--data-directory', data], data, who, standIn);
		expect(stop.code).toBe(2);
		expect(stop.stderr).toContain('--tailscale goes with diff-delver alone');
		expect(existsSync(join(data, 'daemon.lock'))).toBe(false);
	});
});
