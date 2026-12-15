/**
 * `diff-delver upgrade` (DESIGN 2, "Upgrades"): when this copy is the one npx
 * keeps, removes that one folder, `<cache>/_npx/<hash>`, and runs `npx --yes
 * <release address> --version`, which downloads the newest release into it
 * again and says its version. Any other copy is left as it is, with what to do
 * instead (`core/cli/upgrade.ts`).
 *
 * The folder is removed only when it is plainly npx's copy of this package:
 * found from the command's file with every link resolved, a folder itself and
 * not a link, holding the `package.json` npx writes, with its `_npx` record,
 * recording that it was installed from the release's address, and diff
 * delver's own in `node_modules/diff-delver`. `rm` removes links
 * inside it as links, never what they point at. The `npx` run is the one on
 * `PATH`, with this process's environment, so it uses the same cache.
 *
 * The daemon of the instance the command selects, when it is running from that
 * copy, as a systemd user service often is, is stopped first as `diff-delver
 * stop` stops it, so it never loads parts of the new release into the old one;
 * the next command starts the new release's. A daemon that will not stop keeps
 * its copy: nothing is removed.
 */
import { spawn } from 'node:child_process';
import { lstat, readFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { RELEASE_ADDRESS } from '#lib/core/agent-setup/agent-server.ts';
import type { CodeVersion } from '#lib/core/code-version.tiny.ts';
import type { ProcessId } from '#lib/core/process-id.tiny.ts';
import {
	copyKindOf,
	describeDaemonWouldNotStop,
	describeNotFetched,
	describeOtherAddress,
	describeNotPlainlyNpx,
	describeNotRemoved,
	describeNotUpgraded,
	describeUpgraded,
	FETCH_NEWEST_ARGUMENTS,
	STOPPED_DAEMON
} from '#lib/core/cli/upgrade.ts';
import { versionOfLine } from '#lib/core/cli/version-line.ts';
import { releaseOfCodeVersion } from '#lib/core/release-version.tiny.ts';
import { stopDaemon } from '#lib/server/daemon/launcher.ts';
import { readLockfile } from '#lib/server/daemon/lockfile.ts';
import { probeLock } from '#lib/server/daemon/probe.ts';
import { macProcess } from '#lib/server/tailscale/macos.ts';
import { processArguments } from '#lib/server/tailscale/processes.ts';

/** How long npx has to download the newest release and run it. */
const NPX_SECONDS = 300;

export interface UpgradeTerminal {
	readonly print: (line: string) => void;
	readonly printError: (line: string) => void;
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

const NpxRecord = z.object({ _npx: z.object({ packages: z.array(z.string()) }) });
const OurPackage = z.object({ name: z.literal('diff-delver') });

/** Why `folder` is not plainly npx's copy of diff delver from the release's address, said in full; undefined when it is. */
async function notPlainlyNpx(folder: string): Promise<string | undefined> {
	const kind = await lstat(folder).catch(() => undefined);
	if (kind === undefined || kind.isSymbolicLink() || !kind.isDirectory()) {
		return describeNotPlainlyNpx(folder, 'it is not a folder of its own');
	}
	const json = async (path: string): Promise<unknown> => {
		const read: unknown = JSON.parse(await readFile(path, 'utf8'));
		return read;
	};
	const record = NpxRecord.safeParse(
		await json(join(folder, 'package.json')).catch(() => undefined)
	);
	if (!record.success) {
		return describeNotPlainlyNpx(folder, 'it has no package.json as npx writes it');
	}
	const ours = await json(join(folder, 'node_modules', 'diff-delver', 'package.json')).catch(
		() => undefined
	);
	if (!OurPackage.safeParse(ours).success) {
		return describeNotPlainlyNpx(folder, 'diff delver’s own package.json is not in it');
	}
	const { packages } = record.data._npx;
	if (!packages.includes(RELEASE_ADDRESS)) return describeOtherAddress(folder, packages);
	return undefined;
}

/** macOS ps joins arguments with spaces. The daemon can use another Node installation. */
export function servesFrom(command: string, folder: string): boolean {
	return ['.bin/diff-delver', 'diff-delver/bin/diff-delver.js'].some((entry) =>
		`${command.trimEnd()} `.includes(` ${folder}/node_modules/${entry} serve `)
	);
}

/** Whether a process was started by a file inside `folder`, with links resolved; undefined when its arguments cannot be read. */
async function runsFrom(pid: ProcessId, folder: string): Promise<boolean | undefined> {
	if (process.platform === 'darwin') {
		const command = await macProcess(pid, 'args');
		return command === undefined ? undefined : servesFrom(command, folder);
	}
	const args = await processArguments(pid);
	if (args === undefined) return undefined;
	const inside = await Promise.all(
		args
			.filter((arg) => arg.startsWith('/'))
			.map(async (arg) => (await realpath(arg).catch(() => arg)).startsWith(`${folder}/`))
	);
	return inside.includes(true);
}

/**
 * Stops the daemon of `dataDirectory` when it is running from `folder`, as
 * `diff-delver stop` does: false when it would not stop. A daemon that does
 * not answer, or runs from elsewhere, is left alone.
 */
async function stopDaemonRunningFrom(
	dataDirectory: AbsolutePath,
	folder: string,
	terminal: UpgradeTerminal
): Promise<boolean> {
	const content = await readLockfile(dataDirectory);
	if (content.kind !== 'lock') return true;
	if ((await probeLock(content.lock)).kind !== 'answering') return true;
	if ((await runsFrom(content.lock.pid, folder)) !== true) return true;
	const stopped = await stopDaemon(dataDirectory);
	switch (stopped.kind) {
		case 'stopped':
			terminal.print(STOPPED_DAEMON);
			return true;
		case 'not-running':
		case 'stale':
			return true;
		case 'would-not-stop':
			terminal.printError(describeDaemonWouldNotStop(folder, stopped.pid));
			return false;
	}
}

/** What npx printed and how it ended. */
interface NpxRun {
	readonly ok: boolean;
	readonly stdout: string;
	/** What went wrong, in a sentence, when it did not end well. */
	readonly detail: string;
}

function runNpx(): Promise<NpxRun> {
	return new Promise((resolve) => {
		const out: Buffer[] = [];
		const errors: Buffer[] = [];
		const child = spawn('npx', [...FETCH_NEWEST_ARGUMENTS], { stdio: ['ignore', 'pipe', 'pipe'] });
		let timedOut = false;
		const limit = setTimeout(() => {
			timedOut = true;
			child.kill('SIGTERM');
		}, NPX_SECONDS * 1000);
		child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
		child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
		child.on('error', (error: NodeJS.ErrnoException) => {
			clearTimeout(limit);
			resolve({
				ok: false,
				stdout: '',
				detail:
					error.code === 'ENOENT'
						? 'npx was not found; it comes with Node.'
						: `npx could not be run (${error.message}).`
			});
		});
		child.on('close', (code, signal) => {
			clearTimeout(limit);
			const stdout = Buffer.concat(out).toString('utf8');
			if (code === 0) {
				resolve({ ok: true, stdout, detail: '' });
				return;
			}
			const said = Buffer.concat(errors)
				.toString('utf8')
				.split('\n')
				.map((line) => line.trim())
				.filter((line) => line !== '')
				.at(-1);
			const ended = timedOut
				? `npx was stopped after ${String(NPX_SECONDS / 60)} minutes`
				: signal === null
					? `npx ended with status ${String(code)}`
					: `npx was ended by ${signal}`;
			resolve({
				ok: false,
				stdout,
				detail: said === undefined ? `${ended}.` : `${ended}, saying: ${said}`
			});
		});
	});
}

/** `diff-delver upgrade`, for the copy whose command file is `entry`; its exit status. */
export async function upgrade(
	entry: string,
	mine: CodeVersion,
	dataDirectory: AbsolutePath,
	terminal: UpgradeTerminal
): Promise<number> {
	const real = await realpath(entry).catch(() => entry);
	const copy = copyKindOf(real);
	if (copy.kind !== 'npx') {
		terminal.print(describeNotUpgraded(copy));
		return 1;
	}
	const why = await notPlainlyNpx(copy.folder);
	if (why !== undefined) {
		terminal.printError(why);
		return 1;
	}
	if (!(await stopDaemonRunningFrom(dataDirectory, copy.folder, terminal))) return 1;
	try {
		await rm(copy.folder, { recursive: true });
	} catch (error) {
		terminal.printError(describeNotRemoved(copy.folder, message(error)));
		return 1;
	}
	terminal.print(`Removed the copy npx kept, ${copy.folder}. Downloading the newest release…`);
	const ran = await runNpx();
	if (!ran.ok) {
		terminal.printError(describeNotFetched(copy.folder, ran.detail));
		return 1;
	}
	const now = ran.stdout
		.split('\n')
		.map((line) => versionOfLine(line))
		.findLast((version) => version !== undefined);
	terminal.print(
		describeUpgraded(
			releaseOfCodeVersion(mine),
			now === undefined ? undefined : releaseOfCodeVersion(now)
		)
	);
	return 0;
}
