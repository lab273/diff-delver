/**
 * What diff delver reads from Tailscale, and what it says about it, for serving
 * the website on the person's tailnet (DESIGN 9.2). Pure: the daemon runs the
 * `tailscale` command and reads its JSON with Zod at the edge
 * (`#lib/server/tailscale/`), and hands what it read here.
 *
 * - `tailscale status --json` says whether Tailscale runs and is signed in
 *   (`BackendState`), the machine's name on the tailnet (`Self.DNSName`, with a
 *   trailing dot), its own addresses (`Self.TailscaleIPs`) and the names the
 *   tailnet can have certificates for (`CertDomains`), which is none while HTTPS
 *   certificates are turned off (`factsOfStatus`).
 * - `tailscale serve status --json` says what is served, in the background and
 *   by each foreground `serve` (`Foreground`); whether port 12321 is served,
 *   and by a listener of ours, is `whoServes`.
 * - Whether this account may change Tailscale's settings has no question of its
 *   own: a `serve` that may not is refused with "access denied", which
 *   `serveProblemOf` reads.
 */
import type { AccountId } from '../account-id.tiny.ts';
import type { Platform } from '../data-directory.ts';
import { parseIpAddress, type IpAddress } from '../daemon/ip-address.tiny.ts';
import { STABLE_PORT } from '../daemon/stable-port.ts';
import { parseTailnetName, type TailnetName } from '../daemon/tailnet-name.tiny.ts';
import type { PortNumber } from '../port-number.tiny.ts';
import type { ProcessId } from '../process-id.tiny.ts';
import { firstWords, type TailscaleWords } from './tailscale-words.tiny.ts';
import { err, ok, type Result } from '../result.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';

/** What `tailscale status --json` says, as the edge read it. */
export interface TailscaleStatus {
	/** `Running` once signed in and connected; `NeedsLogin`, `Stopped` and others otherwise. */
	readonly backendState: string;
	/** The machine's name on the tailnet, with Tailscale's trailing dot. */
	readonly dnsName: string | undefined;
	/** The machine's own addresses on the tailnet. */
	readonly addresses: readonly string[];
	/** The names the tailnet can have certificates for: none while HTTPS certificates are off. */
	readonly certDomains: readonly string[];
}

/** What serving on the tailnet needs to know of the machine there. */
export interface TailnetFacts {
	readonly name: TailnetName;
	readonly ownAddresses: readonly IpAddress[];
}

/** Why diff delver cannot serve on the tailnet: each with the one thing to do. */
export type TailscaleProblem =
	/** Serving on the tailnet is offered on Linux and macOS. */
	| { readonly kind: 'not-offered'; readonly platform: Platform }
	/** Only the daemon of the default instance, the machine's default data folder, may serve there (DESIGN 3.3). */
	| { readonly kind: 'not-default-folder' }
	/** There is no `tailscale` command. */
	| { readonly kind: 'not-installed' }
	/** Tailscale is not running, or is stopped. */
	| { readonly kind: 'not-running' }
	/** This machine is not signed in to a tailnet. */
	| { readonly kind: 'signed-out' }
	/** The tailnet has HTTPS certificates turned off. */
	| { readonly kind: 'no-certificates' }
	/** This account may not change Tailscale's settings without sudo. */
	| { readonly kind: 'no-operator' }
	/** Port 12321 on the tailnet is served by something not this data folder's diff delver. */
	| { readonly kind: 'port-taken' }
	/** No `tailscaled` process could be seen, or more than one account runs one. */
	| { readonly kind: 'account-unknown' }
	/** The daemon could not listen for Tailscale on 127.0.0.1, for why the system gave. */
	| { readonly kind: 'listener'; readonly detail: TailscaleWords }
	/** Serve is not enabled on the tailnet; Tailscale gives the `link` where it is turned on. */
	| { readonly kind: 'serve-not-enabled'; readonly link: TailscaleWords | undefined }
	/** A `tailscale serve` an earlier diff delver left behind, process `pid`, would not end. */
	| { readonly kind: 'left-behind'; readonly pid: ProcessId }
	/** It was turned off, or the daemon began to stop, while it was starting to serve. */
	| { readonly kind: 'interrupted' }
	/** Tailscale did not answer one of diff delver's questions within `seconds`. */
	| { readonly kind: 'no-answer'; readonly seconds: number }
	/** Tailscale's answer lacked `what`, or could not be read. */
	| { readonly kind: 'unreadable'; readonly what: TailscaleAnswerPart }
	/** Tailscale said something else, in its own words. */
	| { readonly kind: 'failed'; readonly detail: TailscaleWords };

/** What of Tailscale's answers diff delver reads, in words. */
export type TailscaleAnswerPart =
	'this computer’s name on the tailnet' | 'what it serves' | 'what it says of itself';

/** The port diff delver is served at on the tailnet: the default data folder's, 12321. */
export const SERVED_PORT: PortNumber = STABLE_PORT;

/** Whether serving on the tailnet is offered on `platform` yet: Linux and macOS. */
export function tailscaleOfferedOn(platform: Platform): boolean {
	return platform === 'linux' || platform === 'darwin';
}

