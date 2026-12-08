/**
 * The daemon's second listener, on 127.0.0.1 at a free port, which `tailscale
 * serve` passes requests from the person's tailnet to (DESIGN 9.2). It serves
 * the same app as the first, behind rules of its own (`#lib/core/daemon/
 * tailnet-gate.ts`) instead of the machine's gate, and never MCP.
 *
 * Every request it lets through has review access, by the same path as a
 * browser with the review cookie: the app finds the daemon by the context
 * the listener handed it each request with (`context.ts`), which here is the
 * daemon's context changed only where the tailnet differs
 * (`tailnetContextOf`): every browser there may write the person's drafts, no
 * request is the command, no entry code is given out and no window is opened.
 * The request's `Authorization` and `Cookie` are taken out before the app sees
 * it, so neither a token nor a cookie is ever honoured there. The app's
 * answers are compressed for a device that takes brotli or gzip
 * (`compression.ts`), since they cross a network here.
 *
 * On Linux, it first checks that the connection was made by the account
 * `tailscaled` runs as, from the system's tables of connections
 * (`/proc/net/tcp` and `tcp6`, read by `connection-table.ts`), so another
 * account on the machine cannot pose as the tailnet by connecting to the
 * listener itself. Where the tables cannot be read, as on any other system,
 * nothing is served.
 *
 * Its log says when it starts and stops, and each kind of refusal at most every
 * ten minutes.
 */
import { readFile } from 'node:fs/promises';
import { endianness } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { Socket } from 'node:net';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { AccountId } from '#lib/core/account-id.tiny.ts';
import type { Clock } from '#lib/core/clock.ts';
import { TAILSCALE_COMMAND } from '#lib/core/cli/command-line.ts';
import {
	connectionOwner,
	parseConnectionTable,
	type ConnectionRow,
	type Endpoint
} from '#lib/core/daemon/connection-table.ts';
import { parseIpAddress, type IpAddress } from '#lib/core/daemon/ip-address.tiny.ts';
import {
	describeTailnetRefusal,
	gateTailnetRequest,
	ON_THIS_COMPUTER,
	refusalNotes,
	tailnetRefusalNote,
	tailnetRefusalStatus,
	type TailnetRefusal
} from '#lib/core/daemon/tailnet-gate.ts';
import type { TailnetName } from '#lib/core/daemon/tailnet-name.tiny.ts';
import { parsePortNumber } from '#lib/core/port-number.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { AppHandler } from './app-handler.ts';
import { compressAnswers } from './compression.ts';
import { appWithContext, type DaemonContext } from './context.ts';
import type { DaemonLog } from './daemon-log.ts';
import { answerRefusal, header, setAlwaysHeaders } from './http-server.ts';

/** What the daemon needs to serve on the tailnet. */
export interface TailnetOptions {
	/** The machine's name on the tailnet, such as `laptop.example-tailnet.ts.net`. */
	readonly name: TailnetName;
	/** The machine's own addresses on the tailnet: a request from one is not another device's. */
	readonly ownAddresses: readonly IpAddress[];
	/**
	 * The account `tailscaled` runs as, the only one whose connections are
	 * served. Whoever starts the listener finds it (dd-5tj.2); tests give their
	 * own, since their connections are made by the account running them.
	 */
	readonly account: AccountId;
	/**
	 * Where the system's tables of connections are: `/proc/net` by default. A
	 * test gives a folder without them, to see the listener refuse.
	 */
	readonly connectionTables?: AbsolutePath;
}

/** Why the daemon could not start serving on the tailnet. */
export interface TailnetListenerUnavailable {
	readonly kind: 'TailnetListenerUnavailable';
	readonly reason: string;
}

export function describeTailnetListenerUnavailable(
	error: TailnetListenerUnavailable
): ReviewerMessage {
	return reviewerMessage(
		`diff delver could not listen for Tailscale on this computer’s own address, 127.0.0.1 (${error.reason}), so it is not on your tailnet. It goes on serving on this computer.`
	);
}

/**
 * The daemon's context as the tailnet's requests see it: review access for
 * every request, and nothing that belongs to the machine.
 */
export function tailnetContextOf(machine: DaemonContext): DaemonContext {
	return {
		...machine,
		reach: 'tailnet',
		isReviewBrowser: () => true,
		isCommand: () => false,
		entryCode: () => {
			// The listener refuses /api/entry, and no request there is the command.
			throw new Error('diff delver gives out no entry code on the tailnet.');
		},
		// A window would open on the machine, not on the device that asked.
		openForReview: () => Promise.resolve('no-browser'),
		requestStop: () => undefined
	};
}

/** The account the daemon runs as, where the system has accounts. */
export function daemonAccount(): number | undefined {
	return process.getuid?.();
}

