/**
 * The launcher, in the test's own process: `diff-delver stop`'s half signals a
 * process only when a daemon answers for it, never one a lockfile merely names;
 * finding a daemon of another release uses a newer one as it is and
 * replaces an older one, but never one serving a database this copy is too old
 * for, nor one another copy keeps starting; a daemon the call started itself
 * is used, whatever its version; and a daemon started as a systemd user
 * service, with a stand-in systemd, says when it is ready, or is seen to have
 * ended.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, onTestFinished } from 'vitest';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { join } from 'node:path';
import { BUILT_COMMAND } from '../../../../tests/support/build.ts';
import { testDaemon, version } from '../../../../tests/support/daemons.ts';
import { DATABASE_FILE, LATEST_VERSION } from '../db/index.ts';
import { parseServiceUnit } from '#lib/core/daemon/service-unit.tiny.ts';
import { systemdStandIn, type SystemdStandIn } from '../../../../tests/support/systemd-stand-in.ts';
import {
	describeLaunchError,
	describeServiceNotStarted,
	ensureDaemon,
	LOG_NAME,
	START_WITHIN_MS,
	stopDaemon,
	versionOnDisk
} from './launcher.ts';
import type { DaemonStart } from './user-service.ts';
import { serviceDescription } from '#lib/core/daemon/user-service.ts';
import { lockfilePath, readLockfile } from './lockfile.ts';

/** Any program that is not diff delver, running until the test finishes. */
async function unrelatedProcess(): Promise<ChildProcess & { readonly pid: number }> {
	const other = spawn('sleep', ['60'], { stdio: 'ignore' });
	onTestFinished(() => {
		other.kill();
	});
	await new Promise<void>((resolve, reject) => {
		other.once('spawn', resolve);
		other.once('error', reject);
	});
	const { pid } = other;
	if (pid === undefined) throw new Error('no pid');
	return Object.assign(other, { pid });
}

describe('diff-delver stop', () => {
	it('leaves alone a process a lockfile names when the daemon that answers there is another process', async () => {
		const dataDirectory = await tempDirectory();
		const daemon = await testDaemon({ dataDirectory });
		const other = await unrelatedProcess();
		// The lockfile names the daemon's port and token, but another process.
		const held = await readLockfile(dataDirectory);
		if (held.kind !== 'lock') throw new Error('no lock');
		await writeFile(lockfilePath(dataDirectory), JSON.stringify({ ...held.lock, pid: other.pid }));
		expect(await stopDaemon(dataDirectory)).toEqual({ kind: 'stale' });
		expect(await readLockfile(dataDirectory)).toEqual({ kind: 'none' });
		expect(other.exitCode).toBeNull();
		expect(other.signalCode).toBeNull();
		// Nor was the daemon asked to stop: it still answers.
		expect((await fetch(`${daemon.origin}/api/daemon`)).status).toBe(403);
	});

	it('stops a daemon that answers', async () => {
		const dataDirectory = await tempDirectory();
		const daemon = await testDaemon({ dataDirectory });
		expect(await stopDaemon(dataDirectory)).toEqual({ kind: 'stopped' });
		await daemon.stopped;
		expect(await readLockfile(dataDirectory)).toEqual({ kind: 'none' });
	});
});

describe('finding a daemon of another release', () => {
	it('uses a newer one as it is, and says it is newer', async () => {
		const dataDirectory = await tempDirectory();
		const daemon = await testDaemon({ dataDirectory, version: version('0.3.0+aaaaaaaaaaaa') });
		// Were it to start a daemon of its own, this command could not.
		const nowhere = join(await tempDirectory(), 'no-such-command.js');
		const launched = await ensureDaemon(dataDirectory, version('0.2.0+bbbbbbbbbbbb'), nowhere);
		expect(launched).toEqual({
			ok: true,
			value: {
				connection: {
					port: daemon.port,
					token: daemon.token,
					mcpToken: daemon.mcpToken,
					origin: daemon.origin
				},
				found: { kind: 'newer', version: '0.3.0+aaaaaaaaaaaa' }
			}
		});
		expect((await fetch(`${daemon.origin}/api/daemon`)).status).toBe(403);
		expect(await readLockfile(dataDirectory)).toMatchObject({
			kind: 'lock',
			lock: { version: '0.3.0+aaaaaaaaaaaa' }
		});
	});

	it('stops an older one, to start its own in its place', async () => {
		const dataDirectory = await tempDirectory();
		const daemon = await testDaemon({ dataDirectory, version: version('0.1.0+aaaaaaaaaaaa') });
		const nowhere = join(await tempDirectory(), 'no-such-command.js');
		const launched = await ensureDaemon(dataDirectory, version('0.2.0+bbbbbbbbbbbb'), nowhere);
		await daemon.stopped;
		// The test's command cannot start: what matters is that the older daemon was stopped for it.
		expect(launched.ok ? undefined : launched.error.kind).toBe('StartFailed');
	});
});

