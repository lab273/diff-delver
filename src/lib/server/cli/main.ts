/**
 * The `diff-delver` command (DESIGN 3). What it prints is for a person: one or
 * two plain lines saying what it did and where, and errors that say what
 * happened and what to do next, never a stack trace. It never asks a question.
 *
 * `bin/diff-delver.js` runs this from the build (`vite.cli.config.ts`).
 */
import { realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { ApiClient, describeApiError, type ApiError } from '#lib/api/client.ts';
import type { TailnetChangeView } from '#lib/api/schemas.ts';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import {
	DATA_DIRECTORY_VARIABLE,
	describeCommandLineError,
	HELP_TEXT,
	parseCommandLine,
	type Invocation
} from '#lib/core/cli/command-line.ts';
import { describeNoDataDirectory } from '#lib/core/data-directory.ts';
import { preferredPortFor } from '#lib/core/daemon/stable-port.ts';
import {
	describeNamedInstance,
	describeSelectionError,
	instanceAtFolder,
	instanceDataDirectory,
	nameOf,
	selectInstance,
	type Instance
} from '#lib/core/instance.ts';
import { READY_FILE_VARIABLE, SERVICE_UNIT_VARIABLE } from '#lib/core/daemon/user-service.ts';
import { SYSTEMD } from '../daemon/user-service.ts';
import { realPathSoFar } from '../real-folder.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { loadAppHandler } from '../daemon/app-handler.ts';
import { daemonLog } from '../daemon/daemon-log.ts';
import { describeDaemonStartError, entryAddress, startDaemon } from '../daemon/daemon.ts';
import {
	describeLaunchError,
	ensureDaemon,
	START_WITHIN_MS,
	stopDaemon,
	type ReadySignal
} from '../daemon/launcher.ts';
import { machineDataDirectory } from '../store/index.ts';
import { randomIds, systemClock } from '../system.ts';
import { buildDefaultInstance, buildIdentity, codeVersion } from '../version.ts';
import {
	describeDatabaseNewer,
	describeNewerDaemon,
	describeReplacedDaemon
} from '#lib/core/cli/replaced-daemon.ts';
import { runShim } from './mcp-shim.ts';
import { browserOpenerFor, openBrowser } from './open-browser.ts';
import {
	chooseOutcome,
	describerFor,
	newerReleaseLine,
	openOutcome,
	startOutcome,
	tailnetOnOutcome,
	type CommandOutcome,
	type DescribeApiError
} from './outcome.ts';
import { versionLine } from '#lib/core/cli/version-line.ts';
import { versionWithCommit } from '#lib/core/build-identity.ts';
import { copyOf, namedIn } from '#lib/core/agent-setup/agent-server.ts';
import { anyFailed, describeSetup, describeUndo } from '#lib/core/agent-setup/setup-words.ts';
import { setUpAgents, undoAgents } from './setup.ts';
import { describeTailnetChange, describeTailnetState } from '#lib/core/tailscale/tailnet-state.ts';
import { describeTailscaleProblem, tailscaleOfferedOn } from '#lib/core/tailscale/tailscale.ts';
import type { ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { Lock } from '../daemon/lockfile.ts';
import { clientFor } from '../daemon/probe.ts';
import { daemonToTurnOff, turnOffWithoutDaemon } from '../tailscale/tailnet-off.ts';
import type { InstanceName } from '#lib/core/instance-name.tiny.ts';
import { describeInstances, describeRemoval, removalFailed } from '#lib/core/instance-list.ts';
import { listInstances, removeInstance } from './instances.ts';
import { upgrade } from './upgrade.ts';
import { machineReleaseCheck } from '../releases/release-check.ts';

export interface Terminal {
	readonly print: (line: string) => void;
	readonly printError: (line: string) => void;
}

const terminal: Terminal = {
	print: (line) => {
		process.stdout.write(`${line}\n`);
	},
	printError: (line) => {
		process.stderr.write(`${line}\n`);
	}
};

/** Where a command keeps its data: an instance's data folder, or one given by itself (`instance` undefined). */
interface Where {
	readonly dataDirectory: AbsolutePath;
	readonly instance: Instance | undefined;
}

/**
 * Where a command keeps its data. A data folder given by itself that is an
 * instance's own folder, with links resolved, even of a folder not made yet
 * (`realPathSoFar`), is that instance (DESIGN 3.3),
 * so it has the instance's port, service and, for the default one, the tailnet.
 */
async function whereOf(invocation: Invocation, cwd: string): Promise<Result<Where, string>> {
	const selected = selectInstance({
		option: invocation.instance,
		dataDirectoryOption: invocation.dataDirectory,
		variables: process.env,
		dataDirectoryVariable: DATA_DIRECTORY_VARIABLE,
		buildDefault: buildDefaultInstance()
	});
	if (!selected.ok) return err(describeSelectionError(selected.error, DATA_DIRECTORY_VARIABLE));
	if (selected.value.kind === 'folder') {
		const { given } = selected.value;
		const path = parseAbsolutePath(resolve(cwd, given));
		if (!path.ok) {
			return err(`${given} cannot be used as a data folder. Give the path of a folder instead.`);
		}
		const machine = machineDataDirectory();
		const instance = machine.ok
			? instanceAtFolder(await realPathSoFar(path.value), await realPathSoFar(machine.value))
			: undefined;
		return ok(
			instance === undefined || !machine.ok
				? { dataDirectory: path.value, instance: undefined }
				: { dataDirectory: instanceDataDirectory(instance, machine.value), instance }
		);
	}
	const { instance } = selected.value;
	const machine = machineDataDirectory();
	return machine.ok
		? ok({ dataDirectory: instanceDataDirectory(instance, machine.value), instance })
		: err(describeNoDataDirectory(machine.error));
}

/** The file a daemon started as a service writes how starting went in, if it was started so. */
function readyFile(): string | undefined {
	const path = process.env[READY_FILE_VARIABLE] ?? '';
	return path.startsWith('/') ? path : undefined;
}

/**
 * Tells the command that started this daemon how starting went: over IPC when
 * it was started in the background, or, started as a service, in the file the
 * command named, written whole.
 */
async function signalParent(signal: ReadySignal): Promise<void> {
	const path = readyFile();
	if (path !== undefined) {
		// Said once: nothing this daemon runs is to write it.
		Reflect.deleteProperty(process.env, READY_FILE_VARIABLE);
		const pending = `${path}.pending`;
		try {
			await writeFile(pending, JSON.stringify({ ...signal, pid: process.pid }), { mode: 0o600 });
			await rename(pending, path);
		} catch {
			// The command has gone, and with it the folder's need of the file.
			await rm(pending, { force: true }).catch(() => undefined);
		}
		return;
	}
	if (process.send === undefined) return;
	process.send(signal, undefined, {}, () => {
		if (process.connected) process.disconnect?.();
	});
}

/** A path of the machine's, when it is one a daemon can use. */
function absolute(path: string): AbsolutePath | undefined {
	if (path === '') return undefined;
	const parsed = parseAbsolutePath(resolve(path));
	return parsed.ok ? parsed.value : undefined;
}

function homeFolder(): AbsolutePath | undefined {
	try {
		return absolute(homedir());
	} catch {
		return undefined;
	}
}

/** `diff-delver setup`, or with `undo` its undoing, for this copy on its data folder. */
async function setUp(where: Where, undo: boolean, entry: string): Promise<number> {
	const home = homeFolder();
	if (home === undefined) {
		terminal.printError(
			'diff delver cannot tell which is your home folder, where coding agents keep their settings. Set HOME to it, then try again.'
		);
		return 1;
	}
	const machine = machineDataDirectory();
	const setup = {
		copy: copyOf(codeVersion(), absolute(entry), absolute(process.execPath)),
		...namedIn(where, machine.ok ? machine.value : undefined),
		home
	};
	if (undo) {
		const results = await undoAgents(setup, process.env, home);
		for (const line of describeUndo(results, setup)) terminal.print(line);
		return anyFailed(results) ? 1 : 0;
	}
	const results = await setUpAgents(setup, process.env, home);
	for (const line of describeSetup(results, setup)) terminal.print(line);
	return anyFailed(results) ? 1 : 0;
}

async function serve(where: Where, background: boolean, entry: string): Promise<number> {
	const { dataDirectory, instance } = where;
	const app = await loadAppHandler();
	const machine = machineDataDirectory();
	// The daemon's log: each line with its time, as the daemon writes its own.
	const log = daemonLog(systemClock);
	// Started as a service, it opens the browser in a scope of its own, so stopping
	// the service never ends the browser; nothing it runs is told it is one.
	const service = process.env[SERVICE_UNIT_VARIABLE] ?? '';
	Reflect.deleteProperty(process.env, SERVICE_UNIT_VARIABLE);
	const started = await startDaemon({
		log,
		build: buildIdentity(),
		dataDirectory,
		clock: systemClock,
		ids: randomIds,
		version: codeVersion(),
		app,
		openBrowser: browserOpenerFor(service === '' ? undefined : SYSTEMD.run),
		preferredPort: preferredPortFor(instance),
		instance: instance === undefined ? undefined : nameOf(instance),
		// A release asks GitHub for its newest release, at most once a day, while the person lets it.
		releases: machineReleaseCheck(),
		// `entry` is the file this daemon was run by, so `node <entry> mcp` is this same copy.
		machine: {
			entry: absolute(entry),
			node: absolute(process.execPath),
			defaultDataDirectory: machine.ok ? machine.value : undefined,
			home: homeFolder()
		}
	});
	if (!started.ok) {
		// Started in the background by a command that raced another: the daemon that
		// won serves it, so starting succeeded.
		if (background && started.error.kind === 'AlreadyRunning') {
			await signalParent({ kind: 'ready' });
			return 0;
		}
		const message = describeDaemonStartError(started.error);
		// In the background, standard error is the daemon's log.
		if (background) {
			await signalParent({ kind: 'failed', message });
			log(message);
		} else terminal.printError(message);
		return 1;
	}
	const daemon = started.value;
	for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
		process.once(signal, () => {
			void daemon.stop({ kind: 'signal', signal });
		});
	}
	if (background) {
		log(
			`diff delver ${versionWithCommit(codeVersion(), buildIdentity().commit)}${instance?.kind === 'named' ? `, instance ${instance.name},` : ''} started at ${daemon.origin}, serving ${dataDirectory}.`
		);
		await signalParent(
			daemon.portNotice === undefined
				? { kind: 'ready' }
				: { kind: 'ready', notice: daemon.portNotice }
		);
	} else {
		if (instance?.kind === 'named') terminal.print(describeNamedInstance(instance.name));
		terminal.print(
			`diff delver is running. Open this in your browser: ${entryAddress(daemon.origin, '/', daemon.entryCode())}`
		);
		terminal.print(WORKS_ONCE);
		terminal.print('Press Ctrl+C to stop it.');
	}
	await daemon.stopped;
	if (!background) terminal.print('diff delver has stopped.');
	return 0;
}

/**
 * Why serving on the tailnet is not offered on this system, said before
 * anything is asked of the daemon, or undefined where it is (DESIGN 9.2).
 */
function tailnetNotOffered(): ReviewerMessage | undefined {
	return tailscaleOfferedOn(process.platform)
		? undefined
		: describeTailscaleProblem({ kind: 'not-offered', platform: process.platform });
}

/**
 * `--tailscale`: asks the daemon to serve on the tailnet too, and says what
 * became of it. Whatever it was, the command carries on as it would without
 * the flag.
 */
async function turnOnTailnet(client: ApiClient, describe: DescribeApiError): Promise<void> {
	const said = await tailnetOnOutcome(client, process.platform, describe);
	for (const line of said.lines) terminal.print(line);
	if (said.error !== undefined) terminal.printError(said.error);
}

/** `diff-delver tailscale`, and with `off`, `diff-delver tailscale off`. */
async function tailscaleCommand(where: Where, off: boolean, entry: string): Promise<number> {
	const { dataDirectory } = where;
	const notOffered = tailnetNotOffered();
	if (notOffered !== undefined) {
		terminal.print(notOffered);
		return 0;
	}
	if (off) {
		const found = await daemonToTurnOff(dataDirectory);
		switch (found.kind) {
			case 'none':
				return turnOffAlone(dataDirectory);
			case 'silent':
				terminal.printError(silentDaemon(found.lock));
				return 1;
			case 'answering':
				return turnOffThrough(found.lock, dataDirectory);
		}
	}
	const daemon = await daemonFor(where, entry);
	if (daemon === undefined) return 1;
	const { client, describe } = daemon;
	const state = await client.tailnetState();
	if (!state.ok) {
		terminal.printError(describe(state.error));
		return 1;
	}
	for (const line of describeTailnetState(state.value)) terminal.print(line);
	return 0;
}

/** How long a daemon has to turn serving on the tailnet off, which may wait for its serve to end. */
const TURN_OFF_WITHIN_MS = 60_000;

/** What became of asking a running daemon to turn serving on the tailnet off. */
type OffSent =
	| { readonly kind: 'off'; readonly change: TailnetChangeView }
	/** An older diff delver, from before serving on the tailnet, which has no way to be asked and never serves there. */
	| { readonly kind: 'never-serves' }
	| { readonly kind: 'failed'; readonly error: ApiError };

/** Asks the daemon of `lock` to turn serving on the tailnet off, whatever its version. */
async function sendOff(lock: Lock): Promise<OffSent> {
	const changed = await clientFor(lock, TURN_OFF_WITHIN_MS).changeTailnet(false);
	if (changed.ok) return { kind: 'off', change: changed.value };
	const { error } = changed;
	return (error.kind === 'refused' || error.kind === 'unreadable') && error.status === 404
		? { kind: 'never-serves' }
		: { kind: 'failed', error };
}

/**
 * `diff-delver tailscale off` with a daemon that answers, of any version: it is
 * asked as it is, never replaced, since a daemon started in its place reads
 * that it is on and may serve before it is asked. One from before serving on
 * the tailnet never serves there, so it is turned off as with no daemon.
 */
async function turnOffThrough(lock: Lock, dataDirectory: AbsolutePath): Promise<number> {
	const sent = await sendOff(lock);
	switch (sent.kind) {
		case 'off':
			for (const line of describeTailnetChange(sent.change)) terminal.print(line);
			return 0;
		case 'never-serves':
			return turnOffAlone(dataDirectory);
		case 'failed':
			terminal.printError(describeApiError(sent.error));
			return 1;
	}
}

/** What `tailscale off` says of a daemon whose process runs but that has not answered. */
function silentDaemon(lock: Lock): string {
	return `diff delver is running (process ${String(lock.pid)}) but has not answered for over ${String(START_WITHIN_MS / 1000)} seconds, so it was not turned off for your tailnet. Try again in a moment; if it keeps happening, run diff-delver stop, then diff-delver tailscale off again.`;
}

/**
 * `diff-delver tailscale off` with no daemon running: turned off without
 * starting one, which would serve first (`tailnet-off.ts`). A daemon started
 * meanwhile reads the data folder again before it serves, and one running now
 * is asked to turn it off too, in case it read it before it was written.
 */
async function turnOffAlone(dataDirectory: AbsolutePath): Promise<number> {
	const done = await turnOffWithoutDaemon(dataDirectory);
	for (const line of describeTailnetChange({ kind: 'off', wasOn: done.wasOn })) {
		terminal.print(line);
	}
	let code = 0;
	const late = await daemonToTurnOff(dataDirectory);
	if (late.kind === 'silent') {
		terminal.printError(silentDaemon(late.lock));
		code = 1;
	} else if (late.kind === 'answering') {
		const sent = await sendOff(late.lock);
		if (sent.kind === 'failed') {
			terminal.printError(
				`diff delver started meanwhile, and could not be turned off for your tailnet: ${describeApiError(sent.error)}`
			);
			code = 1;
		}
	}
	if (done.leftBehind === undefined) return code;
	terminal.printError(
		`diff delver could not yet stop the tailscale serve an earlier diff delver left behind: ${describeTailscaleProblem(done.leftBehind)}`
	);
	return 1;
}

/**
 * The daemon of `dataDirectory`, started or replaced as needed, after saying
 * which it found; undefined, having said why, when there is none to be had.
 */
async function daemonFor(
	where: Where,
	entry: string
): Promise<
	| {
			readonly client: ApiClient;
			readonly origin: string;
			readonly describe: DescribeApiError;
	  }
	| undefined
> {
	const launched = await ensureDaemon(where.dataDirectory, codeVersion(), entry, {
		instance: where.instance
	});
	if (!launched.ok) {
		terminal.printError(describeLaunchError(launched.error));
		return undefined;
	}
	const { connection, found, notice } = launched.value;
	switch (found.kind) {
		case 'own':
			break;
		case 'replaced':
			terminal.print(
				describeReplacedDaemon(found.version, codeVersion(), found.port === connection.port)
			);
			break;
		case 'newer':
			terminal.print(describeNewerDaemon(found.version, codeVersion(), entry));
			break;
		case 'database-newer':
			terminal.print(describeDatabaseNewer(found.version, codeVersion(), entry));
			break;
	}
	if (notice !== undefined) terminal.print(notice);
	return {
		client: new ApiClient({ fetch, base: connection.origin, token: connection.token }),
		origin: connection.origin,
		describe: describerFor(found, codeVersion(), entry)
	};
}

/**
 * `diff-delver instances`, or with names, `diff-delver instances remove`:
 * about every instance of the machine's default data folder, whatever
 * instance the build defaults to, so it names none first.
 */
async function instancesCommand(remove: readonly InstanceName[] | undefined): Promise<number> {
	const machine = machineDataDirectory();
	if (!machine.ok) {
		terminal.printError(describeNoDataDirectory(machine.error));
		return 1;
	}
	if (remove === undefined) {
		for (const line of describeInstances(await listInstances(machine.value), homeFolder())) {
			terminal.print(line);
		}
		return 0;
	}
	let code = 0;
	for (const name of remove) {
		const removal = await removeInstance(machine.value, name);
		if (removalFailed(removal)) {
			terminal.printError(describeRemoval(removal));
			code = 1;
		} else terminal.print(describeRemoval(removal));
	}
	return code;
}

/** What to do when the browser was asked to open the page and none appeared. */
const NO_BROWSER =
	'If no browser window appeared, run diff-delver again with --no-open, and open the address it prints yourself.';

/** What an address with an entry code is good for, said after it. */
const WORKS_ONCE = 'The address works once; run diff-delver again for a new one.';

async function show(
	client: ApiClient,
	origin: string,
	outcome: CommandOutcome,
	noOpen: boolean,
	describe: DescribeApiError
): Promise<number> {
	for (const line of outcome.lines)
		(outcome.exitCode === 0 ? terminal.print : terminal.printError)(line);
	if (outcome.page === undefined) return outcome.exitCode;
	const code = await client.entryCode();
	if (!code.ok) {
		terminal.printError(describe(code.error));
		return 1;
	}
	const address = entryAddress(origin, outcome.page, code.value.code);
	if (!noOpen && (await openBrowser(address))) {
		terminal.print(`Opened in your browser: ${origin}${outcome.page}`);
		terminal.print(NO_BROWSER);
	} else {
		terminal.print(`Open this in your browser: ${address}`);
		terminal.print(WORKS_ONCE);
	}
	return outcome.exitCode;
}

export async function main(args: readonly string[], cwd: string, entry: string): Promise<number> {
	const parsed = parseCommandLine(args);
	if (!parsed.ok) {
		terminal.printError(describeCommandLineError(parsed.error));
		return 2;
	}
	const invocation = parsed.value;
	const { command } = invocation;
	switch (command.kind) {
		case 'help':
			terminal.print(HELP_TEXT);
			return 0;
		case 'version':
			terminal.print(versionLine(codeVersion(), buildIdentity().commit));
			return 0;
		case 'upgrade': {
			const found = await whereOf(invocation, cwd);
			if (!found.ok) {
				terminal.printError(found.error);
				return 1;
			}
			return upgrade(entry, codeVersion(), found.value.dataDirectory, terminal);
		}
		case 'instances':
		case 'remove-instances':
			return instancesCommand(command.kind === 'remove-instances' ? command.names : undefined);
		case 'serve':
		case 'stop':
		case 'mcp':
		case 'setup':
		case 'tailscale':
		case 'start':
		case 'open':
		case 'choose':
			break;
	}
	const found = await whereOf(invocation, cwd);
	if (!found.ok) {
		terminal.printError(found.error);
		return 1;
	}
	const where = found.value;
	const dataDirectory = { value: where.dataDirectory };
	// Said first, so the person knows which diff delver answered; never on mcp's standard output, the protocol's.
	if (
		where.instance?.kind === 'named' &&
		command.kind !== 'mcp' &&
		command.kind !== 'serve' &&
		command.kind !== 'setup'
	) {
		terminal.print(describeNamedInstance(where.instance.name));
	}
	switch (command.kind) {
		case 'setup':
			return setUp(where, command.undo, entry);
		case 'tailscale':
			return tailscaleCommand(where, command.off, entry);
		case 'serve':
			return serve(where, process.send !== undefined || readyFile() !== undefined, entry);
		case 'mcp': {
			const directory = parseAbsolutePath(resolve(cwd));
			if (!directory.ok) {
				terminal.printError(
					'diff delver cannot tell which folder it was started in. Start it from inside your repository.'
				);
				return 1;
			}
			return runShim({
				dataDirectory: dataDirectory.value,
				instance: where.instance,
				directory: directory.value,
				noOpen: invocation.noOpen,
				version: codeVersion(),
				entry,
				printError: terminal.printError
			});
		}
		case 'stop': {
			const stopped = await stopDaemon(dataDirectory.value);
			switch (stopped.kind) {
				case 'stopped':
					terminal.print('diff delver has stopped.');
					return 0;
				case 'not-running':
					terminal.print('diff delver is not running.');
					return 0;
				case 'stale':
					terminal.print(
						'diff delver was not running. It had left behind a note saying it was, from a run that ended without tidying up; the note is removed and nothing else was touched.'
					);
					return 0;
				case 'would-not-stop':
					terminal.printError(
						`diff delver did not stop when asked. End its process, number ${String(stopped.pid)}, then try again.`
					);
					return 1;
			}
			break;
		}
		case 'start':
		case 'open':
		case 'choose': {
			const directory = parseAbsolutePath(resolve(cwd));
			if (!directory.ok) {
				terminal.printError(
					'diff delver cannot tell which folder it was run in. Run it again from inside your repository.'
				);
				return 1;
			}
			const daemon = await daemonFor(where, entry);
			if (daemon === undefined) return 1;
			const { client, origin, describe } = daemon;
			if (invocation.tailscale) await turnOnTailnet(client, describe);
			const outcome =
				command.kind === 'start'
					? await startOutcome(client, directory.value, describe)
					: command.kind === 'choose'
						? await chooseOutcome(client, directory.value, describe)
						: await openOutcome(client, directory.value, command.source, describe);
			const code = await show(client, origin, outcome, invocation.noOpen, describe);
			const newer = await newerReleaseLine(
				client,
				codeVersion(),
				await realpath(entry).catch(() => entry)
			);
			if (newer !== undefined) terminal.print(newer);
			return code;
		}
	}
}