/** The machine's name and addresses on the tailnet, or why it cannot be served there. */
export function factsOfStatus(status: TailscaleStatus): Result<TailnetFacts, TailscaleProblem> {
	if (status.backendState === 'NeedsLogin' || status.backendState === 'NeedsMachineAuth') {
		return err({ kind: 'signed-out' });
	}
	if (status.backendState !== 'Running') return err({ kind: 'not-running' });
	const name = parseTailnetName(status.dnsName ?? '');
	if (!name.ok) {
		return err({ kind: 'unreadable', what: 'this computer’s name on the tailnet' });
	}
	const certified = status.certDomains.some(
		(domain) => domain.toLowerCase().replace(/\.$/, '') === name.value
	);
	if (!certified) return err({ kind: 'no-certificates' });
	const ownAddresses = status.addresses.flatMap((text) => {
		const address = parseIpAddress(text);
		return address.ok ? [address.value] : [];
	});
	return ok({ name: name.value, ownAddresses });
}

/**
 * One port served on the tailnet by one serve configuration, the background's or
 * a foreground `serve`'s, with where each of its handlers passes requests: an
 * address, or `undefined` for a handler that does anything else.
 */
export interface ServedPort {
	readonly port: PortNumber;
	readonly proxies: readonly (string | undefined)[];
}

/** Who serves port 12321 on the tailnet. */
export type PortServer =
	| { readonly kind: 'nobody' }
	/** Only `tailscale serve`, passing requests to the listener given, one of ours. */
	| { readonly kind: 'ours'; readonly listener: PortNumber }
	| { readonly kind: 'other' };

/** Where a `serve` of ours passes requests: the tailnet listener on 127.0.0.1. */
export function listenerAddress(listener: PortNumber): string {
	return `http://127.0.0.1:${String(listener)}`;
}

/**
 * Who serves port 12321, from what `tailscale serve status --json` says: nobody,
 * a listener of ours among `listeners` (one an earlier daemon of this data folder
 * recorded), or anything else, which counts as another's.
 */
export function whoServes(
	served: readonly ServedPort[],
	listeners: readonly PortNumber[]
): PortServer {
	const proxies = served.filter((entry) => entry.port === SERVED_PORT).flatMap((e) => e.proxies);
	if (proxies.length === 0) return { kind: 'nobody' };
	const ours = listeners.find((listener) =>
		proxies.every((proxy) => proxy === listenerAddress(listener))
	);
	return ours === undefined ? { kind: 'other' } : { kind: 'ours', listener: ours };
}

/** Whether anything serves port 12321 passing requests to `listener`, alone or beside others. */
export function servesListener(served: readonly ServedPort[], listener: PortNumber): boolean {
	return served.some(
		(entry) => entry.port === SERVED_PORT && entry.proxies.includes(listenerAddress(listener))
	);
}

/** The arguments that serve the tailnet listener at port 12321, in the foreground, never through Funnel. */
export function serveArguments(listener: PortNumber): readonly string[] {
	return ['serve', `--https=${String(SERVED_PORT)}`, listenerAddress(listener)];
}

/** The arguments that have Tailscale stop serving port 12321. */
export const SERVE_OFF_ARGUMENTS: readonly string[] = [
	'serve',
	`--https=${String(SERVED_PORT)}`,
	'off'
];

/**
 * Whether a process's arguments, as `/proc/<pid>/cmdline` gives them, are those
 * of a `tailscale serve` of port 12321 passing requests to `listener`: what a
 * killed daemon left behind, and nothing else, is stopped.
 */
export function isServeOf(args: readonly string[], listener: PortNumber): boolean {
	const wanted = serveArguments(listener);
	const at = args.indexOf('serve');
	return at >= 0 && wanted.slice(1).every((arg) => args.slice(at + 1).includes(arg));
}

/**
 * Whether `tailscale serve` said that Serve is not enabled on the tailnet,
 * which it says, with a link to turn it on, before it waits for that.
 */
export function serveNotEnabledIn(printed: string): TailscaleProblem | undefined {
	if (!/serve is not enabled on your tailnet/i.test(printed)) return undefined;
	const link = /https:\/\/\S+/.exec(printed)?.[0];
	return { kind: 'serve-not-enabled', link: link === undefined ? undefined : firstWords(link) };
}

/** Why a `tailscale serve` failed, from what it said. */
export function serveProblemOf(said: string): TailscaleProblem {
	if (/access denied/i.test(said)) return { kind: 'no-operator' };
	// As the command says when there is no tailscaled to ask.
	if (/failed to connect to local tailscaled/i.test(said)) return { kind: 'not-running' };
	const notEnabled = serveNotEnabledIn(said);
	if (notEnabled !== undefined) return notEnabled;
	return { kind: 'failed', detail: firstWords(said) };
}

/** A process by its name and the account that owns it. */
export interface NamedProcess {
	readonly name: string;
	readonly owner: AccountId;
}

/**
 * The account `tailscaled` runs as, from the machine's processes: the one owner
 * of every process named `tailscaled`, or undefined when there is none, or two.
 */
