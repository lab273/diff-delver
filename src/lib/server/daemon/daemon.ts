/**
 * The daemon (DESIGN 3, 9): one per data folder, serving the app and its API on
 * 127.0.0.1, behind the request gate. Starting it:
 *
 * 1. opens the report service for the data folder;
 * 2. listens on 127.0.0.1, at the port it is given when it can have it (the
 *    command gives `STABLE_PORT` for the machine's default data folder,
 *    `#lib/core/daemon/stable-port.ts`), else at a free port, saying why once
 *    it holds the lock;
 * 3. takes the lock (`lockfile.ts`), replacing a stale one: a lockfile whose
 *    daemon is gone or does not answer with its token. If another daemon holds
 *    it and answers, this one closes again and says so;
 * 4. registers itself for the app's routes (`context.ts`), and starts removing
 *    snapshots a crash left behind, and ready files commands left behind
 *    (`ready-files.ts`), and counting the binary files of versions an
 *    earlier diff delver saved without them (`ReportService.countBinaryFiles`),
 *    without waiting for either;
 * 5. serves on the person's tailnet too when its data folder remembers that
 *    is on (`#lib/server/tailscale/tailnet-control.ts`), without waiting.
 *
 * Time and ids come from the `clock` and `ids` it is given. The command always
 * gives the real ones (`#lib/server/system.ts`); only tests and journeys, which
 * start a daemon in their own process with this function, give fixed ones.
 * There is no switch, flag or variable that does it, so it cannot be turned on
 * by accident.
 *
 * It does not stop by itself when idle: it holds nothing that is not on disk,
 * but a page left open would stop working with the browser's own error. It
 * stops on `diff-delver stop`, on a signal, or when a command of another
 * version replaces it. It also stops when its lockfile is gone or holds another
 * daemon's entry, as when its data folder was deleted, since then no command
 * could find it or stop it: it checks every few seconds (`LOCK_CHECK_EVERY_MS`).
 * With the same check, once at least `TIDY_STORES_EVERY_MS` has passed by its
 * clock since it last did, it tidies the stores (`ReportService.tidyStores`),
 * so the objects of snapshots it took and did not keep do not pile up until it
 * next starts; and, once the catch-ups at its start are done, it measures
 * what each Delve takes on disk in the stores that changed since it last did
 * (`ReportService.measureDiskUsage`), so the list of Delves says it a few
 * seconds after a snapshot is added or removed.
 *
 * A named instance's daemon is given a port of its own from its name
 * (`namedInstancePort`); tests give one they found free, never 12321. Its log
 * (`daemon-log.ts`) says when it starts, with its version, and why it stops
 * (`core/daemon/stop-reason.ts`). Its starter tells it what it knows of the
 * machine (`MachineFacts`), from which it works out the command that gives an
 * agent this very daemon (`agentSetupOf`). It remembers, in memory only, the
 * agents heard from on `/mcp` (`core/daemon/agent-activity.ts`).
 */
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import type { GitHubAccess } from '../sources/github/index.ts';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { InstanceName } from '#lib/core/instance-name.tiny.ts';
import { copyFolderOf } from '#lib/core/instance-list.ts';
import { writeCopyRecord } from './copy-record.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import {
	copyOf,
	dataDirectoryToName,
	type AgentServerSetup
} from '#lib/core/agent-setup/agent-server.ts';
import type { Clock } from '#lib/core/clock.ts';
import type { CodeVersion } from '#lib/core/code-version.tiny.ts';
import { isToken, parseDaemonToken, type DaemonToken } from '#lib/core/daemon-token.tiny.ts';
import { agentActivity } from '#lib/core/daemon/agent-activity.ts';
import { entryCodes, type BrowserGrant } from '#lib/core/daemon/entry-codes.ts';
import { reviewWindows, type ReviewWindowOutcome } from '#lib/core/daemon/review-windows.ts';
import {
	cookieValue,
	ENTRY_PARAMETER,
	reviewCookieName,
	type GateSettings
} from '#lib/core/daemon/request-gate.ts';
import { describeStablePortTaken, type PortNotHad } from '#lib/core/daemon/stable-port.ts';
import type { EntryCode } from '#lib/core/entry-code.tiny.ts';
import type { IdSource } from '#lib/core/ids.ts';
import { parsePortNumber, type PortNumber } from '#lib/core/port-number.tiny.ts';
import { parseProcessId } from '#lib/core/process-id.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import { timeBetween } from '#lib/core/timestamp.tiny.ts';
import { GRACE_PERIOD } from '../store/index.ts';
import type { DatabaseError } from '../db/index.ts';
import { describeDatabaseError } from '../db/index.ts';
import { ReportService, describeReportError } from '../reports/index.ts';
import type { RepositoryOptions } from '../sources/git/index.ts';
import { randomEntryCode } from '../system.ts';
import type { AppHandler } from './app-handler.ts';
import { appWithContext, type DaemonContext } from './context.ts';
import { browserAccess } from './browser-access.ts';
import { daemonLog, type DaemonLog } from './daemon-log.ts';
import { describeStop, type StopReason } from '#lib/core/daemon/stop-reason.ts';
import type { BuildIdentity } from '#lib/core/build-identity.ts';
import { releaseOfCodeVersion } from '#lib/core/release-version.tiny.ts';
import { daemonServer } from './http-server.ts';
import {
	describeTailnetListenerUnavailable,
	ACCOUNT_CHECK_BLIND,
	daemonAccount,
	tailnetContextOf,
	tailnetServer,
	type TailnetListenerUnavailable,
	type TailnetOptions
} from './tailnet-listener.ts';
import { tailnetOrigin } from '#lib/core/daemon/tailnet-gate.ts';
import { mcpHandler } from '../mcp/mcp-server.ts';
import {
	tailnetControl,
	type TailnetControl,
	type TailscaleOptions
} from '../tailscale/tailnet-control.ts';
import { probeLock } from './probe.ts';
import {
	lockText,
	readLockfile,
	removeLockfileIf,
	takeLock,
	type DataDirectoryNotWritable,
	type Lock
} from './lockfile.ts';
import { removeStaleReadyFiles } from './ready-files.ts';
import {
	releaseCheck,
	type ReleaseCheck,
	type ReleaseCheckOptions
} from '../releases/release-check.ts';

