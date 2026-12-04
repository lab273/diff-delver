/**
 * How the command finds the daemon of its data folder, starting one when there
 * is none (DESIGN 3):
 *
 * - a lockfile whose daemon answers, with the command's own version: used;
 * - one whose daemon answers with a newer release than the command's: used as
 *   it is, since npx often runs an older copy after a newer one has started, and
 *   the older copy could not read a database the newer one has changed. The
 *   command says so, and how to bring the copy up to date;
 * - one whose daemon answers with an older release, or a version that cannot
 *   be put in order with the command's (a development build on either side, or
 *   one release built from different code, `orderOfDaemon`): that daemon is
 *   asked to stop and a new one is started, so a person who updated diff
 *   delver is never left talking to the old one. The new one listens where the
 *   old one did when it can (`stable-port.ts`), the old one having let its port
 *   go before its lockfile, so its open pages reach the new one and offer to
 *   reload; the command says which. Not when the data folder's database has a
 *   migration this copy does not know: its own daemon would refuse the
 *   database, leaving nothing serving the folder, so the running one is used
 *   as it is, and the command says how to bring this copy up to date;
 * - a daemon this same call started: used, whatever version it reports. It
 *   was started from `entry`, which may have been rebuilt since the version
 *   the caller gives was read, as it is under a long-running MCP shim;
 * - a stale lockfile (its process is gone, or it does not answer) or none: a
 *   new daemon is started, which replaces the stale lockfile. A process a stale
 *   lockfile names is never signalled: it may be any program by now.
 *
 * A new daemon is `diff-delver serve`, writing to `daemon.log` in the data
 * folder, started as a systemd user service of its own where the session has
 * one (DESIGN 3.3, `core/daemon/user-service.ts`), so it outlives whatever ran
 * the command, and otherwise in the background, detached from the terminal. It
 * says when it is listening, or why it could not start, over an IPC channel
 * or, as a service, which has none, in a file the command names, so the command
 * waits for exactly that and no longer, and for what it says when it could not
 * listen on its preferred port, which the command says too.
 */
import { execFile, spawn } from 'node:child_process';
import { mkdir, open, readFile, rm, type FileHandle } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { StopRequest } from '#lib/api/schemas.ts';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { CodeVersion } from '#lib/core/code-version.tiny.ts';
import { orderOfDaemon } from '#lib/core/cli/replaced-daemon.ts';
import type { PortNumber } from '#lib/core/port-number.tiny.ts';
import type { ProcessId } from '#lib/core/process-id.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import { LATEST_VERSION, newestMigrationIn } from '../db/index.ts';
import { connectionOf, type DaemonConnection } from './daemon.ts';
import { readLockfile, removeLockfileIf, type Lock } from './lockfile.ts';
import { newReadyFile, START_WITHIN_MS } from './ready-files.ts';
import { clientFor, probeLock } from './probe.ts';
import { versionOfLine } from '#lib/core/cli/version-line.ts';
import { logEntry } from '#lib/core/daemon/log-line.ts';
import type { Instance } from '#lib/core/instance.ts';
import { systemClock } from '../system.ts';
import {
	daemonStartFor,
	startService,
	stopUnit,
	unitActive,
	type DaemonStart,
	type ServiceNotStarted
} from './user-service.ts';

export const LOG_NAME = 'daemon.log';

/**
 * What a daemon started by the command says once it is up, or has given up:
 * over its IPC channel, or as a service in the file the command named.
 */
export const ReadySignalSchema = z.discriminatedUnion('kind', [
	/** With what the daemon said when it could not listen on its preferred port, and its process. */
	z.object({
		kind: z.literal('ready'),
		notice: z.string().optional(),
		pid: z.number().optional()
	}),
	z.object({ kind: z.literal('failed'), message: z.string() })
]);
export type ReadySignal = z.output<typeof ReadySignalSchema>;

export type LaunchError =
	| { readonly kind: 'StartFailed'; readonly message: ReviewerMessage }
	| { readonly kind: 'OldDaemonWouldNotStop'; readonly lock: Lock }
	| { readonly kind: 'KeptReplaced'; readonly version: CodeVersion };