/**
 * What the log says when the account check cannot tell Tailscale from the
 * person: once in a daemon's life, however often it serves on the tailnet again.
 */
export const ACCOUNT_CHECK_BLIND = `diff delver cannot tell Tailscale’s connections from those of other programs of your account, since Tailscale runs as your own account, as it does with userspace networking; only its other checks apply on the tailnet.`;

async function readTables(folder: string): Promise<readonly ConnectionRow[] | undefined> {
	const order = endianness();
	const tables = await Promise.all(
		['tcp', 'tcp6'].map((name) =>
			readFile(join(folder, name), 'utf8').then(
				(text) => parseConnectionTable(text, order),
				() => undefined
			)
		)
	);
	const read = tables.filter((rows) => rows !== undefined);
	return read.length === 0 ? undefined : read.flat();
}

function endpoint(address: string | undefined, port: number | undefined): Endpoint | undefined {
	const ip = parseIpAddress(address ?? '');
	const number = parsePortNumber(port ?? 0);
	return ip.ok && number.ok ? { address: ip.value, port: number.value } : undefined;
}

/** Why a connection is not served, from who made it, or undefined when it may be. */
async function checkAccount(
	socket: Socket,
	account: AccountId,
	tables: string
): Promise<TailnetRefusal | undefined> {
	const peer = endpoint(socket.remoteAddress, socket.remotePort);
	const listener = endpoint(socket.localAddress, socket.localPort);
	const rows = await readTables(tables);
	if (peer === undefined || listener === undefined || rows === undefined) return 'account-unknown';
	const owner = connectionOwner(rows, peer, listener);
	if (owner === undefined) return 'account-unknown';
	return owner === account ? undefined : 'wrong-account';
}

/**
 * The tailnet listener's server, not yet listening: the daemon listens on it.
 * Each request it lets through goes to the app with `context()`, the daemon's
 * context as `tailnetContextOf` changes it; while there is none, as when the
 * listener is closing and a connection opened before sends another request,
 * the request is refused as the tailnet's, never left to the app, which would
 * say it has no diff delver around it.
 */
export function tailnetServer(
	app: AppHandler,
	context: () => DaemonContext | undefined,
	options: TailnetOptions,
	daemon: { readonly clock: Clock; readonly log: DaemonLog }
): Server {
	const tables = options.connectionTables ?? '/proc/net';
	// Compressed here alone: on the machine nothing crosses a network (`compression.ts`).
	const compressed = compressAnswers(app);
	const checked = new WeakMap<Socket, Promise<TailnetRefusal | undefined>>();
	const notes = refusalNotes(daemon.clock);
	const settings = { name: options.name, ownAddresses: options.ownAddresses };

	const refuse = (req: IncomingMessage, res: ServerResponse, refusal: TailnetRefusal): void => {
		if (notes.due(refusal)) daemon.log(tailnetRefusalNote(refusal));
		const { title, message, onThisComputer } = describeTailnetRefusal(refusal);
		answerRefusal(req, res, tailnetRefusalStatus(refusal), {
			title,
			message,
			// Never the tailnet name, which a page that reached the listener by another name must not learn.
			hint: onThisComputer
				? { where: 'On this computer:', code: ON_THIS_COMPUTER }
				: { where: 'On the computer diff delver runs on:', code: TAILSCALE_COMMAND }
		});
	};

	const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
		setAlwaysHeaders(res);
		const serving = context();
		if (serving === undefined) {
			refuse(req, res, 'not-serving');
			return;
		}
		const socket = req.socket;
		let account = checked.get(socket);
		if (account === undefined) {
			account = checkAccount(socket, options.account, tables);
			checked.set(socket, account);
		}
		const byAccount = await account;
		if (byAccount !== undefined) {
			refuse(req, res, byAccount);
			return;
		}
		const decision = gateTailnetRequest(
			{
				method: req.method ?? 'GET',
				target: req.url ?? '/',
				host: header(req, 'host'),
				forwardedHost: header(req, 'x-forwarded-host'),
				forwardedFor: header(req, 'x-forwarded-for'),
				origin: header(req, 'origin')
			},
			settings
		);
		if (decision.kind === 'refuse') {
			refuse(req, res, decision.refusal);
			return;
		}
		// Credentials are never honoured here: every request has the same access.
		delete req.headers.authorization;
		delete req.headers.cookie;
		appWithContext(compressed, () => serving)(req, res, () => {
			res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
			res.end('Not found\n');
		});
	};

	return createServer((req, res) => {
		answer(req, res).catch((error: unknown) => {
			daemon.log(
				`diff delver could not answer a request on the tailnet: ${error instanceof Error ? error.message : String(error)}`
			);
			if (!res.headersSent) {
				res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
				res.end('diff delver failed to answer; try again.\n');
			}
		});
	});
}
