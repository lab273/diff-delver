/**
 * Running the `tailscale` command (DESIGN 9.2): its two questions,
 * `status --json` and `serve status --json`, read with Zod here and handed to
 * the pure rules in `#lib/core/tailscale/tailscale.ts`; `serve --https=12321
 * off`; and `serve` itself, in the foreground, as the daemon's child, never
 * with `--bg` and never through Funnel. The command is found on `PATH` unless
 * the daemon is given another (`TailscaleOptions.command`), as tests give a
 * stand-in, so no test runs the machine's Tailscale.
 */
import { execFile, spawn } from 'node:child_process';
import { z } from 'zod';
import { parsePortNumber, type PortNumber } from '#lib/core/port-number.tiny.ts';
import { parseProcessId, type ProcessId } from '#lib/core/process-id.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import {
	factsOfStatus,
	SERVE_OFF_ARGUMENTS,
	serveArguments,
	serveProblemOf,
	type ServedPort,
	type TailnetFacts,
	type TailscaleProblem
} from '#lib/core/tailscale/tailscale.ts';
import type { TailscaleCommand } from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { firstWords, type TailscaleWords } from '#lib/core/tailscale/tailscale-words.tiny.ts';

/** How long one of `tailscale`'s questions may take. */
const ASK_WITHIN_MS = 10_000;

/** How long `serve` has to say it is serving. */
export const SERVE_STARTS_WITHIN_MS = 15_000;

/** How long `serve` has to stop when asked, before it is made to. */
const SERVE_STOPS_WITHIN_MS = 5_000;

interface Said {
	readonly code: number;
	readonly stdout: string;
	readonly stderr: string;
}

function ask(
	command: TailscaleCommand,
	args: readonly string[]
): Promise<Result<Said, TailscaleProblem>> {
	return new Promise((resolve) => {
		execFile(
			command,
			args,
			{ timeout: ASK_WITHIN_MS, maxBuffer: 4 * 1024 * 1024, env: process.env },
			(error, stdout, stderr) => {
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
	command: TailscaleCommand
): Promise<Result<TailnetFacts, TailscaleProblem>> {
	const said = await ask(command, ['status', '--json']);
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
	command: TailscaleCommand
): Promise<Result<readonly ServedPort[], TailscaleProblem>> {
	const said = await ask(command, ['serve', 'status', '--json']);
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
export async function serveOff(command: TailscaleCommand): Promise<Result<void, TailscaleProblem>> {
	const said = await ask(command, SERVE_OFF_ARGUMENTS);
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

/**
 * Starts `tailscale serve --https=12321 http://127.0.0.1:<listener>` in the
 * foreground and waits until it says it is serving, which it does once
 * Tailscale has taken its settings, or for why it could not.
 */
export function startServe(
	command: TailscaleCommand,
	listener: PortNumber
): Promise<Result<ServeProcess, TailscaleProblem>> {
	return new Promise((resolve) => {
		const child = spawn(command, serveArguments(listener), {
			stdio: ['ignore', 'pipe', 'pipe'],
			env: process.env
		});
		let said = '';
		let started = false;
		let settle: (why: TailscaleWords) => void = () => undefined;
		const ended = new Promise<TailscaleWords>((resolveEnded) => {
			settle = resolveEnded;
		});
		const timer = setTimeout(() => {
			if (started) return;
			child.kill('SIGKILL');
			resolve(
				err({
					kind: 'failed',
					detail: firstWords(
						`its serve did not start within ${String(SERVE_STARTS_WITHIN_MS / 1000)} seconds`
					)
				})
			);
		}, SERVE_STARTS_WITHIN_MS);
		child.stderr.setEncoding('utf8');
		child.stderr.on('data', (chunk: string) => {
			said = (said + chunk).slice(-4096);
		});
		child.stdout.setEncoding('utf8');
		child.stdout.on('data', () => {
			if (started) return;
			const pid = parseProcessId(child.pid ?? 0);
			if (!pid.ok) return;
			started = true;
			clearTimeout(timer);
			resolve(
				ok({
					pid: pid.value,
					ended,
					stop: async () => {
						if (child.exitCode === null && child.signalCode === null) {
							const killer = setTimeout(() => child.kill('SIGKILL'), SERVE_STOPS_WITHIN_MS);
							child.kill('SIGTERM');
							await ended;
							clearTimeout(killer);
						}
						await ended;
					}
				})
			);
		});
		child.on('error', (error: NodeJS.ErrnoException) => {
			clearTimeout(timer);
			settle(firstWords(error.message));
			resolve(
				err(
					error.code === 'ENOENT'
						? { kind: 'not-installed' }
						: { kind: 'failed', detail: firstWords(error.message) }
				)
			);
		});
		child.on('exit', (code, signal) => {
			clearTimeout(timer);
			const why = firstWords(
				said.trim() !== ''
					? said
					: signal === null
						? `it ended with status ${String(code)}`
						: `it was ended by ${signal}`
			);
			settle(why);
			if (!started) resolve(err(serveProblemOf(said === '' ? why : said)));
		});
	});
}