export interface DaemonOptions {
	readonly dataDirectory: AbsolutePath;
	readonly clock: Clock;
	readonly ids: IdSource;
	readonly version: CodeVersion;
	/** The app, from the production build (`loadAppHandler`). */
	readonly app: AppHandler;
	/** How git runs in reviewed repositories; tests give their own reviewer config. */
	readonly repository?: RepositoryOptions;
	/** How GitHub is reached, for pull requests; tests and journeys give a stand-in's. */
	readonly github?: GitHubAccess;
	/** The most bytes of git's diff output read for one diff (`MOST_DIFF_BYTES` by default); tests give a small one. */
	readonly mostDiffBytes?: ByteSize;
	/**
	 * Opens an address in the person's browser, for an agent's `create_report`
	 * through a shim that asks for it; whether it could. The address lets that
	 * browser write the person's drafts, so it goes nowhere else. The command
	 * gives the system's opener; tests give none, so no browser ever opens.
	 */
	readonly openBrowser?: (address: string) => Promise<boolean>;
	/**
	 * What the starter knows of the machine and of how this copy was run, for the
	 * command a page gives a person to connect their agent (`agent-server.ts`).
	 * The command gives them all. Left out, the daemon takes its data folder for
	 * one that must be named and itself for a copy the release's command runs.
	 */
	readonly machine?: MachineFacts;
	/**
	 * The port to listen on when it can be had (`preferredPortFor`): the command
	 * gives `STABLE_PORT` for the machine's default data folder. Left out, or
	 * when it is in use, the daemon takes a free port.
	 */
	readonly preferredPort?: PortNumber | undefined;
	/**
	 * Where the daemon writes what it has to say, each line with its time by the
	 * daemon's clock: its standard error by default, which is `daemon.log` when
	 * the command started it in the background.
	 */
	readonly log?: DaemonLog;
	/**
	 * Which build this is, for the header of every page: the command gives what
	 * its build recorded (`buildIdentity`), journeys a fixed one. Left out, the
	 * release its version names, if any, and no commit.
	 */
	readonly build?: BuildIdentity;
	/**
	 * Whether it measures what each Delve takes on disk in the background
	 * (`ReportService.measureDiskUsage`), so the list of Delves can say it: yes
	 * by default. Journeys say no, since how long it takes and what git's
	 * compression makes of a file are not the same on every machine.
	 */
	readonly measureDiskUsage?: boolean;
	/** Called once the daemon has stopped, however it was asked to. */
	readonly onStopped?: () => void;
	/**
	 * Runs `check` from time to time until the function it returns is called: by
	 * default every `LOCK_CHECK_EVERY_MS`. A test gives its own, to run the check
	 * when it chooses instead of waiting.
	 */
	readonly repeat?: (check: () => Promise<void>) => () => void;
	/**
	 * Serve on the person's tailnet too, from the start (DESIGN 9.2): a second
	 * listener on 127.0.0.1, at a free port, for `tailscale serve` to pass the
	 * tailnet's requests to (`tailnet-listener.ts`). Left out, it serves only on
	 * the machine until `serveOnTailnet` is called. A daemon that cannot listen
	 * for it says why in its log and serves on the machine as usual.
	 */
	readonly tailnet?: TailnetOptions;
	/**
	 * How the daemon reaches Tailscale, to serve on the tailnet while the data
	 * folder remembers it is on (`tailnet-control.ts`): the `tailscale` command
	 * on `PATH`, and the account `tailscaled` runs as, found from the machine's
	 * processes, unless given. Only the daemon of the machine's default data
	 * folder (`machine.defaultDataDirectory`) serves there. Tests give a
	 * stand-in's command and their own account.
	 */
	readonly tailscale?: TailscaleOptions;
	/**
	 * The named instance this daemon serves (DESIGN 3.3), which its pages, its
	 * log and how an agent is given it name; undefined for the default instance
	 * and for a data folder given by itself.
	 */
	readonly instance?: InstanceName | undefined;
	/**
	 * Where a release asks for the newest release, at most once a day, while the
	 * person's setting allows it (`releases/release-check.ts`): the command gives
	 * GitHub's, tests and journeys a stand-in's. Left out, it never asks, so no
	 * test reaches GitHub; a build that is no release never asks either.
	 */
	readonly releases?: ReleaseCheckOptions;
}

