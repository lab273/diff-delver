/**
 * How `diff-delver tailscale off` finds the daemon of its data folder
 * (`tailnet-off.ts`, DESIGN 9.2): it turns off alone only when no daemon can be
 * running, and waits for one whose process exists but does not answer, since
 * it may be slow or still starting.
 */
import { spawn } from 'node:child_process';
import { utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { testDaemon } from '../../../../tests/support/daemons.ts';
import { LOCKFILE_NAME } from '../daemon/lockfile.ts';
import { daemonToTurnOff } from './tailnet-off.ts';

/** A port nothing listens on. */
async function unusedPort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	await new Promise((resolve) => server.close(resolve));
	if (typeof address !== 'object' || address === null) throw new Error('no port');
	return address.port;
}

/** A process that runs until the test is done, and does not answer as a daemon. */
function quietProcess(): number {
	const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], {
		stdio: 'ignore'
	});
	onTestFinished(() => {
		child.kill('SIGKILL');
	});
	if (child.pid === undefined) throw new Error('no process');
	return child.pid;
}

/** A lockfile naming `pid` at `port`, as a daemon writes one. */
async function lockfile(data: string, pid: number, port: number): Promise<void> {
	await writeFile(
		join(data, LOCKFILE_NAME),
		JSON.stringify({
			port,
			pid,
			token: 'a'.repeat(64),
			version: '0.0.1',
			startedAt: Date.UTC(2026, 0, 15)
		})
	);
}

describe('diff-delver tailscale off finds its daemon', () => {
	it('as none when there is no lockfile, or its process does not exist', async () => {
		const data = await tempDirectory();
		expect(await daemonToTurnOff(data, 0)).toEqual({ kind: 'none' });
		const ended = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
		await new Promise((resolve) => ended.once('exit', resolve));
		await lockfile(data, ended.pid ?? 0, await unusedPort());
		expect(await daemonToTurnOff(data, 0)).toEqual({ kind: 'none' });
	});

	it('as silent, after waiting, when its process exists but does not answer', async () => {
		const data = await tempDirectory();
		const pid = quietProcess();
		await lockfile(data, pid, await unusedPort());
		const began = Date.now();
		const found = await daemonToTurnOff(data, 600);
		expect(Date.now() - began).toBeGreaterThanOrEqual(600);
		expect(found).toMatchObject({ kind: 'silent', lock: { pid } });
	});

	it('as none at once when its process started after the lockfile was written', async () => {
		const data = await tempDirectory();
		const pid = quietProcess();
		// Written long before the process started, as by a daemon killed outright
		// whose id the system has since given to another program.
		await lockfile(data, pid, await unusedPort());
		const long = new Date(Date.now() - 60 * 60 * 1000);
		await utimes(join(data, LOCKFILE_NAME), long, long);
		expect(await daemonToTurnOff(data, 30_000)).toEqual({ kind: 'none' });
	});

	it('as answering once it answers, while it waits', async () => {
		const data = await tempDirectory();
		await lockfile(data, quietProcess(), await unusedPort());
		const finding = daemonToTurnOff(data, 30_000);
		// The daemon it waited for takes over the lockfile, as one that starts does.
		const daemon = await testDaemon({ dataDirectory: data });
		expect(await finding).toMatchObject({ kind: 'answering', lock: { pid: process.pid } });
		await daemon.stop();
	});
});