describe('another copy that keeps starting its own daemon', () => {
	it('is said so, once this call has replaced it as often as it will, and never taken for this call’s own', async () => {
		const dataDirectory = await tempDirectory();
		const lockfile = lockfilePath(dataDirectory);
		const OLDER = '0.1.0+aaaaaaaaaaaa';
		let port = 0;
		// A process of its own to name in the lockfile, never the test's: a stop that fell back to a signal would end it.
		const stand = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], {
			stdio: 'ignore'
		});
		onTestFinished(() => {
			stand.kill();
		});
		const pid = stand.pid;
		if (pid === undefined) throw new Error('no process for the stand-in daemon');
		/** Each time it is asked to stop, it is back at once under a lockfile of its own. */
		const relock = async (): Promise<void> => {
			await writeFile(
				lockfile,
				JSON.stringify({
					port,
					pid,
					token: randomBytes(32).toString('hex'),
					version: OLDER,
					startedAt: Date.UTC(2026, 0, 15, 9, 30)
				})
			);
		};
		let stops = 0;
		const other = createServer((request, response) => {
			response.setHeader('content-type', 'application/json');
			if (request.method === 'POST' && request.url === '/api/daemon/stop') {
				stops += 1;
				void relock().then(() => {
					response.end(JSON.stringify({ stopping: true }));
				});
				return;
			}
			response.end(JSON.stringify({ version: OLDER, pid }));
		});
		await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
		onTestFinished(() => {
			other.close();
			other.closeAllConnections();
		});
		const address = other.address();
		if (address === null || typeof address === 'string') throw new Error('no port');
		port = address.port;
		await relock();
		// Were it to start a daemon of its own, this command could not.
		const nowhere = join(await tempDirectory(), 'no-such-command.js');
		const launched = await ensureDaemon(dataDirectory, version('0.2.0+bbbbbbbbbbbb'), nowhere);
		expect(launched).toEqual({ ok: false, error: { kind: 'KeptReplaced', version: OLDER } });
		expect(stops).toBe(3);
		if (!launched.ok) {
			expect(describeLaunchError(launched.error)).toMatch(
				/^Another diff delver, 0\.1\.0, kept starting for this data folder/
			);
		}
	});
});

describe('a copy too old for the data folder', () => {
	it('keeps the daemon that is running, and says this copy is older than its data folder', async () => {
		const dataDirectory = await tempDirectory();
		const daemon = await testDaemon({ dataDirectory, version: version('0.0.1-dev+aaaaaaaaaaaa') });
		// A newer diff delver has changed the database in a way this copy does not know.
		const database = new DatabaseSync(join(dataDirectory, DATABASE_FILE));
		database
			.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
			.run(LATEST_VERSION + 1, 'from a newer diff delver', 0);
		database.close();
		const nowhere = join(await tempDirectory(), 'no-such-command.js');
		const launched = await ensureDaemon(dataDirectory, version('0.0.1+bbbbbbbbbbbb'), nowhere);
		expect(launched).toMatchObject({
			ok: true,
			value: {
				connection: { port: daemon.port, token: daemon.token },
				found: { kind: 'database-newer', version: '0.0.1-dev+aaaaaaaaaaaa' }
			}
		});
		expect((await fetch(`${daemon.origin}/api/daemon`)).status).toBe(403);
		expect(await readLockfile(dataDirectory)).toMatchObject({
			kind: 'lock',
			lock: { version: '0.0.1-dev+aaaaaaaaaaaa' }
		});
	});
});

describe('a daemon the call started', () => {
	it('is used, though it reports another version than the caller was given', async () => {
		const dataDirectory = await tempDirectory();
		onTestFinished(async () => {
			await stopDaemon(dataDirectory);
		});
		// As a long-running MCP shim gives the version it started with, from before a rebuild.
		const launched = await ensureDaemon(
			dataDirectory,
			version('0.0.1-dev+000000000000'),
			BUILT_COMMAND
		);
		expect(launched).toMatchObject({ ok: true, value: { found: { kind: 'own' } } });
		const lock = await readLockfile(dataDirectory);
		if (lock.kind !== 'lock' || !launched.ok) throw new Error('no daemon');
		expect(launched.value.connection.token).toBe(lock.lock.token);
		// The one daemon it started, from the command on disk, whose version that is.
		expect(lock.lock.version).toBe(await versionOnDisk(BUILT_COMMAND));
	});
});