export function tailscaledAccountOf(processes: readonly NamedProcess[]): AccountId | undefined {
	const owners = new Set(processes.filter((p) => p.name === 'tailscaled').map((p) => p.owner));
	if (owners.size !== 1) return undefined;
	const [owner] = owners;
	return owner;
}

function platformName(platform: Platform): string {
	switch (platform) {
		case 'darwin':
			return 'macOS';
		case 'win32':
			return 'Windows';
		case 'aix':
		case 'android':
		case 'cygwin':
		case 'freebsd':
		case 'haiku':
		case 'linux':
		case 'netbsd':
		case 'openbsd':
		case 'sunos':
			return platform;
	}
}

/** What is missing, and the one thing to do about it. */
export function describeTailscaleProblem(
	problem: TailscaleProblem,
	platform?: Platform
): ReviewerMessage {
	switch (problem.kind) {
		case 'not-offered':
			return reviewerMessage(
				`Serving on your tailnet is not offered on ${platformName(problem.platform)} yet, only on Linux and macOS.`
			);
		case 'not-default-folder':
			return reviewerMessage(
				'Only diff delver’s default instance can be served on your tailnet, at the one address there, and this command uses another instance or data folder. Run it with --instance default, or without --instance and --data-directory and with DIFF_DELVER_INSTANCE and DIFF_DELVER_DATA_DIRECTORY not set.'
			);
		case 'not-installed':
			return reviewerMessage(
				'diff delver cannot find the tailscale command on this computer. Install Tailscale from https://tailscale.com/download and sign in.'
			);
		case 'not-running':
			if (platform === 'darwin')
				return reviewerMessage(
					'Tailscale is not running on this computer. Open the Tailscale app and connect.'
				);
			return reviewerMessage(
				'Tailscale is not running on this computer. Start it with tailscale up.'
			);
		case 'signed-out':
			if (platform === 'darwin')
				return reviewerMessage(
					'This computer is not signed in to a tailnet. Open the Tailscale app and sign in.'
				);
			return reviewerMessage(
				'This computer is not signed in to a tailnet. Sign in with tailscale up.'
			);
		case 'no-certificates':
			return reviewerMessage(
				'Your tailnet has HTTPS certificates turned off, and diff delver’s address there needs one. Turn on HTTPS Certificates on the DNS page of Tailscale’s admin console, https://login.tailscale.com/admin/dns. As Tailscale says there, the names of your computers on the tailnet are then published in the public log of certificates.'
			);
		case 'no-operator':
			if (platform === 'darwin')
				return reviewerMessage(
					'Tailscale denied permission to serve on this Mac. Open Tailscale and check that you are signed in with permission to use Serve.'
				);
			return reviewerMessage(
				'Your account may not change Tailscale’s settings without sudo. Allow it once with sudo tailscale set --operator=$USER (diff delver never runs sudo itself).'
			);
		case 'port-taken':
			return reviewerMessage(
				`Something else already serves port ${String(SERVED_PORT)} on your tailnet. See what with tailscale serve status, and stop it.`
			);
		case 'account-unknown':
			if (platform === 'darwin')
				return reviewerMessage(
					'diff delver cannot identify the account running Tailscale on this Mac. Check that only one Tailscale installation is running and that its network extension is enabled.'
				);
			return reviewerMessage(
				'diff delver cannot tell which account Tailscale’s service, tailscaled, runs as on this computer: it found no tailscaled process it could see, or found tailscaled run by more than one account. Without it, diff delver cannot tell Tailscale’s requests from those of other programs. Check that tailscaled runs once, as one account, and that this account may see the system’s processes.'
			);
		case 'listener':
			return reviewerMessage(
				`diff delver could not listen for Tailscale on this computer’s own address, 127.0.0.1 (${problem.detail}). Check that nothing such as a firewall rule blocks programs from listening there.`
			);
		case 'serve-not-enabled':
			return reviewerMessage(
				problem.link === undefined
					? 'Serve is not enabled on your tailnet. Run tailscale serve once yourself, and turn it on where Tailscale says.'
					: `Serve is not enabled on your tailnet. Turn it on at ${problem.link}, as Tailscale asks.`
			);
		case 'left-behind':
			return reviewerMessage(
				`A tailscale serve an earlier diff delver left behind, process ${String(problem.pid)}, would not stop. End that process, or run tailscale serve --https=${String(SERVED_PORT)} off.`
			);
		case 'interrupted':
			return reviewerMessage(
				'diff delver was turned off for your tailnet, or began to stop, while it was starting to serve there.'
			);
		case 'no-answer':
			return reviewerMessage(
				`Tailscale did not answer within ${String(problem.seconds)} seconds. Check that it is working, with tailscale status.`
			);
		case 'unreadable':
			return reviewerMessage(
				`diff delver could not read ${problem.what} from what Tailscale said. Check what tailscale status says, and that Tailscale is up to date.`
			);
		case 'failed':
			return reviewerMessage(
				`Tailscale could not serve diff delver on your tailnet: ${problem.detail}. Check what tailscale status says.`
			);
	}
}
