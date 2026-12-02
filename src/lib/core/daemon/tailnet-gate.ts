/**
 * Which requests the daemon's second listener serves, the one `tailscale serve`
 * passes requests from the person's tailnet to (DESIGN 9.2, "Who gets in").
 * Tailscale ends HTTPS with the machine's certificate and has decided who the
 * other device is; the tailnet's own rules decide who may reach the machine.
 * So a request that passes gets review access with no cookie and no entry
 * code, and the rules here make sure it really came through Tailscale from
 * another device, and from a page of diff delver's own:
 *
 * - `Host`, and `X-Forwarded-Host` when it is there, is exactly the machine's
 *   tailnet name with port 12321, as Tailscale sends it, so a page elsewhere
 *   cannot reach the listener through a name of its own;
 * - the last address in `X-Forwarded-For`, which Tailscale sets to where the
 *   request came from, is a tailnet address (`100.64.0.0/10` or
 *   `fd7a:115c:a1e0::/48` but not its 4via6 range, `fd7a:115c:a1e0:b1a::/64`)
 *   and not one of the machine's own: a program on the
 *   machine, an agent among them, reaching the tailnet address from the
 *   machine's own tailnet address, from 127.0.0.1 or from the local network
 *   would otherwise come in as another device. This is an allow-list: anything
 *   else, no header at all among it, is refused;
 * - every change has `Origin` exactly `https://<name>:12321`, since with no
 *   cookie the origin is all that stops another site's page making changes;
 * - `/mcp`, and what gives out an entry code, opens a window on the machine,
 *   stops the daemon or turns serving on the tailnet on or off, are refused:
 *   they belong to the machine.
 *
 * An entry code in the address, a token in `Authorization` and any cookie are
 * ignored: the listener takes them out before the app sees the request
 * (`tailnet-listener.ts`), so they are never honoured or exchanged there.
 *
 * Who made the connection, the account `tailscaled` runs as, is checked by the
 * listener from the system's tables of connections (`connection-table.ts`);
 * its refusals are described here with the others.
 */
import { TAILSCALE_COMMAND } from '../cli/command-line.ts';
import { STABLE_PORT } from './stable-port.ts';
import type { Clock } from '../clock.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import { timeBetween, type Timestamp } from '../timestamp.tiny.ts';
import { ipAddressBytes, parseIpAddress, type IpAddress } from './ip-address.tiny.ts';
import { isMcpTarget } from './request-gate.ts';
import type { TailnetName } from './tailnet-name.tiny.ts';
import { tailnetAddressOf, type TailnetAddress } from './tailnet-address.tiny.ts';

/** The parts of a request the tailnet's rules look at, as they came. */
export interface TailnetGateRequest {
	readonly method: string;
	/** The path and query, as in the request line. */
	readonly target: string;
	readonly host: string | undefined;
	readonly forwardedHost: string | undefined;
	readonly forwardedFor: string | undefined;
	readonly origin: string | undefined;
}

export interface TailnetGateSettings {
	/** The machine's name on the tailnet. */
	readonly name: TailnetName;
	/** The machine's own addresses on the tailnet, from which nothing is another device. */
	readonly ownAddresses: readonly IpAddress[];
}

/** Why a request on the tailnet is not served. */
export type TailnetRefusal =
	/** `Host` or `X-Forwarded-Host` is not the machine's tailnet name at port 12321. */
	| 'wrong-host'
	/** It did not come from another device of the tailnet, as far as Tailscale says. */
	| 'not-another-device'
	/** A change from another site's page, or with no `Origin`. */
	| 'wrong-origin'
	/** `/mcp`, an entry code, a window on the machine, stopping the daemon or the tailnet's own switch. */
	| 'machine-only'
	/** The connection was made by another account than Tailscale's. */
	| 'wrong-account'
	/** The system could not say which account made the connection. */
	| 'account-unknown'
	/** It came as the daemon was stopping serving on the tailnet, on a connection opened before. */
	| 'not-serving';

export type TailnetGateDecision =
	{ readonly kind: 'serve' } | { readonly kind: 'refuse'; readonly refusal: TailnetRefusal };

/** The address a person uses on the machine itself. */
export const ON_THIS_COMPUTER = `http://127.0.0.1:${String(STABLE_PORT)}`;

/** The one host a request on the tailnet may name. */
export function tailnetHost(name: TailnetName): string {
	return `${name}:${String(STABLE_PORT)}`;
}

/** The address of diff delver on the tailnet, and the one origin its pages there have. */
export function tailnetOrigin(name: TailnetName): TailnetAddress {
	return tailnetAddressOf(name);
}