export function describeLaunchError(error: LaunchError): ReviewerMessage {
	switch (error.kind) {
		case 'StartFailed':
			return error.message;
		case 'OldDaemonWouldNotStop':
			return reviewerMessage(
				`A different version of diff delver is running (process ${String(error.lock.pid)}) and would not stop. Stop it with diff-delver stop, or end that process, then try again.`
			);
		case 'KeptReplaced':
			return reviewerMessage(
				`Another diff delver, ${error.version}, kept starting for this data folder while this copy started its own, as when two copies of different versions are run at once. Run one copy of diff delver for the data folder, or stop the other with diff-delver stop, then try again.`
			);
	}
}

/**
 * Which daemon the command got, for it to say: its own version's, one that
 * replaced another, a newer one already running, or one already running that
 * it kept because the data folder's database is newer than it knows.
 */
export type FoundDaemon =
	| { readonly kind: 'own' }
	| { readonly kind: 'replaced'; readonly version: CodeVersion; readonly port: PortNumber }
	| { readonly kind: 'newer'; readonly version: CodeVersion }
	| { readonly kind: 'database-newer'; readonly version: CodeVersion };

export interface Launched {
	readonly connection: DaemonConnection;
	readonly found: FoundDaemon;
	/** What a daemon this command started said when it could not listen on its preferred port. */
	readonly notice?: ReviewerMessage | undefined;
}

export { START_WITHIN_MS } from './ready-files.ts';

/** How long an old daemon has to stop when asked. */
const STOP_WITHIN_MS = 5_000;

