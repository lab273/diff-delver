/**
 * Running the `tailscale` command (DESIGN 9.2): its two questions,
 * `status --json` and `serve status --json`, read with Zod here and handed to
 * the pure rules in `#lib/core/tailscale/tailscale.ts`; `serve --https=12321
 * off`; and `serve` itself, in the foreground, as the daemon's child, never
 * with `--bg` and never through Funnel. The command is found on `PATH` or in the Mac app unless
 * the daemon is given another (`TailscaleOptions.command`), as tests give a
 * stand-in, so no test runs the machine's Tailscale.
 *
 * A `serve` must not outlive its daemon, or it would go on passing the
 * tailnet's requests to a port of 127.0.0.1 that another program may take.
 * A daemon that stops ends it; for one that dies, on Linux, `serve` is run
 * through util-linux's `setpriv --pdeathsig KILL`, which asks the kernel to
 * kill it when its parent dies (`PR_SET_PDEATHSIG`) and then execs it, so its
 * process id is the `serve`'s. That signal comes when the parent *thread*
 * that forked it ends: Node's `child_process.spawn` runs `uv_spawn` on the
 * thread that calls it, which here is always the main thread, whose event
 * loop the daemon runs on and which ends only with the process. Where there
 * is no `setpriv`, or one too old to take `--pdeathsig` (util-linux before
 * 2.33, BusyBox), `serve` is run as it is. A daemon that exits otherwise
 * than by SIGKILL kills every `serve` it started on its way out (`exit`).
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parseAbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { z } from 'zod';
import { parsePortNumber, type PortNumber } from '#lib/core/port-number.tiny.ts';
import { parseProcessId, type ProcessId } from '#lib/core/process-id.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import {
	factsOfStatus,
	SERVE_OFF_ARGUMENTS,
	serveArguments,
	serveNotEnabledIn,
	serveProblemOf,
	servesListener,
	type ServedPort,
	type TailnetFacts,
	type TailscaleProblem
} from '#lib/core/tailscale/tailscale.ts';
import {
	MACHINE_TAILSCALE,
	tailscaleCommand,
	type TailscaleCommand
} from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { firstWords, type TailscaleWords } from '#lib/core/tailscale/tailscale-words.tiny.ts';

// The Mac app ships the CLI even when its optional PATH launcher isn't installed.
export function machineTailscale(
	platform = process.platform,
	path = process.env['PATH'] ?? '',
	app = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
): TailscaleCommand {
	if (platform !== 'darwin') return MACHINE_TAILSCALE;
	function executable(file: string): boolean {
		try {
			accessSync(file, constants.X_OK);
			return true;
		} catch {
			return false;
		}
	}
	if (
		!executable(app) ||
		path.split(delimiter).some((folder) => executable(join(folder, 'tailscale')))
	)
		return MACHINE_TAILSCALE;
	return tailscaleCommand(app);
}

/** How long one of `tailscale`'s questions may take. */
export const ASK_WITHIN_MS = 10_000;

/** How long `serve` has to say it is serving. */
export const SERVE_STARTS_WITHIN_MS = 15_000;

/**
 * How long `serve` has to stop when asked, before it is made to: short, since
 * a daemon that stops waits for it, and the command that replaces a daemon
 * waits five seconds for the whole of that.
 */
const SERVE_STOPS_WITHIN_MS = 1_500;

interface Said {
	readonly code: number;
	readonly stdout: string;
	readonly stderr: string;
}

function ask(
	command: TailscaleCommand,
	args: readonly string[],
	signal: AbortSignal | undefined
): Promise<Result<Said, TailscaleProblem>> {
	return new Promise((resolve) => {
		if (signal?.aborted === true) {
			resolve(err({ kind: 'interrupted' }));
			return;
		}
		execFile(
			command,
			args,
			{
				timeout: ASK_WITHIN_MS,
				maxBuffer: 4 * 1024 * 1024,
				env: process.env,
				killSignal: 'SIGKILL',
				...(signal === undefined ? {} : { signal })
			},
			(error, stdout, stderr) => {
				if (signal?.aborted === true) {
					resolve(err({ kind: 'interrupted' }));
					return;
				}
				if (error !== null && 'code' in error && error.code === 'ENOENT') {
					resolve(err({ kind: 'not-installed' }));
					return;
				}
				if (error !== null && error.killed) {
					resolve(err({ kind: 'no-answer', seconds: ASK_WITHIN_MS / 1000 }));
					return;
				}
				if (error !== null && typeof error.code !== 'number') {
					resolve(err({ kind: 'failed', detail: firstWords(error.message) }));
					return;
				}
				resolve(ok({ code: error === null ? 0 : Number(error.code), stdout, stderr }));
			}
		);
	});
}

