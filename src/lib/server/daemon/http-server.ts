/**
 * The daemon's HTTP server: every request passes the gate (`#lib/core/daemon/
 * request-gate.ts`) before the app sees it. A refused page says in plain words
 * how to open diff delver; a refused API call answers with the same message as
 * JSON.
 *
 * It hands `/mcp` to the MCP server (`#lib/server/mcp/`) instead of the app.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { ApiErrorBody } from '#lib/api/schemas.ts';
import {
	describeRefusal,
	gateRequest,
	isMcpTarget,
	refusalStatus,
	type GateSettings,
	type Refusal
} from '#lib/core/daemon/request-gate.ts';
import type { ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { AppHandler } from './app-handler.ts';
import type { DaemonLog } from './daemon-log.ts';

/** Headers on every answer: an entry code never leaves in a Referer, and no other site may frame or read the pages. */
const ALWAYS = {
	'referrer-policy': 'no-referrer',
	'x-content-type-options': 'nosniff',
	'x-frame-options': 'DENY',
	'cross-origin-opener-policy': 'same-origin',
	'cross-origin-resource-policy': 'same-origin'
} as const;

const REFUSAL_POLICY =
	"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function escapeHtml(text: string): string {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}

/** What a refused page or API call says, and the one thing to type, with where. */
export interface RefusalWords {
	readonly title: ReviewerMessage;
	readonly message: ReviewerMessage;
	readonly hint: { readonly where: string; readonly code: string };
}

/** The hint on a refusal from the listener on the machine. */
const IN_A_TERMINAL = { where: 'In a terminal, in your repository:', code: 'diff-delver' } as const;

/** A whole page, with its own styles, since a refused browser gets none of the app's files. */
export function refusalPage(words: RefusalWords): string {
	const { title, message, hint } = words;
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>diff delver: ${escapeHtml(title)}</title>
<style>
body { font-family: system-ui, sans-serif; line-height: 1.5; max-width: 36rem; margin: 0 auto; padding: 3rem 1.5rem; }
code { font-family: ui-monospace, monospace; }
</style>
</head>
<body>
<main>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(message)}</p>
<p>${escapeHtml(hint.where)} <code>${escapeHtml(hint.code)}</code></p>
</main>
</body>
</html>
`;
}

export function header(req: IncomingMessage, name: string): string | undefined {
	const value = req.headers[name];
	return Array.isArray(value) ? value[0] : value;
}

const CONTINUE_ENTRY = "location.replace(document.querySelector('a').href)";
const ENTRY_POLICY = `${REFUSAL_POLICY}; script-src 'sha256-${createHash('sha256').update(CONTINUE_ENTRY).digest('base64')}'`;

/**
 * A cross-site redirect remains cross-site all the way to its destination,
 * which means even a just-set Strict cookie stays off the last request.
 * Commit a same-origin document first, then replace it with the clean URL.
 */
function enter(
	req: IncomingMessage,
	res: ServerResponse,
	location: string,
	setCookie: string | undefined
): void {
	const headers = {
		...(setCookie === undefined ? {} : { 'set-cookie': setCookie }),
		'cache-control': 'no-store'
	};
	const site = header(req, 'sec-fetch-site');
	const crossSiteDocument =
		site === 'cross-site' &&
		header(req, 'sec-fetch-mode') === 'navigate' &&
		header(req, 'sec-fetch-dest') === 'document';
	const unlabelledDocument =
		site === undefined && header(req, 'accept')?.includes('text/html') === true;
	if (req.method === 'GET' && (crossSiteDocument || unlabelledDocument)) {
		res.writeHead(200, {
			...headers,
			'content-type': 'text/html; charset=utf-8',
			'content-security-policy': ENTRY_POLICY
		});
		res.end(
			`<!doctype html><html lang="en"><meta charset="utf-8"><title>Opening diff delver</title><a href="${escapeHtml(location)}">Continue to diff delver</a><script>${CONTINUE_ENTRY}</script></html>`
		);
		return;
	}
	res.writeHead(303, { ...headers, location });
	res.end();
}

/** Answers a refused request: JSON for the API and MCP, a page for anything else. */
export function answerRefusal(
	req: IncomingMessage,
	res: ServerResponse,
	status: number,
	words: RefusalWords
): void {
	const api = (req.url ?? '').startsWith('/api/') || isMcpTarget(req.url ?? '');
	if (api) {
		const body: ApiErrorBody = { error: { kind: 'Refused', message: words.message } };
		res.writeHead(status, { 'content-type': 'application/json' });
		res.end(JSON.stringify(body));
		return;
	}
	res.writeHead(status, {
		'content-type': 'text/html; charset=utf-8',
		'cache-control': 'no-store',
		// The page is whole in itself: its own styles, nothing else.
		'content-security-policy': REFUSAL_POLICY
	});
	res.end(refusalPage(words));
}

function refuse(req: IncomingMessage, res: ServerResponse, refusal: Refusal): void {
	answerRefusal(req, res, refusalStatus(refusal), {
		...describeRefusal(refusal),
		hint: IN_A_TERMINAL
	});
}

/** Sets the headers every answer of the daemon carries, on either listener. */
export function setAlwaysHeaders(res: ServerResponse): void {
	for (const [name, value] of Object.entries(ALWAYS)) res.setHeader(name, value);
}

/** What answers requests to `/mcp` that the gate let in. */
export type McpHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export function daemonServer(
	app: AppHandler,
	settings: () => GateSettings | undefined,
	log: DaemonLog,
	mcp?: McpHandler
): Server {
	return createServer((req, res) => {
		setAlwaysHeaders(res);
		const gate = settings();
		if (gate === undefined) {
			res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
			res.end('diff delver is starting. Reload in a moment.\n');
			return;
		}
		const decision = gateRequest(
			{
				method: req.method ?? 'GET',
				target: req.url ?? '/',
				host: header(req, 'host'),
				origin: header(req, 'origin'),
				cookie: header(req, 'cookie'),
				authorization: header(req, 'authorization')
			},
			gate
		);
		switch (decision.kind) {
			case 'serve':
				if (mcp !== undefined && isMcpTarget(req.url ?? '/')) {
					mcp(req, res).catch((error: unknown) => {
						log(
							`diff delver could not answer an MCP request: ${error instanceof Error ? error.message : String(error)}`
						);
						if (!res.headersSent) {
							res.writeHead(500, { 'content-type': 'application/json' });
							res.end(
								JSON.stringify({
									jsonrpc: '2.0',
									error: { code: -32603, message: 'diff delver failed to answer; try again.' },
									id: null
								})
							);
						}
					});
					return;
				}
				app(req, res, () => {
					res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
					res.end('Not found\n');
				});
				return;
			case 'enter':
				enter(req, res, decision.location, decision.setCookie);
				return;
			case 'refuse':
				refuse(req, res, decision.refusal);
				return;
		}
	});
}