describe('a daemon started as a systemd user service', () => {
	/** The service start, with the stand-in systemd: never systemd's own. */
	async function asService(dataDirectory: AbsolutePath): Promise<{
		readonly start: DaemonStart;
		readonly standIn: SystemdStandIn;
	}> {
		const standIn = await systemdStandIn();
		const unit = parseServiceUnit('diff-delver-launcher-test');
		if (!unit.ok) throw new Error('no unit');
		return {
			standIn,
			start: {
				way: 'service',
				unit: unit.value,
				serveArguments: ['--data-directory', dataDirectory],
				dataHome: dataDirectory,
				systemd: standIn.commands
			}
		};
	}

	it('is started by its service, says it is ready in the file it is given, and is used', async () => {
		const dataDirectory = await tempDirectory();
		onTestFinished(async () => {
			await stopDaemon(dataDirectory);
		});
		const { start, standIn } = await asService(dataDirectory);
		const launched = await ensureDaemon(
			dataDirectory,
			version('0.0.1-dev+000000000000'),
			BUILT_COMMAND,
			{ start }
		);
		expect(launched).toMatchObject({ ok: true, value: { found: { kind: 'own' } } });
		const lock = await readLockfile(dataDirectory);
		if (lock.kind !== 'lock' || !launched.ok) throw new Error('no daemon');
		expect(launched.value.connection.token).toBe(lock.lock.token);
		const [run] = (await standIn.calls()).filter(
			(call) => call.which === 'run' && call.args.includes('--')
		);
		// The same Node and command, serving the data folder, with what it said in its log.
		expect(run?.args.slice(run.args.indexOf('--') + 1)).toEqual([
			process.execPath,
			BUILT_COMMAND,
			'serve',
			'--data-directory',
			dataDirectory
		]);
		// Its description names the data folder it serves.
		expect(run?.args).toContain(
			`--description=diff delver, instance launcher-test, data folder ${dataDirectory}`
		);
		// Variables by name, but for the ready file and the service's name, which are no secret.
		const withValues = run?.args.filter(
			(arg) => arg.startsWith('--setenv=') && arg.slice('--setenv='.length).includes('=')
		);
		expect(withValues?.map((arg) => arg.split('=')[1])).toEqual([
			'DIFF_DELVER_READY_FILE',
			'DIFF_DELVER_SERVICE_UNIT',
			'XDG_DATA_HOME'
		]);
		expect(await readFile(join(dataDirectory, LOG_NAME), 'utf8')).toMatch(/ started at http/);
		// The ready file is gone once read.
		expect(
			(await readdir(dataDirectory)).filter((name) => name.startsWith('daemon-ready'))
		).toEqual([]);
	});

	it('runs a command whose path has a $ in it as it is, on a systemd old or new', async () => {
		const built = await versionOnDisk(BUILT_COMMAND);
		if (built === undefined) throw new Error('no version');
		for (const systemdVersion of [255, 253]) {
			const dataDirectory = await tempDirectory();
			onTestFinished(async () => {
				await stopDaemon(dataDirectory);
			});
			const { start, standIn } = await asService(dataDirectory);
			await standIn.set({ version: systemdVersion });
			// The command, by a folder whose name a systemd that expands would read as variables.
			const folder = join(await tempDirectory(), 'a $HOME ${USER} b');
			await mkdir(folder);
			const entry = join(folder, 'diff-delver.js');
			await symlink(BUILT_COMMAND, entry);
			const launched = await ensureDaemon(dataDirectory, built, entry, { start });
			expect(launched.ok ? launched.value.found : describeLaunchError(launched.error)).toEqual({
				kind: 'own'
			});
			const run = (await standIn.calls()).find(
				(call) => call.which === 'run' && call.args.includes('--')
			);
			expect(run?.args.includes('--expand-environment=no')).toBe(systemdVersion >= 254);
		}
	});

	it('takes systemctl failing to say whether its service runs for no answer, not for a crash', async () => {
		const dataDirectory = await tempDirectory();
		onTestFinished(async () => {
			await stopDaemon(dataDirectory);
		});
		const { start, standIn } = await asService(dataDirectory);
		await standIn.set({ failActiveState: true });
		const built = await versionOnDisk(BUILT_COMMAND);
		if (built === undefined) throw new Error('no version');
		const launched = await ensureDaemon(dataDirectory, built, BUILT_COMMAND, { start });
		expect(launched).toMatchObject({ ok: true, value: { found: { kind: 'own' } } });
	});

	it('says it stopped while starting, without waiting out the time limit, when its service ends without a word', async () => {
		const dataDirectory = await tempDirectory();
		const { start } = await asService(dataDirectory);
		const nowhere = join(await tempDirectory(), 'no-such-command.js');
		const began = Date.now();
		const launched = await ensureDaemon(dataDirectory, version('0.0.1-dev+000000000000'), nowhere, {
			start
		});
		expect(launched.ok ? undefined : describeLaunchError(launched.error)).toMatch(
			/stopped while it was starting/
		);
		expect(Date.now() - began).toBeLessThan(START_WITHIN_MS / 2);
	});

	/** The description the command gives its service for `dataDirectory`. */
	function ourDescription(start: DaemonStart, dataDirectory: AbsolutePath): string {
		if (start.way !== 'service') throw new Error('not a service');
		return serviceDescription(start.unit, dataDirectory);
	}

	/** A unit of the stand-in's, of the start's name, that runs and serves nothing, as another command's still starting. */
	async function unitStarting(
		standIn: SystemdStandIn,
		start: DaemonStart,
		description: string
	): Promise<void> {
		if (start.way !== 'service') throw new Error('not a service');
		const unit = start.unit;
		await new Promise<void>((resolve, reject) => {
			execFile(
				standIn.commands.run,
				[
					'--user',
					`--unit=${unit}`,
					`--description=${description}`,
					'--',
					process.execPath,
					'-e',
					'setTimeout(() => {}, 60000)'
				],
				(error) => {
					if (error === null) resolve();
					else reject(new Error(error.message));
				}
			);
		});
		onTestFinished(async () => {
			await new Promise((resolve) => {
				execFile(standIn.commands.ctl, ['--user', 'stop', `${unit}.service`], resolve);
			});
		});
	}

	/** Waits until the stand-in has been asked something `times` times more than `before`. */
	async function askedAgain(standIn: SystemdStandIn, before: number, times: number): Promise<void> {
		while ((await standIn.calls()).length < before + times) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	}

	it('waits on a unit of its name another command is still starting, and uses the daemon that then answers', async () => {
		const dataDirectory = await tempDirectory();
		const { start, standIn } = await asService(dataDirectory);
		await unitStarting(standIn, start, ourDescription(start, dataDirectory));
		const before = (await standIn.calls()).length;
		const launching = ensureDaemon(dataDirectory, version('test'), BUILT_COMMAND, { start });
		await askedAgain(standIn, before, 3);
		// The other command's daemon comes up.
		const daemon = await testDaemon({ dataDirectory });
		const launched = await launching;
		expect(launched.ok ? launched.value.connection.token : launched.error).toBe(daemon.token);
		// It never ran a unit of its own, nor started one in the background.
		expect(
			(await standIn.calls())
				.slice(before)
				.filter((call) => call.which === 'run' && call.args.includes('--'))
		).toEqual([]);
		expect(await readFile(join(dataDirectory, LOG_NAME), 'utf8')).not.toMatch(/background/);
	});

	it('takes systemd refusing a name another command took a moment ago as the same wait', async () => {
		const dataDirectory = await tempDirectory();
		const { start, standIn } = await asService(dataDirectory);
		await unitStarting(standIn, start, ourDescription(start, dataDirectory));
		// Its look finds no unit, as one made just before the other command's start would.
		await standIn.set({ hideLoaded: true });
		const before = (await standIn.calls()).length;
		const launching = ensureDaemon(dataDirectory, version('test'), BUILT_COMMAND, { start });
		await askedAgain(standIn, before, 4);
		const daemon = await testDaemon({ dataDirectory });
		const launched = await launching;
		expect(launched.ok ? launched.value.connection.token : launched.error).toBe(daemon.token);
		// systemd refused its unit, and it waited instead of starting one in the background.
		expect(
			(await standIn.calls())
				.slice(before)
				.filter((call) => call.which === 'run' && call.args.includes('--')).length
		).toBeGreaterThan(0);
		expect(await readFile(join(dataDirectory, LOG_NAME), 'utf8')).not.toMatch(/background/);
		expect((await readLockfile(dataDirectory)).kind).toBe('lock');
	});

	it('leaves a unit of its name that it did not start alone, says so, and runs in the background', async () => {
		const dataDirectory = await tempDirectory();
		onTestFinished(async () => {
			await stopDaemon(dataDirectory);
		});
		const { start, standIn } = await asService(dataDirectory);
		if (start.way !== 'service') throw new Error('not a service');
		// A service someone made by hand, with the name this instance's would have.
		await unitStarting(standIn, start, 'diff delver (main)');
		const theirs = await standIn.pidOf(start.unit);
		const built = await versionOnDisk(BUILT_COMMAND);
		if (built === undefined) throw new Error('no version');
		const began = Date.now();
		const launched = await ensureDaemon(dataDirectory, built, BUILT_COMMAND, { start });
		if (!launched.ok) throw new Error(describeLaunchError(launched.error));
		expect(launched.value.notice).toMatch(
			/already named diff-delver-launcher-test \(“diff delver \(main\)”\), and diff delver did not start it/
		);
		// Not waited on, nor stopped, nor asked to stop.
		expect(Date.now() - began).toBeLessThan(START_WITHIN_MS / 2);
		expect(await standIn.pidOf(start.unit)).toBe(theirs);
		expect((await standIn.calls()).some((call) => call.args.includes('stop'))).toBe(false);
		const lock = await readLockfile(dataDirectory);
		expect(lock.kind === 'lock' ? lock.lock.pid : undefined).not.toBe(theirs);
		expect(await readFile(join(dataDirectory, LOG_NAME), 'utf8')).toMatch(
			/in the background instead/
		);
	});

	it('leaves a unit of its name started for another data folder alone, says so, and runs in the background', async () => {
		const dataDirectory = await tempDirectory();
		onTestFinished(async () => {
			await stopDaemon(dataDirectory);
		});
		const { start, standIn } = await asService(dataDirectory);
		if (start.way !== 'service') throw new Error('not a service');
		// The same instance's service, started from a shell whose default data folder is elsewhere.
		const elsewhere = await tempDirectory();
		await unitStarting(standIn, start, ourDescription(start, elsewhere));
		const theirs = await standIn.pidOf(start.unit);
		const built = await versionOnDisk(BUILT_COMMAND);
		if (built === undefined) throw new Error('no version');
		const began = Date.now();
		const launched = await ensureDaemon(dataDirectory, built, BUILT_COMMAND, { start });
		if (!launched.ok) throw new Error(describeLaunchError(launched.error));
		expect(launched.value.notice).toContain(
			`The service diff-delver-launcher-test of your session is diff delver for another data folder, ${elsewhere},`
		);
		// Not waited on, nor stopped, nor advised to be stopped.
		expect(launched.value.notice).not.toMatch(/systemctl/);
		expect(Date.now() - began).toBeLessThan(START_WITHIN_MS / 2);
		expect(await standIn.pidOf(start.unit)).toBe(theirs);
		expect((await standIn.calls()).some((call) => call.args.includes('stop'))).toBe(false);
		const lock = await readLockfile(dataDirectory);
		expect(lock.kind === 'lock' ? lock.lock.pid : undefined).not.toBe(theirs);
		expect(await readFile(join(dataDirectory, LOG_NAME), 'utf8')).toMatch(
			/in the background instead/
		);
	});

	it('names a unit it did not start by its description only when it has one', async () => {
		const { start } = await asService(await tempDirectory());
		if (start.way !== 'service') throw new Error('not a service');
		expect(
			describeServiceNotStarted({ kind: 'not-ours', unit: start.unit, description: '' })
		).toMatch(/^A service of your session is already named diff-delver-launcher-test, and /);
	});

	it('gives two commands starting it at once the one daemon', async () => {
		const dataDirectory = await tempDirectory();
		onTestFinished(async () => {
			await stopDaemon(dataDirectory);
		});
		const { start, standIn } = await asService(dataDirectory);
		// The built command's own version, so neither takes the other's daemon for another version's.
		const built = await versionOnDisk(BUILT_COMMAND);
		if (built === undefined) throw new Error('no version');
		const [first, second] = await Promise.all(
			[0, 1].map(() => ensureDaemon(dataDirectory, built, BUILT_COMMAND, { start }))
		);
		const lock = await readLockfile(dataDirectory);
		if (lock.kind !== 'lock') throw new Error('no daemon');
		expect(first?.ok ? first.value.connection.token : first).toBe(lock.lock.token);
		expect(second?.ok ? second.value.connection.token : second).toBe(lock.lock.token);
		// The daemon is the unit's, not one started in the background.
		if (start.way !== 'service') throw new Error('not a service');
		expect(lock.lock.pid).toBe(await standIn.pidOf(start.unit));
		expect(await readFile(join(dataDirectory, LOG_NAME), 'utf8')).not.toMatch(/background/);
	});
});