function json(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

const StatusSchema = z.object({
	BackendState: z.string(),
	Self: z
		.object({
			DNSName: z.string().optional(),
			TailscaleIPs: z.array(z.string()).nullish()
		})
		.nullish(),
	CertDomains: z.array(z.string()).nullish()
});

/** The machine's name and addresses on the tailnet, or why it cannot be served there. */
export async function readTailnetFacts(
	command: TailscaleCommand,
	signal?: AbortSignal
): Promise<Result<TailnetFacts, TailscaleProblem>> {
	const said = await ask(command, ['status', '--json'], signal);
	if (!said.ok) return said;
	const status = StatusSchema.safeParse(json(said.value.stdout));
	// With no tailscaled to ask, it says so and gives no status.
	if (!status.success) return err({ kind: 'not-running' });
	return factsOfStatus({
		backendState: status.data.BackendState,
		dnsName: status.data.Self?.DNSName,
		addresses: status.data.Self?.TailscaleIPs ?? [],
		certDomains: status.data.CertDomains ?? []
	});
}

const ConfigSchema = z.object({
	TCP: z.record(z.string(), z.object({ TCPForward: z.string().optional() }).nullable()).nullish(),
	Web: z
		.record(
			z.string(),
			z
				.object({
					Handlers: z
						.record(z.string(), z.object({ Proxy: z.string().optional() }).nullable())
						.nullish()
				})
				.nullable()
		)
		.nullish()
});

const ServeStatusSchema = ConfigSchema.extend({
	Foreground: z.record(z.string(), ConfigSchema.nullable()).nullish()
});

type Config = z.output<typeof ConfigSchema>;

/** Each port a configuration serves, with where its handlers pass requests. */
function portsOf(config: Config): ServedPort[] {
	return Object.entries(config.TCP ?? {}).flatMap(([key, handler]) => {
		const port = parsePortNumber(Number(key));
		if (!port.ok) return [];
		const web = Object.entries(config.Web ?? {})
			.filter(([hostPort]) => hostPort.endsWith(`:${key}`))
			.flatMap(([, site]) => Object.values(site?.Handlers ?? {}))
			.map((h) => h?.Proxy);
		const forward = handler?.TCPForward;
		return [
			{
				port: port.value,
				proxies: forward === undefined || forward === '' ? web : [...web, undefined]
			}
		];
	});
}

/** What is served on the tailnet, in the background and by every foreground `serve`. */
export async function readServed(
	command: TailscaleCommand,
	signal?: AbortSignal
): Promise<Result<readonly ServedPort[], TailscaleProblem>> {
	const said = await ask(command, ['serve', 'status', '--json'], signal);
	if (!said.ok) return said;
	if (said.value.code !== 0)
		return err(serveProblemOf(`${said.value.stderr}\n${said.value.stdout}`));
	// Nothing served is said as nothing at all by some versions.
	if (said.value.stdout.trim() === '') return ok([]);
	const status = ServeStatusSchema.safeParse(json(said.value.stdout));
	if (!status.success) {
		return err({ kind: 'unreadable', what: 'what it serves' });
	}
	const foreground = Object.values(status.data.Foreground ?? {}).flatMap((config) =>
		config === null ? [] : portsOf(config)
	);
	return ok([...portsOf(status.data), ...foreground]);
}

/** Has Tailscale stop serving port 12321, whoever serves it. */
export async function serveOff(
	command: TailscaleCommand,
	signal?: AbortSignal
): Promise<Result<void, TailscaleProblem>> {
	const said = await ask(command, SERVE_OFF_ARGUMENTS, signal);
	if (!said.ok) return said;
	return said.value.code === 0
		? ok(undefined)
		: err(serveProblemOf(`${said.value.stderr}\n${said.value.stdout}`));
}

/** A `tailscale serve` running as the daemon's child. */
export interface ServeProcess {
	readonly pid: ProcessId;
	/** Settles with why, once it has ended, however it ended. */
	readonly ended: Promise<TailscaleWords>;
	/** Asks it to stop, as Ctrl+C would, and waits until it has. */
	stop(): Promise<void>;
}

/** The program a `serve` is started by and its arguments. */
export interface CommandLine {
	readonly file: TailscaleCommand | AbsolutePath;
	readonly args: readonly string[];
}

/**
 * How a `serve` of `listener` is started: through `setpriv --pdeathsig KILL`,
 * when there is one, so it dies with its daemon, or else as it is.
 */
export function serveCommandLine(
	command: TailscaleCommand,
	listener: PortNumber,
	setpriv: AbsolutePath | undefined
): CommandLine {
	return setpriv === undefined
		? { file: command, args: serveArguments(listener) }
		: { file: setpriv, args: ['--pdeathsig', 'KILL', '--', command, ...serveArguments(listener)] };
}

/** The status `setpriv` ends with when the command it runs is not there, as a shell's. */
const EXEC_NOT_FOUND = 127;

/**
 * Whether `setpriv` takes `--pdeathsig`, by running `true` through it: util-linux's
 * before 2.33, as on older long-term systems, and BusyBox's do not, and refuse it.
 */
function takesDeathSignal(setpriv: AbsolutePath): Promise<boolean> {
	return new Promise((resolve) => {
		execFile(
			setpriv,
			['--pdeathsig', 'KILL', '--', 'true'],
			{ timeout: ASK_WITHIN_MS, killSignal: 'SIGKILL', env: process.env },
			(error) => {
				resolve(error === null);
			}
		);
	});
}

/**
 * The `setpriv` found for each `PATH` looked through, kept once found; a
 * search that found none is made again next time, since its probe may only
 * have been slow.
 */
const foundSetpriv = new Map<string, Promise<AbsolutePath | undefined>>();

/**
 * A `setpriv` on `searchPath` (`PATH` by default) that takes `--pdeathsig`, on
 * Linux; undefined where there is none, or none that takes it, and then a
 * `serve` is run as it is.
 */
export function findSetpriv(
	searchPath: string = process.env['PATH'] ?? ''
): Promise<AbsolutePath | undefined> {
	const known = foundSetpriv.get(searchPath);
	if (known !== undefined) return known;
	const found = (async () => {
		if (process.platform !== 'linux') return undefined;
		for (const folder of searchPath.split(delimiter)) {
			const path = parseAbsolutePath(join(folder, 'setpriv'));
			if (folder === '' || !path.ok) continue;
			try {
				await access(path.value, constants.X_OK);
			} catch {
				// Not here.
				continue;
			}
			// The first on the path is the one the system would run, as for any command.
			return (await takesDeathSignal(path.value)) ? path.value : undefined;
		}
		return undefined;
	})();
	foundSetpriv.set(searchPath, found);
	void found.then((setpriv) => {
		if (setpriv === undefined) foundSetpriv.delete(searchPath);
	});
	return found;
}

/** Every `serve` this process started that is still running, killed if it exits without stopping them. */
const runningServes = new Set<ChildProcess>();
let killedOnExit = false;

function killOnExit(child: ChildProcess): void {
	runningServes.add(child);
	child.once('exit', () => runningServes.delete(child));
	if (killedOnExit) return;
	killedOnExit = true;
	process.on('exit', () => {
		for (const serve of runningServes) serve.kill('SIGKILL');
	});
}

/** How often a `serve` that has started is asked after, until Tailscale lists it. */
const CONFIRM_EVERY_MS = 100;

/**
 * Starts `tailscale serve --https=12321 http://127.0.0.1:<listener>` in the
 * foreground and waits until Tailscale serves the listener at port 12321, or
 * for why it could not. What `serve` prints is not taken for serving:
 * Tailscale may print that Serve is not enabled on the tailnet, with a link to
 * turn it on, and wait, which is looked for on both its streams; so from the
 * moment it is started, Tailscale is asked what it serves until it lists the
 * listener, within `SERVE_STARTS_WITHIN_MS`. Otherwise it is killed and fails
 * with its own first words, from either stream.
 *
 * `spawned` is told its process id as soon as it has one, before Tailscale
 * lists it, so the caller can record it at once. A start that fails settles
 * only once that process has ended, so the caller can forget it.
 */
export async function startServe(
	command: TailscaleCommand,
	listener: PortNumber,
	signal: AbortSignal,
	spawned: (pid: ProcessId) => void = () => undefined
): Promise<Result<ServeProcess, TailscaleProblem>> {
	const setpriv = await findSetpriv();
	return new Promise((resolve) => {
		if (signal.aborted) {
			resolve(err({ kind: 'interrupted' }));
			return;
		}
		const line = serveCommandLine(command, listener, setpriv);
		const child = spawn(line.file, line.args, {
			stdio: ['ignore', 'pipe', 'pipe'],
			env: process.env
		});
		killOnExit(child);
		// What it said on each stream, the last few thousand characters of each.
		let said = '';
		let printed = '';
		// Whether the start has settled, as serving or as why not.
		let settled = false;
		let settle: (why: TailscaleWords) => void = () => undefined;
		const ended = new Promise<TailscaleWords>((resolveEnded) => {
			settle = resolveEnded;
		});
		const running = (): boolean => child.exitCode === null && child.signalCode === null;
		/** Settles the start as failed, killing it if it runs, once it has ended. */
		const fail = (problem: TailscaleProblem): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal.removeEventListener('abort', cutShort);
			if (running()) child.kill('SIGKILL');
			void ended.then(() => {
				resolve(err(problem));
			});
		};
		/** Everything it said, on either stream. */
		const output = (): string => `${printed}\n${said}`;
		const timer = setTimeout(() => {
			fail(
				output().trim() === ''
					? {
							kind: 'failed',
							detail: firstWords(
								`its serve did not start within ${String(SERVE_STARTS_WITHIN_MS / 1000)} seconds`
							)
						}
					: serveProblemOf(output())
			);
		}, SERVE_STARTS_WITHIN_MS);
		// Cut short while it starts: killed outright, as it serves nothing yet.
		const cutShort = (): void => {
			fail({ kind: 'interrupted' });
		};
		signal.addEventListener('abort', cutShort, { once: true });
		const serving = (pid: ProcessId): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal.removeEventListener('abort', cutShort);
			resolve(
				ok({
					pid,
					ended,
					stop: async () => {
						if (running()) {
							const killer = setTimeout(() => child.kill('SIGKILL'), SERVE_STOPS_WITHIN_MS);
							child.kill('SIGTERM');
							await ended;
							clearTimeout(killer);
						}
						await ended;
					}
				})
			);
		};
		/** Asks Tailscale what it serves until it lists the listener, while the start is open. */
		const confirm = async (pid: ProcessId): Promise<void> => {
			while (!settled && running()) {
				const served = await readServed(command, signal);
				if (served.ok && servesListener(served.value, listener)) {
					if (running()) serving(pid);
					return;
				}
				await new Promise((resolveWait) => setTimeout(resolveWait, CONFIRM_EVERY_MS));
			}
		};
		/** Fails at once when it says Serve is not enabled on the tailnet, on either stream. */
		const lookForNotEnabled = (): void => {
			if (settled) return;
			const notEnabled = serveNotEnabledIn(output());
			if (notEnabled !== undefined) fail(notEnabled);
		};
		child.stderr.setEncoding('utf8');
		child.stderr.on('data', (chunk: string) => {
			said = (said + chunk).slice(-4096);
			lookForNotEnabled();
		});
		child.stdout.setEncoding('utf8');
		child.stdout.on('data', (chunk: string) => {
			printed = (printed + chunk).slice(-4096);
			lookForNotEnabled();
		});
		child.on('error', (error: NodeJS.ErrnoException) => {
			settle(firstWords(error.message));
			fail(
				error.code === 'ENOENT'
					? { kind: 'not-installed' }
					: { kind: 'failed', detail: firstWords(error.message) }
			);
		});
		child.on('exit', (code, endedBy) => {
			const why = firstWords(
				said.trim() !== ''
					? said
					: endedBy === null
						? `it ended with status ${String(code)}`
						: `it was ended by ${endedBy}`
			);
			settle(why);
			// setpriv could not find the command to run, as spawn would say ENOENT.
			if (setpriv !== undefined && code === EXEC_NOT_FOUND) fail({ kind: 'not-installed' });
			fail(serveProblemOf(said === '' ? (printed.trim() === '' ? why : printed) : said));
		});
		void ended.then(() => {
			signal.removeEventListener('abort', cutShort);
		});
		// No id when it could not be started at all, which 'error' says.
		const pid = parseProcessId(child.pid ?? 0);
		if (pid.ok) {
			spawned(pid.value);
			void confirm(pid.value);
		}
	});
}