export interface MachineFacts {
	/** The file the command was run by (`node <entry> serve`), which runs this same copy again. */
	readonly entry?: AbsolutePath | undefined;
	/** The Node program the daemon runs on, which runs `entry` again whatever `node` an agent finds. */
	readonly node?: AbsolutePath | undefined;
	/** This machine's default data folder: a daemon on it needs no `--data-directory`. */
	readonly defaultDataDirectory?: AbsolutePath | undefined;
	/** The person's home folder. */
	readonly home?: AbsolutePath | undefined;
}

/** How an agent is given the daemon that `options` describe. */
export function agentSetupOf(
	options: Pick<DaemonOptions, 'dataDirectory' | 'version' | 'machine' | 'instance'>
): AgentServerSetup {
	return {
		copy: copyOf(options.version, options.machine?.entry, options.machine?.node),
		...(options.instance === undefined
			? {
					instance: undefined,
					dataDirectory: dataDirectoryToName(
						options.dataDirectory,
						options.machine?.defaultDataDirectory
					)
				}
			: { instance: options.instance, dataDirectory: undefined }),
		home: options.machine?.home
	};
}

/** How often a daemon checks that its lockfile is still there and still its own. */
export const LOCK_CHECK_EVERY_MS = 5000;

/**
 * How long, by the daemon's clock, between tidying its stores: the grace period
 * the store keeps unreferenced objects for, since nothing younger is collected.
 */
export const TIDY_STORES_EVERY_MS = GRACE_PERIOD;

function everyFewSeconds(check: () => Promise<void>): () => void {
	const timer = setInterval(() => {
		void check();
	}, LOCK_CHECK_EVERY_MS);
	timer.unref();
	return () => {
		clearInterval(timer);
	};
}

/** Where a running daemon is, and how to reach it. */
export interface DaemonConnection {
	readonly port: PortNumber;
	readonly token: DaemonToken;
	readonly mcpToken?: DaemonToken | undefined;
	/** `http://127.0.0.1:<port>`. */
	readonly origin: string;
}