/** Tailscale's IPv6 addresses for devices, `fd7a:115c:a1e0::/48`. */
const TAILNET_PREFIX = [0xfd, 0x7a, 0x11, 0x5c, 0xa1, 0xe0];

/**
 * Tailscale's 4via6 addresses, `fd7a:115c:a1e0:b1a::/64`, inside its own:
 * hosts behind a subnet router, which are not devices of the tailnet.
 */
const FOUR_VIA_SIX_PREFIX = [...TAILNET_PREFIX, 0x0b, 0x1a];

/**
 * Whether `address` is in the addresses Tailscale gives devices:
 * `100.64.0.0/10` and `fd7a:115c:a1e0::/48`, but not its 4via6 addresses,
 * `fd7a:115c:a1e0:b1a::/64`, of hosts behind a subnet router.
 */
export function isTailnetAddress(address: IpAddress): boolean {
	const bytes = ipAddressBytes(address);
	if (bytes.length === 4) return bytes[0] === 100 && ((bytes[1] ?? 0) & 0xc0) === 64;
	const startsWith = (prefix: readonly number[]): boolean =>
		prefix.every((byte, i) => bytes[i] === byte);
	return bytes.length === 16 && startsWith(TAILNET_PREFIX) && !startsWith(FOUR_VIA_SIX_PREFIX);
}

/** The last address of an `X-Forwarded-For` header, the one Tailscale wrote, if it is one. */
export function lastForwardedFor(header: string | undefined): IpAddress | undefined {
	if (header === undefined) return undefined;
	const last = header.split(',').pop()?.trim() ?? '';
	const address = parseIpAddress(last);
	return address.ok ? address.value : undefined;
}

/** Methods that only read; everything else is a change, as on the machine (`request-gate.ts`). */
const READING = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The paths that belong to the machine and are never served on the tailnet,
 * which are also the ids of their routes in the app (`src/routes/`): the
 * listener refuses them before the app sees the request, and the app's hook
 * refuses them again once its router has decided the route (`hooks.server.ts`).
 */
export const MACHINE_ONLY_ROUTES: ReadonlySet<string> = new Set([
	'/api/entry',
	'/api/review-window',
	'/api/daemon/stop',
	'/api/daemon/tailnet'
]);

/** How many times a path is read again for escapes within escapes before it is refused. */
const MOST_READINGS = 4;

/**
 * The path of `target` as the app's router reads it, and every path it might
 * be taken for: the request line joined to an address as the app joins it
 * (adapter-node's `base + url`), so dot segments are resolved and a backslash
 * is a slash as in any URL; then escapes read, a backslash taken as a slash
 * and repeated slashes taken as one, again until nothing changes, so that an
 * escaped dot segment or slash counts as one too. Undefined when it cannot be
 * read, or is still changing after `MOST_READINGS`.
 */
function plainPath(target: string): string | undefined {
	let path = target;
	for (let reading = 0; reading < MOST_READINGS; reading++) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(new URL(`http://x${path}`).pathname);
		} catch {
			return undefined;
		}
		const plain = `/${decoded
			.replaceAll('\\', '/')
			.split('/')
			.filter((part) => part !== '')
			.join('/')}`;
		if (plain === path) return plain;
		path = plain;
	}
	return undefined;
}

/**
 * Whether `target` is one of the machine's own paths, however it is spelled:
 * with escapes, dot segments, backslashes, trailing slashes or repeated
 * slashes, which the app might read as the same route. One that cannot be read
 * counts as one. This is the listener's early check; the app's hook checks the
 * route it decided on as well.
 */
export function isMachineOnly(target: string): boolean {
	if (isMcpTarget(target)) return true;
	const plain = plainPath(target);
	return (
		plain === undefined ||
		plain === '/mcp' ||
		plain.startsWith('/mcp/') ||
		MACHINE_ONLY_ROUTES.has(plain)
	);
}

/** What the listener does with a request that came through on a connection Tailscale made. */
export function gateTailnetRequest(
	request: TailnetGateRequest,
	settings: TailnetGateSettings
): TailnetGateDecision {
	const host = tailnetHost(settings.name);
	if (
		request.host?.toLowerCase() !== host ||
		(request.forwardedHost !== undefined && request.forwardedHost.toLowerCase() !== host)
	) {
		return { kind: 'refuse', refusal: 'wrong-host' };
	}
	const from = lastForwardedFor(request.forwardedFor);
	if (from === undefined || !isTailnetAddress(from) || settings.ownAddresses.includes(from)) {
		return { kind: 'refuse', refusal: 'not-another-device' };
	}
	if (isMachineOnly(request.target)) return { kind: 'refuse', refusal: 'machine-only' };
	if (
		!READING.has(request.method.toUpperCase()) &&
		request.origin !== tailnetOrigin(settings.name)
	) {
		return { kind: 'refuse', refusal: 'wrong-origin' };
	}
	return { kind: 'serve' };
}