/** Waits until the lockfile no longer holds `text`, or the time is up. */
async function lockReleased(
	dataDirectory: AbsolutePath,
	text: string,
	withinMs: number
): Promise<boolean> {
	const until = Date.now() + withinMs;
	for (;;) {
		const now = await readLockfile(dataDirectory);
		if (now.kind === 'none' || now.text !== text) return true;
		if (Date.now() > until) return false;
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

/**
 * Asks the daemon of `lock` to stop and waits for it to; ends its process if it
 * will not. The process is signalled only while a daemon answers at the
 * lockfile's port with its token and process id: a process the lockfile names
 * that does not answer may be any program that has since been given that id,
 * and is never touched. When nothing answers, the lockfile is stale and goes.
 */
export async function stopDaemonOf(
	dataDirectory: AbsolutePath,
	lock: Lock,
	text: string,
	why: StopRequest
): Promise<boolean> {
	await clientFor(lock).stopDaemon(why);
	if (await lockReleased(dataDirectory, text, STOP_WITHIN_MS)) return true;
	if ((await probeLock(lock)).kind === 'answering') {
		try {
			process.kill(lock.pid, 'SIGTERM');
		} catch {
			// Gone meanwhile.
		}
		if (await lockReleased(dataDirectory, text, STOP_WITHIN_MS)) return true;
		if ((await probeLock(lock)).kind === 'answering') return false;
	}
	await removeLockfileIf(dataDirectory, text);
	return true;
}

/**
 * Whether the data folder's database has a migration this copy does not know,
 * so a daemon of this copy would refuse it. A database that cannot be read, or
 * is not there, is no reason to keep a daemon: the new one says what is wrong.
 */
function databaseNewerThanThisCopy(dataDirectory: AbsolutePath): boolean {
	const newest = newestMigrationIn(dataDirectory);
	return newest.ok && newest.value !== undefined && newest.value > LATEST_VERSION;
}

/** A daemon this call started: its process id, and what it said of its port, if anything. */
interface Spawned {
	readonly pid: number | undefined;
	readonly notice: ReviewerMessage | undefined;
}

type StartSignal = ReadySignal | 'exited' | 'timed-out';

/** Starts `diff-delver serve` as `start` says, waits for it to listen, and gives what it started. */
async function spawnDaemon(
	dataDirectory: AbsolutePath,
	entry: string,
	start: DaemonStart
): Promise<Result<Spawned, LaunchError>> {
	const failed = (message: string): Result<never, LaunchError> =>
		err({ kind: 'StartFailed', message: reviewerMessage(message) });
	let log: FileHandle;
	try {
		await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
		log = await open(join(dataDirectory, LOG_NAME), 'a', 0o600);
	} catch (error) {
		return failed(
			`diff delver could not write to its data folder ${dataDirectory} (${error instanceof Error ? error.message : String(error)}). Check that you can write there, or choose another folder with --data-directory, then try again.`
		);
	}
	const logPath = join(dataDirectory, LOG_NAME);
	try {
		let started: { readonly signal: StartSignal; readonly pid: number | undefined } | undefined;
		/** What the command says of how it started the daemon, besides what the daemon said. */
		let said: string | undefined;
		if (start.way === 'service') {
			const asService = await startAsService(dataDirectory, entry, start, logPath);
			if (asService.ok) started = asService.value;
			else if (asService.error.kind === 'name-taken') {
				return failed(describeServiceNotStarted(asService.error));
			} else {
				// systemd would not start it, or the name is someone else's or another data
				// folder's: started in
				// the background instead, as before.
				if (asService.error.kind !== 'refused') said = describeServiceNotStarted(asService.error);
				await log.write(
					logEntry(
						systemClock.now(),
						`${describeServiceNotStarted(asService.error)} Starting diff delver in the background instead.`
					)
				);
			}
		}
		started ??= await startInBackground(entry, start.serveArguments, log);
		const { signal } = started;
		if (signal === 'exited') {
			return failed(`diff delver stopped while it was starting. What it wrote is in ${logPath}.`);
		}
		if (signal === 'timed-out') {
			return failed(
				`diff delver took too long to start. What it wrote is in ${logPath}; try again in a moment.`
			);
		}
		switch (signal.kind) {
			case 'ready': {
				const notices = [said, signal.notice].filter((text) => text !== undefined);
				return ok({
					pid: signal.pid ?? started.pid,
					notice: notices.length === 0 ? undefined : reviewerMessage(notices.join(' '))
				});
			}
			case 'failed':
				return failed(signal.message);
		}
	} finally {
		await log.close();
	}
}

/** Starts the daemon as a detached process of the command's, which says how starting went over IPC. */
async function startInBackground(
	entry: string,
	serveArguments: readonly string[],
	log: FileHandle
): Promise<{ readonly signal: StartSignal; readonly pid: number | undefined }> {
	const child = spawn(process.execPath, [entry, 'serve', ...serveArguments], {
		detached: true,
		stdio: ['ignore', log.fd, log.fd, 'ipc'],
		windowsHide: true
	});
	const signal = await new Promise<StartSignal>((resolve) => {
		const timer = setTimeout(() => {
			resolve('timed-out');
		}, START_WITHIN_MS);
		child.once('message', (message) => {
			clearTimeout(timer);
			const parsed = ReadySignalSchema.safeParse(message);
			resolve(parsed.success ? parsed.data : 'exited');
		});
		child.once('exit', () => {
			clearTimeout(timer);
			resolve('exited');
		});
		child.once('error', () => {
			clearTimeout(timer);
			resolve('exited');
		});
	});
	if (child.connected) child.disconnect();
	child.unref();
	if (signal === 'timed-out') child.kill();
	return { signal, pid: child.pid };
}

/** How often the command looks for the ready file of a daemon started as a service. */
const READY_CHECK_EVERY_MS = 25;
/** How often it asks systemd whether the service still runs, so one that ended is not waited for. */
const SERVICE_CHECK_EVERY_MS = 250;

/** What a daemon started as a service wrote in its ready file, or undefined while there is none yet. */
async function readySignalIn(path: string): Promise<ReadySignal | 'unreadable' | undefined> {
	let text: string;
	try {
		text = await readFile(path, 'utf8');
	} catch {
		return undefined;
	}
	try {
		const parsed = ReadySignalSchema.safeParse(JSON.parse(text));
		return parsed.success ? parsed.data : 'unreadable';
	} catch {
		return 'unreadable';
	}
}

/**
 * Starts the daemon as a systemd user service and waits for what it writes in
 * the ready file the command names, which it writes whole, or for its service
 * to end without writing it.
 */
async function startAsService(
	dataDirectory: AbsolutePath,
	entry: string,
	start: Extract<DaemonStart, { way: 'service' }>,
	logPath: string
): Promise<
	Result<{ readonly signal: StartSignal; readonly pid: number | undefined }, ServiceNotStarted>
> {
	const path = (text: string): AbsolutePath => {
		const parsed = parseAbsolutePath(resolve(text));
		if (!parsed.ok) throw new Error(`${text} is not a path.`);
		return parsed.value;
	};
	const readyFile = path(newReadyFile(dataDirectory));
	try {
		const started = await startService(
			{
				unit: start.unit,
				dataDirectory,
				node: path(process.execPath),
				entry: path(entry),
				serveArguments: start.serveArguments,
				dataHome: start.dataHome,
				log: path(logPath),
				readyFile
			},
			start.systemd,
			// A daemon it replaces has let its lockfile go, and is only exiting; one
			// another command started at the same moment may take as long to start.
			START_WITHIN_MS,
			() => daemonAnswers(dataDirectory)
		);
		if (!started.ok) return started;
		if (started.value === 'answering') return ok({ signal: { kind: 'ready' }, pid: undefined });
		const until = Date.now() + START_WITHIN_MS;
		let checkedService = Date.now();
		for (;;) {
			const signal = await readySignalIn(readyFile);
			if (signal === 'unreadable') return ok({ signal: 'exited', pid: undefined });
			if (signal !== undefined) return ok({ signal, pid: undefined });
			if (Date.now() > until) {
				await stopUnit(start.unit, start.systemd);
				return ok({ signal: 'timed-out', pid: undefined });
			}
			if (Date.now() - checkedService >= SERVICE_CHECK_EVERY_MS) {
				checkedService = Date.now();
				// Only an answer that it ended counts: one systemctl that failed is no crash.
				if ((await unitActive(start.unit, start.systemd)) === 'ended') {
					// It may have written the file just before it ended, or another daemon may answer now.
					const last = await readySignalIn(readyFile);
					if (last !== undefined && last !== 'unreadable')
						return ok({ signal: last, pid: undefined });
					if (await daemonAnswers(dataDirectory)) {
						return ok({ signal: { kind: 'ready' }, pid: undefined });
					}
					return ok({ signal: 'exited', pid: undefined });
				}
			}
			await new Promise((wait) => setTimeout(wait, READY_CHECK_EVERY_MS));
		}
	} finally {
		await rm(readyFile, { force: true });
	}
}

/** Whether a daemon answers for the data folder's lockfile now. */
async function daemonAnswers(dataDirectory: AbsolutePath): Promise<boolean> {
	const content = await readLockfile(dataDirectory);
	return content.kind === 'lock' && (await probeLock(content.lock)).kind === 'answering';
}

/** Why a daemon was not started as a service, for the person and the log. */
export function describeServiceNotStarted(error: ServiceNotStarted): string {
	switch (error.kind) {
		case 'name-taken':
			return `diff delver's service ${error.unit} is still there, and no diff delver of its data folder answered while the command waited for it. Stop it with systemctl --user stop ${error.unit}, then try again.`;
		case 'not-ours':
			return `A service of your session is already named ${error.unit}${error.description === '' ? '' : ` (“${error.description}”)`}, and diff delver did not start it, so it is left as it is and diff delver runs without a service of its own. To give diff delver the name, rename that service; or use another instance with --instance.`;
		case 'another-folder':
			return `The service ${error.unit} of your session is diff delver for another data folder, ${error.folder}, as when it was started from a shell with another XDG_DATA_HOME, so it is left as it is and diff delver for ${error.dataDirectory} runs without a service of its own. To share one, start diff delver with the same XDG_DATA_HOME as that one; or use another instance with --instance.`;
		case 'refused':
			return `diff delver could not be started as the service ${error.unit} of your session${error.said === '' ? '' : ` (systemd said: ${error.said})`}.`;
	}
}

/** How many daemons one call starts, or replaces, before it gives up. */
const MOST_STARTS = 3;

/**
 * The daemon of `dataDirectory` that runs `version`, started if need be. A
 * daemon is only ever said to be this call's own, or one it replaced, when it
 * is: one of another version still running after it has started or replaced
 * `MOST_STARTS`, as when another copy keeps starting its own, is
 * `KeptReplaced`.
 */
export async function ensureDaemon(
	dataDirectory: AbsolutePath,
	version: CodeVersion,
	entry: string,
	options: {
		/** How to start a daemon, when one is started; `daemonStartFor` decides by default. */
		readonly start?: DaemonStart;
		/** The instance whose data folder it is, or undefined for one given by itself (DESIGN 3.3). */
		readonly instance?: Instance | undefined;
	} = {}
): Promise<Result<Launched, LaunchError>> {
	let found: FoundDaemon = { kind: 'own' };
	/** The daemon this call started, if it started one. */
	let spawned: number | undefined;
	let notice: ReviewerMessage | undefined;
	// Up to MOST_STARTS daemons started or replaced, then one more look at what runs.
	for (let attempt = 0; ; attempt += 1) {
		const last = attempt === MOST_STARTS;
		const content = await readLockfile(dataDirectory);
		if (content.kind === 'lock') {
			// The daemon this call started said it was ready: it is used, even should it
			// be slow to answer now.
			if (last && spawned !== undefined && content.lock.pid === spawned) {
				return ok({ connection: connectionOf(content.lock), found, notice });
			}
			const probe = await probeLock(content.lock);
			if (probe.kind === 'answering') {
				if (spawned !== undefined && content.lock.pid === spawned) {
					return ok({ connection: connectionOf(content.lock), found, notice });
				}
				switch (orderOfDaemon(probe.version, version)) {
					case 'same':
						return ok({ connection: connectionOf(content.lock), found, notice });
					case 'running-newer':
						return ok({
							connection: connectionOf(content.lock),
							found: { kind: 'newer', version: probe.version }
						});
					case 'running-older':
					case 'unordered':
						if (databaseNewerThanThisCopy(dataDirectory)) {
							return ok({
								connection: connectionOf(content.lock),
								found: { kind: 'database-newer', version: probe.version }
							});
						}
						break;
				}
				// Another copy started it after this one replaced or started its own, and
				// would again: neither is taken for the other.
				if (last) return err({ kind: 'KeptReplaced', version: probe.version });
				const why: StopRequest = { by: { kind: 'replacement', version } };
				if (!(await stopDaemonOf(dataDirectory, content.lock, content.text, why))) {
					return err({ kind: 'OldDaemonWouldNotStop', lock: content.lock });
				}
				found = { kind: 'replaced', version: probe.version, port: content.lock.port };
				continue;
			}
		}
		if (last) {
			return err({
				kind: 'StartFailed',
				message: reviewerMessage(
					`diff delver started, but then could not be found in its data folder ${dataDirectory}. Try again; if it keeps happening, look in ${join(dataDirectory, LOG_NAME)} for why.`
				)
			});
		}
		// None, stale or unreadable: a new daemon replaces it. If another command
		// started one meanwhile, the new one finds it and stops; it is used instead.
		const started = await spawnDaemon(
			dataDirectory,
			entry,
			options.start ?? (await daemonStartFor(dataDirectory, options.instance))
		);
		if (!started.ok) return started;
		spawned = started.value.pid;
		notice = started.value.notice;
	}
}

/**
 * The version of the command at `entry` as it is on disk now, by asking it
 * (`diff-delver --version`); undefined when it does not say. A long-running
 * MCP shim asks this before it finds its daemon again, since the build may have
 * changed since it started, and a daemon it starts is the one on disk.
 */
export async function versionOnDisk(entry: string): Promise<CodeVersion | undefined> {
	const printed = await new Promise<string | undefined>((resolve) => {
		execFile(
			process.execPath,
			[entry, '--version'],
			{ timeout: START_WITHIN_MS, windowsHide: true },
			(error, stdout) => {
				resolve(error === null ? stdout : undefined);
			}
		);
	});
	return versionOfLine(printed ?? '');
}

/**
 * What `diff-delver stop` did: stopped a daemon; found none; found a stale
 * lockfile, which it removed without signalling anything; or found a daemon
 * that would not stop.
 */
export type StopOutcome =
	| { readonly kind: 'stopped' }
	| { readonly kind: 'not-running' }
	| { readonly kind: 'stale' }
	| { readonly kind: 'would-not-stop'; readonly pid: ProcessId };

export async function stopDaemon(dataDirectory: AbsolutePath): Promise<StopOutcome> {
	const content = await readLockfile(dataDirectory);
	if (content.kind !== 'lock') return { kind: 'not-running' };
	if ((await probeLock(content.lock)).kind === 'gone') {
		await removeLockfileIf(dataDirectory, content.text);
		return { kind: 'stale' };
	}
	return (await stopDaemonOf(dataDirectory, content.lock, content.text, {
		by: { kind: 'command' }
	}))
		? { kind: 'stopped' }
		: { kind: 'would-not-stop', pid: content.lock.pid };
}