export interface RunningDaemon extends DaemonConnection {
	readonly mcpToken: DaemonToken;
	readonly lock: Lock;
	/** The name of the cookie a browser that may write drafts holds. */
	readonly reviewCookie: string;
	/**
	 * What the daemon said, once, when it could not listen on its preferred port
	 * and took another: for the command to say too.
	 */
	readonly portNotice: ReviewerMessage | undefined;
	/** A new single-use code that lets a browser in, for an address to open (`entryAddress`). */
	entryCode(): EntryCode;
	/** The removal of snapshots a crash left behind, which starting begins. */
	readonly cleaned: Promise<void>;
	/**
	 * The counting of binary files an earlier diff delver did not count, which
	 * starting begins once the daemon is serving, with the versions it counted,
	 * and then the following of every Delve's threads of earlier reviews to its
	 * version (`followAllThreads`).
	 */
	readonly binaryCounted: Promise<readonly RevisionId[]>;
	/**
	 * Stops serving, closes the database and removes the lockfile. Stopping twice
	 * is stopping once. With a reason, the log says it first.
	 */
	stop(reason?: StopReason): Promise<void>;
	/** Settles once the daemon has stopped. */
	readonly stopped: Promise<void>;
	/**
	 * Starts serving on the tailnet, or serves it again with `options` in place
	 * of those it had, at a new port; the port of the listener `tailscale serve`
	 * is to pass requests to.
	 */
	serveOnTailnet(options: TailnetOptions): Promise<Result<PortNumber, TailnetListenerUnavailable>>;
	/** Stops serving on the tailnet at once, if it does; stopping the daemon does too. */
	stopServingOnTailnet(): Promise<void>;
	/** The tailnet listener's port while the daemon serves on the tailnet. */
	tailnetPort(): PortNumber | undefined;
	/** Serving on the tailnet through Tailscale, as the command turns it on and off. */
	readonly tailnet: Pick<TailnetControl, 'state' | 'turnOn' | 'turnOff' | 'settled'>;
	/** Asking for the newest release: what it knows, and asking now when it is due. */
	readonly releases: Pick<ReleaseCheck, 'newer' | 'checkIfDue'>;
}

export type DaemonStartError =
	| DataDirectoryNotWritable
	| DatabaseError
	/** Another daemon serves this data folder and answers. */
	| { readonly kind: 'AlreadyRunning'; readonly lock: Lock }
	/** No port of 127.0.0.1 could be listened on. */
	| { readonly kind: 'PortUnavailable'; readonly reason: string };

export function describeDaemonStartError(error: DaemonStartError): ReviewerMessage {
	switch (error.kind) {
		case 'DataDirectoryNotWritable':
			return reviewerMessage(
				`diff delver could not write to its data folder ${error.directory} (${error.reason}). Check that you can write there, or choose another folder with --data-directory, then try again.`
			);
		case 'AlreadyRunning':
			return reviewerMessage(
				`diff delver is already running for this data folder, at ${connectionOf(error.lock).origin}. Run diff-delver to open it, or diff-delver stop to stop it.`
			);
		case 'PortUnavailable':
			return reviewerMessage(
				`diff delver could not listen on this computer’s own address, 127.0.0.1 (${error.reason}). Check that nothing such as a firewall rule blocks programs from listening there, then try again.`
			);
		case 'DatabaseUnusable':
		case 'NotADatabase':
		case 'DatabaseCorrupt':
		case 'DatabaseTooNew':
		case 'MigrationFailed':
		case 'DatabaseBusy':
		case 'StoredRowInvalid':
		case 'DatabaseFailed':
			return describeDatabaseError(error);
	}
}

export function connectionOf(lock: Pick<Lock, 'port' | 'token' | 'mcpToken'>): DaemonConnection {
	return {
		port: lock.port,
		token: lock.token,
		...(lock.mcpToken === undefined ? {} : { mcpToken: lock.mcpToken }),
		origin: `http://127.0.0.1:${String(lock.port)}`
	};
}

/**
 * The address of a page of the daemon that lets the browser in once, with an
 * entry code: what the command opens. It never holds the token.
 */
export function entryAddress(origin: string, path: string, code: EntryCode): string {
	const separator = path.includes('?') ? '&' : '?';
	return `${origin}${path}${separator}${ENTRY_PARAMETER}=${code}`;
}

