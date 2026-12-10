/**
 * Which requests the daemon serves on the machine (DESIGN 9). The daemon
 * listens on 127.0.0.1, and anyone who can reach its port gets in, with no
 * code, token or cookie: whoever reaches it is the one reviewer diff delver
 * has. Two checks keep other web pages, open in the person's browser, out:
 *
 * - its `Host` names the machine itself (`127.0.0.1`, `localhost` or `[::1]`,
 *   at any port, so a forwarded port works), so a web page whose own name was
 *   pointed at 127.0.0.1 cannot read the answers;
 * - when it changes anything, its `Origin` is the address the request came to,
 *   so another site's page cannot make the browser act. A browser sends
 *   `Origin` with every such request. A program that brings the command's
 *   bearer token, which a page cannot send, need not.
 *
 * MCP (`/mcp`, DESIGN 3) is for programs only: the stdio shim and clients that
 * speak HTTP MCP. It is served only with its own bearer token, so no page the
 * person's browser visits can reach it. What only the command may do, stopping
 * the daemon and turning the tailnet on or off, its routes check for the
 * command's bearer token themselves (`isCommand` in `context.ts`).
 */
import { isToken, type DaemonToken } from '../daemon-token.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';

/** The parts of a request the gate looks at, as they came. */
export interface GateRequest {
	readonly method: string;
	/** The path and query, as in the request line: `/diffs/r_1?review=2`. */
	readonly target: string;
	readonly host: string | undefined;
	readonly origin: string | undefined;
	readonly authorization: string | undefined;
}

export interface GateSettings {
	/** The command's bearer token. */
	readonly token: DaemonToken;
	/** The bearer token `/mcp` requires. */
	readonly mcpToken: DaemonToken;
}

/** Why a request is not served. */
export type Refusal =
	/** `Host` is not the machine's own: a web page reaching it under another name. */
	| 'wrong-host'
	/** It would change something, and came from another page or none. */
	| 'wrong-origin'
	/** `/mcp` without its token: not diff delver's MCP server. */
	| 'no-token'
	/** A bearer token that is not this daemon's: a program holding one from an earlier run. */
	| 'wrong-token';

export type GateDecision =
	{ readonly kind: 'serve' } | { readonly kind: 'refuse'; readonly refusal: Refusal };

/** The path MCP is served at. */
export const MCP_PATH = '/mcp';

/** Whether a request's target is the MCP endpoint, with or without a query. */
export function isMcpTarget(target: string): boolean {
	return (target.split('?', 1)[0] ?? '') === MCP_PATH;
}

/** The names of the machine itself that the daemon answers to, at any port. */
const OWN_HOSTNAMES: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Whether `host`, lower-cased, is one of the machine's own names, with a port or none. */
export function isOwnHost(host: string): boolean {
	const port = /:([0-9]{1,5})$/.exec(host);
	const name = port === null ? host : host.slice(0, port.index);
	if (port !== null && Number(port[1]) > 65_535) return false;
	return OWN_HOSTNAMES.has(name);
}

/** Methods that only read. Everything else must come from the daemon's own pages. */
const READING = new Set(['GET', 'HEAD', 'OPTIONS']);

/** What the daemon does with a request. */
export function gateRequest(request: GateRequest, settings: GateSettings): GateDecision {
	const host = request.host?.toLowerCase();
	if (host === undefined || !isOwnHost(host)) return { kind: 'refuse', refusal: 'wrong-host' };
	const reading = READING.has(request.method.toUpperCase());
	const fromOwnPage = request.origin === `http://${host}`;

	const bearer = /^Bearer (.+)$/.exec(request.authorization ?? '')?.[1];
	if (bearer !== undefined) {
		if (!isToken(isMcpTarget(request.target) ? settings.mcpToken : settings.token, bearer))
			return { kind: 'refuse', refusal: 'wrong-token' };
		// A program sending the token itself is not acting for a page; a page cannot
		// send this header to another origin without the token, which it lacks.
		if (!reading && request.origin !== undefined && !fromOwnPage) {
			return { kind: 'refuse', refusal: 'wrong-origin' };
		}
		return { kind: 'serve' };
	}

	// MCP is served only to programs that bring its token themselves.
	if (isMcpTarget(request.target)) return { kind: 'refuse', refusal: 'no-token' };
	if (!reading && !fromOwnPage) return { kind: 'refuse', refusal: 'wrong-origin' };
	return { kind: 'serve' };
}

/** The status a refusal is answered with. */
export function refusalStatus(refusal: Refusal): 403 | 421 {
	switch (refusal) {
		case 'wrong-host':
			return 421;
		case 'wrong-origin':
		case 'no-token':
		case 'wrong-token':
			return 403;
	}
}

/** What a refused page says: what happened and what to do next. */
export function describeRefusal(refusal: Refusal): {
	readonly title: ReviewerMessage;
	readonly message: ReviewerMessage;
} {
	switch (refusal) {
		case 'wrong-host':
			return {
				title: reviewerMessage('Open diff delver by its own address'),
				message: reviewerMessage(
					'diff delver answers only at this computer’s own address, such as the one it prints, which starts with http://127.0.0.1. Run diff-delver in a terminal, in your repository, and it opens the right page for you.'
				)
			};
		case 'wrong-origin':
			return {
				title: reviewerMessage('This came from another page'),
				message: reviewerMessage(
					'diff delver only makes changes asked for from its own pages, so nothing was changed. Go back to diff delver’s page and try again there.'
				)
			};
		case 'no-token':
			return {
				title: reviewerMessage('This address is for coding agents'),
				message: reviewerMessage(
					'Only diff delver’s own MCP server, diff-delver mcp, can use this address. Run diff-delver setup in a terminal to give it to your coding agents.'
				)
			};
		case 'wrong-token':
			return {
				title: reviewerMessage('This is from an earlier run of diff delver'),
				message: reviewerMessage(
					'This request carried a key from an earlier run of diff delver, which has stopped since. Run the command again: it finds diff delver as it runs now.'
				)
			};
	}
}
