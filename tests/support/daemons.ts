/**
 * Daemons for integration tests: started in the test's own process on the real
 * app (`build/handler.js`, made by the integration project's global setup),
 * with a temporary data folder and a reviewer git setup of the test's own, and
 * stopped when the test finishes. Also a plain HTTP request, for the checks on
 * `Host`, `Origin` and the token, which `fetch` will not let a test set freely.
 */
import type { ReleaseCheckOptions } from '#lib/server/releases/release-check.ts';
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import type { GitHubAccess } from '#lib/server/sources/github/index.ts';
import { request as httpRequest } from 'node:http';
import { onTestFinished } from 'vitest';
import { ApiClient } from '#lib/api/client.ts';
import type { InstanceName } from '#lib/core/instance-name.tiny.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { settableClock, type SettableClock } from '#lib/core/clock.ts';
import { parseCodeVersion, type CodeVersion } from '#lib/core/code-version.tiny.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import type { PortNumber } from '#lib/core/port-number.tiny.ts';
import { parseTimestamp } from '#lib/core/timestamp.tiny.ts';
import { loadAppHandler, type AppHandler } from '#lib/server/daemon/app-handler.ts';
import {
	startDaemon,
	type DaemonStartError,
	type MachineFacts,
	type RunningDaemon
} from '#lib/server/daemon/daemon.ts';
import type { Result } from '#lib/core/result.ts';
import type { DaemonLog } from '#lib/server/daemon/daemon-log.ts';
import type { TailnetOptions } from '#lib/server/daemon/tailnet-listener.ts';
import { tailscaleCommand } from '#lib/core/tailscale/tailscale-command.tiny.ts';
import type { TailscaleOptions } from '#lib/server/tailscale/tailnet-control.ts';
import { tempDirectory } from './fixture-repos.ts';
import { reviewer, type Reviewer } from './reviewer-git.ts';
import { mcpOverHttp, reportIn } from './mcp-client.ts';
import { viewCookieName } from '#lib/core/daemon/request-gate.ts';

let app: Promise<AppHandler> | undefined;

/** The `tailscale` command a test daemon is given when the test gives none: one that is not there. */
const NO_TAILSCALE = tailscaleCommand('/nonexistent/diff-delver-tests/tailscale');

export function version(text: string): CodeVersion {
	const parsed = parseCodeVersion(text);
	if (!parsed.ok) throw new Error(`Not a version: ${text}`);
	return parsed.value;
}

export interface TestDaemonOptions {
	readonly dataDirectory?: AbsolutePath;
	readonly version?: CodeVersion;
	readonly who?: Reviewer;
	/** How the daemon runs its lockfile check; by default, as the command's does. */
	readonly repeat?: (check: () => Promise<void>) => () => void;
	/** The daemon's clock; by default one fixed at a time in 2026. */
	readonly clock?: SettableClock;
	/** What the daemon opens a browser with, for an agent's new report; by default it never does. */
	readonly openBrowser?: (address: string) => Promise<boolean>;
	/** What the daemon is told of the machine and of how it was run; by default nothing. */
	readonly machine?: MachineFacts;
	/** How the daemon reaches GitHub: a stand-in's (`github-stand-in.ts`), so no test reaches GitHub. */
	readonly github?: GitHubAccess;
	/** The port the daemon tries first: one the test chose free, never the command's `STABLE_PORT`. */
	readonly preferredPort?: PortNumber;
	/** Where the daemon writes what it has to say; by default its standard error. */
	readonly log?: DaemonLog;
	/** Serving on a tailnet from the start, with a name and an account the test gives. */
	readonly tailnet?: TailnetOptions;
	/**
	 * How the daemon reaches Tailscale: a stand-in's (`tailscale-stand-in.ts`).
	 * Left out, a command that is not there, so no test runs the machine's.
	 */
	readonly tailscale?: TailscaleOptions;
	/**
	 * The app the daemon serves, made from the build's: for a test that plays
	 * the app reading a request otherwise than its listener did.
	 */
	readonly app?: (built: AppHandler) => AppHandler;
	/** The named instance the daemon serves (DESIGN 3.3); by default none. */
	readonly instance?: InstanceName;
	/** The most bytes of a diff the daemon reads; by default `MOST_DIFF_BYTES`. */
	readonly mostDiffBytes?: ByteSize;
	/** Where a release asks for the newest release: a stand-in's (`release-stand-in.ts`); by default it never asks. */
	readonly releases?: ReleaseCheckOptions;
}