function newToken(): DaemonToken {
	const token = parseDaemonToken(randomBytes(32).toString('hex'));
	if (!token.ok) throw new Error('A random token did not parse.');
	return token.value;
}

function listenOn(
	server: Server,
	port: number
): Promise<Result<PortNumber, NodeJS.ErrnoException>> {
	return new Promise((resolve) => {
		// Both let go whichever happens, since a port in use is tried again on the same server.
		const failed = (error: NodeJS.ErrnoException): void => {
			server.off('listening', listening);
			resolve(err(error));
		};
		const listening = (): void => {
			server.off('error', failed);
			const address = server.address();
			const given = parsePortNumber(
				typeof address === 'object' && address !== null ? address.port : 0
			);
			resolve(given.ok ? ok(given.value) : err(new Error('no port given')));
		};
		server.once('error', failed);
		server.once('listening', listening);
		server.listen({ host: '127.0.0.1', port });
	});
}

/** How long a daemon keeps trying its preferred port while it is in use, before it takes another. */
export const PREFERRED_PORT_TRIES_FOR_MS = 500;

/** Where the daemon listens, and, when it could not listen on its preferred port, why. */
interface Listening {
	readonly port: PortNumber;
	readonly notPreferred: PortNotHad | undefined;
}

/**
 * Listens on `preferred`, or a free port when there is none or it cannot be
 * had. A daemon that replaces another of its data folder starts once the old
 * one has let its port go (it closes its server before it removes its
 * lockfile), so a port in use is tried again only briefly, in case.
 */
async function listen(
	server: Server,
	preferred: PortNumber | undefined
): Promise<Result<Listening, DaemonStartError>> {
	let notPreferred: PortNotHad | undefined;
	if (preferred !== undefined) {
		const until = Date.now() + PREFERRED_PORT_TRIES_FOR_MS;
		for (;;) {
			const listened = await listenOn(server, preferred);
			if (listened.ok) return ok({ port: listened.value, notPreferred: undefined });
			const inUse = listened.error.code === 'EADDRINUSE';
			if (inUse && Date.now() < until) {
				await new Promise((resolve) => setTimeout(resolve, 50));
				continue;
			}
			notPreferred = inUse
				? { kind: 'in-use' }
				: { kind: 'refused', detail: reviewerMessage(listened.error.message) };
			break;
		}
	}
	const listened = await listenOn(server, 0);
	return listened.ok
		? ok({ port: listened.value, notPreferred })
		: err({ kind: 'PortUnavailable', reason: listened.error.message });
}

function close(server: Server): Promise<void> {
	return new Promise((resolve) => {
		server.close(() => {
			resolve();
		});
		server.closeIdleConnections();
		// A page's open connection is let finish what it is sending, then closed.
		setTimeout(() => {
			server.closeAllConnections();
		}, 1000).unref();
	});
}

/** How many times a stale lockfile is replaced before starting gives up. */
const LOCK_ATTEMPTS = 3;

/** Takes the lock, replacing stale ones; says so when a daemon that answers holds it. */
async function lockFor(
	dataDirectory: AbsolutePath,
	lock: Lock
): Promise<Result<void, DaemonStartError>> {
	for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
		const taken = await takeLock(dataDirectory, lock);
		if (!taken.ok) return taken;
		if (taken.value === 'taken') return ok(undefined);
		const held = await readLockfile(dataDirectory);
		if (held.kind === 'lock' && (await probeLock(held.lock)).kind === 'answering') {
			return err({ kind: 'AlreadyRunning', lock: held.lock });
		}
		if (held.kind !== 'none') await removeLockfileIf(dataDirectory, held.text);
	}
	return err({
		kind: 'DataDirectoryNotWritable',
		directory: dataDirectory,
		reason: 'another diff delver kept taking its lock'
	});
}