/** The status a refusal on the tailnet is answered with. */
export function tailnetRefusalStatus(refusal: TailnetRefusal): 403 | 421 | 503 {
	switch (refusal) {
		case 'wrong-host':
			return 421;
		case 'not-serving':
			return 503;
		case 'not-another-device':
		case 'wrong-origin':
		case 'machine-only':
		case 'wrong-account':
		case 'account-unknown':
			return 403;
	}
}

/**
 * What a refused page says: what happened and what to do next, and, for a
 * request that came from the machine itself, the address to use there.
 */
export function describeTailnetRefusal(refusal: TailnetRefusal): {
	readonly title: ReviewerMessage;
	readonly message: ReviewerMessage;
	readonly onThisComputer: boolean;
} {
	switch (refusal) {
		case 'wrong-host':
			return {
				title: reviewerMessage('Open diff delver by its tailnet address'),
				message: reviewerMessage(
					`On your tailnet, diff delver answers only at the address its command prints, which starts with https:// and ends with :12321. Run ${TAILSCALE_COMMAND} on the computer it runs on to see it.`
				),
				onThisComputer: false
			};
		case 'not-another-device':
			return {
				title: reviewerMessage('Use diff delver’s own address on this computer'),
				message: reviewerMessage(
					'The tailnet address is for your other devices. On the computer diff delver runs on, open it at its own address instead.'
				),
				onThisComputer: true
			};
		case 'wrong-origin':
			return {
				title: reviewerMessage('This came from another page'),
				message: reviewerMessage(
					'diff delver only makes changes asked for from its own pages, so nothing was changed. Go back to diff delver’s page and try again there.'
				),
				onThisComputer: false
			};
		case 'machine-only':
			return {
				title: reviewerMessage('Only on the computer diff delver runs on'),
				message: reviewerMessage(
					'This is done only on the computer diff delver runs on, never from another device, so nothing was done.'
				),
				onThisComputer: false
			};
		case 'wrong-account':
		case 'account-unknown':
			return {
				title: reviewerMessage('This did not come through Tailscale'),
				message: reviewerMessage(
					'diff delver answers here only to Tailscale, passing on requests from your other devices. On this computer, open it at its own address instead.'
				),
				onThisComputer: true
			};
		case 'not-serving':
			return {
				title: reviewerMessage('diff delver is not on your tailnet now'),
				message: reviewerMessage(
					`diff delver has stopped serving on your tailnet. On the computer it runs on, run ${TAILSCALE_COMMAND} to see why, and diff-delver --tailscale to serve it there again.`
				),
				onThisComputer: false
			};
	}
}

/** What the daemon's log says of a kind of refusal, which it says at most every `TAILNET_REFUSAL_NOTED_EVERY_MS`. */
export function tailnetRefusalNote(refusal: TailnetRefusal): string {
	const why = ((): string => {
		switch (refusal) {
			case 'wrong-host':
				return 'it named another host than the machine’s tailnet name at port 12321';
			case 'not-another-device':
				return 'it did not come from another device of the tailnet';
			case 'wrong-origin':
				return 'it would change something and did not come from diff delver’s own page there';
			case 'machine-only':
				return 'it asked for something only done on this computer';
			case 'wrong-account':
				return 'its connection was made by another account than the one Tailscale runs as';
			case 'account-unknown':
				return 'the system could not say which account made its connection';
			case 'not-serving':
				return 'it came as diff delver was stopping serving there';
		}
	})();
	return `diff delver refused a request on the tailnet, since ${why}; more like it are not logged for a while.`;
}

/** The least time between two lines in the log about the same kind of refusal: ten minutes. */
export const TAILNET_REFUSAL_NOTED_EVERY_MS = 10 * 60 * 1000;

export interface RefusalNotes {
	/** Whether this kind of refusal is to be logged now; saying yes counts as logging it. */
	due(refusal: TailnetRefusal): boolean;
}

/** Which refusals to log, each kind at most once every `TAILNET_REFUSAL_NOTED_EVERY_MS` by `clock`. */
export function refusalNotes(clock: Clock): RefusalNotes {
	const last = new Map<TailnetRefusal, Timestamp>();
	return {
		due(refusal) {
			const now = clock.now();
			const before = last.get(refusal);
			if (before !== undefined && timeBetween(before, now) < TAILNET_REFUSAL_NOTED_EVERY_MS) {
				return false;
			}
			last.set(refusal, now);
			return true;
		}
	};
}