/** Starts a daemon, or says why it could not; one that starts is stopped when the test finishes. */
export async function tryStartDaemon(
	options: TestDaemonOptions = {}
): Promise<Result<RunningDaemon, DaemonStartError>> {
	app ??= loadAppHandler();
	const time = parseTimestamp(Date.UTC(2026, 0, 15, 9, 30));
	if (!time.ok) throw new Error('bad time');
	const clock = options.clock ?? settableClock(time.value);
	const who = options.who ?? (await reviewer());
	const started = await startDaemon({
		dataDirectory: options.dataDirectory ?? (await tempDirectory()),
		clock,
		ids: sequentialIds(),
		version: options.version ?? version('test'),
		app: options.app === undefined ? await app : options.app(await app),
		repository: { gitEnv: who.gitEnv },
		...(options.repeat === undefined ? {} : { repeat: options.repeat }),
		...(options.openBrowser === undefined ? {} : { openBrowser: options.openBrowser }),
		...(options.machine === undefined ? {} : { machine: options.machine }),
		...(options.github === undefined ? {} : { github: options.github }),
		...(options.preferredPort === undefined ? {} : { preferredPort: options.preferredPort }),
		...(options.log === undefined ? {} : { log: options.log }),
		...(options.tailnet === undefined ? {} : { tailnet: options.tailnet }),
		...(options.instance === undefined ? {} : { instance: options.instance }),
		...(options.mostDiffBytes === undefined ? {} : { mostDiffBytes: options.mostDiffBytes }),
		...(options.releases === undefined ? {} : { releases: options.releases }),
		// Never the machine's Tailscale: a stand-in's, or none at all.
		tailscale: options.tailscale ?? { command: NO_TAILSCALE }
	});
	if (started.ok) {
		const daemon = started.value;
		onTestFinished(() => daemon.stop());
	}
	return started;
}

export async function testDaemon(options: TestDaemonOptions = {}): Promise<RunningDaemon> {
	const started = await tryStartDaemon(options);
	if (!started.ok) throw new Error(`The daemon did not start: ${JSON.stringify(started.error)}`);
	return started.value;
}

/** The typed client for a daemon, as the command uses it. */
export function clientOf(daemon: Pick<RunningDaemon, 'origin' | 'token'>): ApiClient {
	return new ApiClient({ fetch, base: daemon.origin, token: daemon.token });
}

/** Redeem a single-use entry code and keep the cookie the real browser would send. */
export async function browserCookie(daemon: RunningDaemon): Promise<string> {
	const response = await rawRequest(daemon.port, { path: `/?entry=${daemon.entryCode()}` });
	const header = response.headers['set-cookie']?.[0];
	const cookie = header?.split(';', 1)[0];
	if (response.status !== 303 || cookie === undefined)
		throw new Error('The browser was not let in');
	return cookie;
}

export async function browserClient(daemon: RunningDaemon): Promise<ApiClient> {
	const cookie = await browserCookie(daemon);
	return new ApiClient({
		base: daemon.origin,
		fetch: (input, init) => {
			const headers = new Headers(init?.headers);
			headers.set('cookie', cookie);
			if (init?.method !== 'GET') headers.set('origin', daemon.origin);
			return fetch(input, { ...init, headers });
		}
	});
}

/**
 * An agent's new report in a repository, and the cookie of a browser that
 * followed the link the agent was given, which may read and tick only.
 */
export async function followAgentLink(
	daemon: RunningDaemon,
	directory: string
): Promise<{ readonly report: string; readonly view: string }> {
	const session = await mcpOverHttp({ origin: daemon.origin, token: daemon.mcpToken, directory });
	onTestFinished(() => session.close());
	const created = await session.call('create_report', {});
	const link = new URL(/in their browser: (http:\S+)/.exec(created.text)?.[1] ?? '');
	const entered = await rawRequest(daemon.port, { path: link.pathname + link.search });
	const view = entered.headers['set-cookie']?.[0]?.split(';', 1)[0] ?? '';
	if (view.split('=', 1)[0] !== viewCookieName(daemon.port))
		throw new Error(`The agent's link gave no view cookie: ${String(entered.status)}`);
	return { report: reportIn(created), view };
}

export interface RawResponse {
	readonly status: number;
	readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
	readonly body: string;
	/** The body's bytes as they came, compressed or not. */
	readonly bytes: Buffer;
}

/** One HTTP request with exactly these headers, `Host` included. */
export function rawRequest(
	port: number,
	options: {
		readonly method?: string;
		readonly path: string;
		readonly headers?: Readonly<Record<string, string>>;
		readonly body?: string;
	}
): Promise<RawResponse> {
	return new Promise((resolve, reject) => {
		const req = httpRequest(
			{
				host: '127.0.0.1',
				port,
				method: options.method ?? 'GET',
				path: options.path,
				headers: { host: `127.0.0.1:${String(port)}`, ...options.headers }
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on('data', (chunk: Buffer) => chunks.push(chunk));
				res.on('end', () => {
					const bytes = Buffer.concat(chunks);
					resolve({
						status: res.statusCode ?? 0,
						headers: res.headers,
						body: bytes.toString('utf8'),
						bytes
					});
				});
			}
		);
		req.on('error', reject);
		req.end(options.body);
	});
}