export async function startDaemon(
	options: DaemonOptions
): Promise<Result<RunningDaemon, DaemonStartError>> {
	const log = options.log ?? daemonLog(options.clock);
	const opened = await ReportService.open({
		dataDirectory: options.dataDirectory,
		clock: options.clock,
		ids: options.ids,
		log,
		...(options.repository === undefined ? {} : { repository: options.repository }),
		...(options.github === undefined ? {} : { github: options.github }),
		...(options.mostDiffBytes === undefined ? {} : { mostDiffBytes: options.mostDiffBytes })
	});
	if (!opened.ok) return opened;
	const service = opened.value;

	// Nothing is served until the lock is taken and the daemon registered.
	const gate: { settings: GateSettings | undefined } = { settings: undefined };
	const codes = entryCodes();
	const issue = (grant: BrowserGrant): EntryCode => {
		const code = randomEntryCode();
		codes.issue(code, grant);
		return code;
	};
	// Set once the port is known, before anything is served.
	const origin = { value: '' };
	const openBrowser = options.openBrowser ?? (() => Promise.resolve(false));
	/**
	 * Opens a page in the person's own browser with review access: the one way a
	 * browser gets it without the command (DESIGN 9). The rule it keeps is that
	 * the person's drafts have no path an agent can write, so what matters is who
	 * receives the grant, not who asked. Whoever asks (an agent's `create_report`
	 * through MCP, or a page that has only a view grant) gives a page and is told
	 * only whether a window was asked for. The code is made here, goes to the
	 * system's opener and so to the browser of the person at this machine, works
	 * once, and is never in an answer, a header or the log. A caller can at most
	 * make a window appear in front of the person, and at most one every few
	 * seconds (`review-windows.ts`), since each starts a program.
	 */
	const windows = reviewWindows(options.clock);
	// The agents heard from on /mcp: in memory only, and gone with the daemon.
	const agents = agentActivity(options.clock);
	const openForReview = async (page: string): Promise<ReviewWindowOutcome> => {
		if (!windows.mayAsk()) return 'too-soon';
		const opened = await openBrowser(entryAddress(origin.value, page, issue('review')));
		return opened ? 'opened' : 'no-browser';
	};
	// The context the machine's listener hands the app each request with, once it is made.
	const machine: { context: DaemonContext | undefined } = { context: undefined };
	const server = daemonServer(
		appWithContext(options.app, () => machine.context),
		() => gate.settings,
		log,
		mcpHandler({
			service,
			version: options.version,
			agents,
			entryAddress: (page) => entryAddress(origin.value, page, issue('view')),
			open: async (page) => (await openForReview(page)) === 'opened'
		})
	);
	const listening = await listen(server, options.preferredPort);
	if (!listening.ok) {
		service.close();
		return listening;
	}
	const port = listening.value.port;
	origin.value = `http://127.0.0.1:${String(port)}`;
	const pid = parseProcessId(process.pid);
	if (!pid.ok) throw new Error('This process has no id.');
	const mcpToken = newToken();
	const lock: Lock = {
		port,
		pid: pid.value,
		token: newToken(),
		mcpToken,
		version: options.version,
		startedAt: options.clock.now()
	};
	const locked = await lockFor(options.dataDirectory, lock);
	if (!locked.ok) {
		await close(server);
		service.close();
		return locked;
	}
	// A named instance records which copy ran it, for `diff-delver instances` (DESIGN 3.3):
	// only a build that is no release, since a release's folder is npx's cache, which
	// comes and goes, and says nothing of whether the instance is still wanted.
	const copy =
		options.machine?.entry === undefined || releaseOfCodeVersion(options.version) !== undefined
			? undefined
			: copyFolderOf(options.machine.entry);
	if (options.instance !== undefined && copy !== undefined) {
		await writeCopyRecord(options.dataDirectory, copy).catch((error: unknown) => {
			log(
				`diff delver could not record which copy of it runs this instance: ${error instanceof Error ? error.message : String(error)}`
			);
		});
	}

	let stopping: Promise<void> | undefined;
	let markStopped = (): void => undefined;
	const stopped = new Promise<void>((resolve) => {
		markStopped = resolve;
	});
	const cleaned = Promise.all([
		service.removeUnusedSnapshots().then((removed) => {
			if (!removed.ok) {
				log(
					`diff delver could not remove snapshots left behind: ${describeReportError(removed.error)}`
				);
			}
		}),
		// What commands killed while they waited for a daemon left behind.
		removeStaleReadyFiles(options.dataDirectory).catch(() => undefined)
	]).then(() => undefined);
	const stopCounting = new AbortController();
	let measuring: Promise<unknown> | undefined;
	const measureDiskUsage = (): void => {
		if (options.measureDiskUsage === false || measuring !== undefined) return;
		measuring = service.measureDiskUsage(stopCounting.signal).finally(() => {
			measuring = undefined;
		});
	};
	// Measuring starts after the catch-ups, and goes on from the repeating check.
	let caughtUp = false;
	const binaryCounted = service.countBinaryFiles(stopCounting.signal).then(async (counted) => {
		// Then the threads of earlier reviews not yet followed to their Delve's version.
		await service.followAllThreads(stopCounting.signal);
		// A Delve deleted just before the last stop is still freed within about an hour.
		await service.queueRecentlyPackedStores();
		caughtUp = true;
		measureDiskUsage();
		return counted;
	});
	let stopChecking = (): void => undefined;
	let lastTidy = options.clock.now();
	let tidying: Promise<void> | undefined;
	const tidyIfDue = async (): Promise<void> => {
		const now = options.clock.now();
		if (tidying !== undefined || timeBetween(lastTidy, now) < TIDY_STORES_EVERY_MS) return;
		lastTidy = now;
		tidying = service.tidyStores().then((tidied) => {
			tidying = undefined;
			if (!tidied.ok) {
				log(`diff delver could not tidy its saved changes: ${describeReportError(tidied.error)}`);
			}
		});
		await tidying;
	};
	// The stores Delves were deleted from, once what they kept is old enough to free.
	let collecting: Promise<void> | undefined;
	const collectFreed = async (): Promise<void> => {
		if (collecting !== undefined) return;
		collecting = service.collectFreedStores().then((collected) => {
			collecting = undefined;
			if (!collected.ok) {
				log(
					`diff delver could not free the space of a deleted Delve yet: ${describeReportError(collected.error)}`
				);
			}
		});
		await collecting;
	};
	// The tailnet listener while there is one; changes to it are made one at a time.
	let tailnet:
		| {
				readonly server: Server;
				readonly port: PortNumber;
				readonly serving: { context: DaemonContext | undefined };
		  }
		| undefined;
	let tailnetChange: Promise<unknown> = Promise.resolve();
	// Whether the log has said the account check tells nothing apart; it says so once.
	let saidBlind = false;
	const changeTailnet = <T>(change: () => Promise<T>): Promise<T> => {
		const next = tailnetChange.then(change);
		tailnetChange = next.catch(() => undefined);
		return next;
	};
	const closeTailnet = async (): Promise<void> => {
		if (tailnet === undefined) return;
		const { server: listener, serving } = tailnet;
		tailnet = undefined;
		serving.context = undefined;
		await close(listener);
		log('diff delver stopped serving on the tailnet.');
	};
	const stopServingOnTailnet = (): Promise<void> => changeTailnet(closeTailnet);
	const serveOnTailnet = (
		tailnetOptions: TailnetOptions
	): Promise<Result<PortNumber, TailnetListenerUnavailable>> =>
		changeTailnet(async () => {
			await closeTailnet();
			if (stopping !== undefined) {
				return err({ kind: 'TailnetListenerUnavailable', reason: 'diff delver is stopping' });
			}
			if (!saidBlind && tailnetOptions.account === daemonAccount()) {
				saidBlind = true;
				log(ACCOUNT_CHECK_BLIND);
			}
			const serving: { context: DaemonContext | undefined } = {
				context: tailnetContextOf(context)
			};
			const listener = tailnetServer(options.app, () => serving.context, tailnetOptions, {
				clock: options.clock,
				log
			});
			const listened = await listenOn(listener, 0);
			if (!listened.ok) {
				return err({ kind: 'TailnetListenerUnavailable', reason: listened.error.message });
			}
			tailnet = { server: listener, port: listened.value, serving };
			log(
				`diff delver is serving on the tailnet at ${tailnetOrigin(tailnetOptions.name)}, through 127.0.0.1:${String(listened.value)}.`
			);
			return ok(listened.value);
		});
	// Serving on the tailnet through Tailscale, while the data folder remembers it is on.
	const tailscale = await tailnetControl({
		dataDirectory: options.dataDirectory,
		// Only the default instance: never a named one, nor another folder.
		defaultFolder:
			options.instance === undefined &&
			options.machine?.defaultDataDirectory === options.dataDirectory,
		tailscale: options.tailscale ?? {},
		clock: options.clock,
		log,
		listen: serveOnTailnet,
		stopListening: stopServingOnTailnet
	});
	// Asking for the newest release, from the repeating check, while it is due and allowed.
	const releases = await releaseCheck({
		dataDirectory: options.dataDirectory,
		version: options.version,
		clock: options.clock,
		log,
		options: options.releases,
		allowed: () => service.settings().checkReleases
	});
	const stop = (reason?: StopReason): Promise<void> => {
		stopping ??= (async () => {
			if (reason !== undefined) log(describeStop(reason));
			stopChecking();
			stopCounting.abort();
			await releases.stop();
			// Its serve ended before the lockfile goes, so the next daemon finds the port free.
			await tailscale.stop();
			await stopServingOnTailnet();
			machine.context = undefined;
			await close(server);
			await cleaned;
			await binaryCounted;
			await measuring;
			await tidying;
			await collecting;
			service.close();
			await removeLockfileIf(options.dataDirectory, lockText(lock));
			markStopped();
			options.onStopped?.();
		})();
		return stopping;
	};

	// The data folder's, so a browser that may write drafts still may after a restart.
	const browser = await browserAccess(options.dataDirectory);
	if (browser.notKept !== undefined) {
		log(
			`diff delver could not keep its browser access in ${options.dataDirectory} (${browser.notKept}), so browsers will need letting in again after it next starts.`
		);
	}
	const reviewCookie = reviewCookieName(browser.id);
	const viewToken = newToken();
	const entryCode = (): EntryCode => issue('review');
	const context: DaemonContext = {
		reach: 'machine',
		isReviewBrowser: (header) => {
			const token = cookieValue(header, reviewCookie);
			return token !== undefined && isToken(browser.token, token);
		},
		isCommand: (authorization) => {
			const bearer = /^Bearer (.+)$/.exec(authorization ?? '')?.[1];
			return bearer !== undefined && isToken(lock.token, bearer);
		},
		service,
		clock: options.clock,
		log,
		version: options.version,
		build: options.build ?? { release: releaseOfCodeVersion(options.version), commit: undefined },
		instance: options.instance,
		agentSetup: agentSetupOf(options),
		agents,
		entryCode,
		openForReview,
		tailnet: tailscale,
		releases,
		requestStop: (reason) => {
			// After the answer saying so has gone.
			setTimeout(() => {
				void stop(reason);
			}, 0);
		}
	};
	machine.context = context;
	// Its lockfile gone or another's: nothing could find or stop this daemon, so it stops.
	const text = lockText(lock);
	stopChecking = (options.repeat ?? everyFewSeconds)(async () => {
		const now = await readLockfile(options.dataDirectory).catch(() => undefined);
		if (now === undefined || stopping !== undefined) return;
		if (now.kind === 'none' || now.text !== text) {
			await stop({ kind: 'lockfile-gone', dataDirectory: options.dataDirectory });
			return;
		}
		tailscale.tryAgainIfDue();
		// Not waited for: GitHub may take seconds, and the lock is checked meanwhile.
		void releases.checkIfDue();
		await tidyIfDue();
		await collectFreed();
		if (caughtUp) measureDiskUsage();
	});
	gate.settings = {
		port: lock.port,
		token: lock.token,
		mcpToken,
		browserId: browser.id,
		browserToken: browser.token,
		viewToken,
		redeemEntryCode: (given) => codes.redeem(given)
	};
	// Said once the lock is taken: a daemon that finds another serving its folder says nothing of ports.
	const portNotice =
		options.preferredPort === undefined || listening.value.notPreferred === undefined
			? undefined
			: describeStablePortTaken(options.preferredPort, port, listening.value.notPreferred);
	if (portNotice !== undefined) log(portNotice);
	if (options.tailnet !== undefined) {
		const served = await serveOnTailnet(options.tailnet);
		if (!served.ok) log(describeTailnetListenerUnavailable(served.error));
	}
	// Not waited for: starting Tailscale's serve can take seconds, and the machine is served meanwhile.
	void tailscale.resume();
	return ok({
		...connectionOf(lock),
		mcpToken,
		portNotice,
		lock,
		reviewCookie,
		entryCode,
		cleaned,
		binaryCounted,
		stop,
		stopped,
		serveOnTailnet,
		stopServingOnTailnet,
		tailnetPort: () => tailnet?.port,
		tailnet: tailscale,
		releases
	});
}
