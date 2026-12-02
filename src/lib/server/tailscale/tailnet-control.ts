/**
 * The daemon's side of serving on the person's tailnet (DESIGN 9.2): turning
 * it on and off for the command, serving at every start while it is on, and
 * trying again every minute while it cannot.
 *
 * To serve, it asks Tailscale what it needs (`tailscale-command.ts`): the
 * machine's name and addresses, with whether it runs, is signed in and has
 * HTTPS certificates; who serves port 12321 already; and the account
 * `tailscaled` runs as (`processes.ts`). Then it opens the daemon's tailnet
 * listener (`tailnet-listener.ts`) and runs `tailscale serve --https=12321
 * http://127.0.0.1:<its port>` in the foreground as its child, whose refusal
 * says whether this account may change Tailscale's settings. Every failure is
 * a `TailscaleProblem`, said with the one thing to do.
 *
 * Only the daemon of the machine's default data folder serves there, since
 * only it keeps the same address, and only on Linux so far; any other turns
 * nothing on and says why.
 *
 * What it remembers is in the data folder (`tailnet-file.ts`): whether it is
 * on, written only once it serves, so a check that fails remembers nothing;
 * and the process id of its `serve` and its listener's port, so the next
 * daemon, if this one is killed, finds the port served at the recorded
 * listener and stops that `serve` (when it is still one, by its arguments)
 * or has Tailscale stop serving the port, and serves it itself. Anything else
 * serving the port is another's, and is left alone.
 *
 * A `serve` that ends while it is on, or a start that fails, leaves the daemon
 * serving on the machine as usual; it says why in its log and tries again once
 * `TAILNET_RETRY_EVERY_MS` has passed by its clock, from the daemon's own
 * repeating check, reading the machine's name again, since it can change.
 * Changes are made one at a time.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { AccountId } from '#lib/core/account-id.tiny.ts';
import type { Clock } from '#lib/core/clock.ts';
import type { Platform } from '#lib/core/data-directory.ts';
import { tailnetOrigin } from '#lib/core/daemon/tailnet-gate.ts';
import type { TailnetAddress } from '#lib/core/daemon/tailnet-address.tiny.ts';
import {
	MACHINE_TAILSCALE,
	type TailscaleCommand
} from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { firstWords, type TailscaleWords } from '#lib/core/tailscale/tailscale-words.tiny.ts';
import type { PortNumber } from '#lib/core/port-number.tiny.ts';
import type { ProcessId } from '#lib/core/process-id.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import {
	describeNotServing,
	TAILNET_RETRY_EVERY_MS,
	type TailnetChange,
	type TailnetState
} from '#lib/core/tailscale/tailnet-state.ts';
import {
	describeTailscaleProblem,
	isServeOf,
	tailscaleOfferedOn,
	whoServes,
	type TailscaleProblem
} from '#lib/core/tailscale/tailscale.ts';
import { timeBetween, type Timestamp } from '#lib/core/timestamp.tiny.ts';
import type { DaemonLog } from '../daemon/daemon-log.ts';
import type { TailnetListenerUnavailable, TailnetOptions } from '../daemon/tailnet-listener.ts';
import { findTailscaledAccount, processArguments, processGone } from './processes.ts';
import {
	readServed,
	readTailnetFacts,
	serveOff,
	startServe,
	type ServeProcess
} from './tailscale-command.ts';
import { readTailnetRecord, writeTailnetRecord, type RecordedServe } from './tailnet-file.ts';

/** How the daemon reaches Tailscale. The command gives none of these; tests give a stand-in's. */
export interface TailscaleOptions {
	/** The `tailscale` command: `tailscale` on `PATH` by default. */
	readonly command?: TailscaleCommand;
	/** The account `tailscaled` runs as: found from the machine's processes by default. */
	readonly account?: AccountId;
	/** Where the system's tables of connections are, for the listener: `/proc/net` by default. */
	readonly connectionTables?: AbsolutePath;
	/** The system the daemon runs on: this one by default. */
	readonly platform?: Platform;
}

/** The tailnet as a daemon's routes see it. */
export interface TailnetAccess {
	/** Where diff delver is on the tailnet now. */
	state(): TailnetState;
	/** Turns it on, when it can serve there now, and serves; what became of it. */
	turnOn(): Promise<TailnetChange>;
	/** Turns it off, and stops serving there, at once. */
	turnOff(): Promise<TailnetChange>;
}

export interface TailnetControl extends TailnetAccess {
	/** Serves when it was left on; for a daemon that has just started. */
	resume(): Promise<void>;
	/** Tries again, while it is on and not serving, once a minute has passed since it last tried. */
	tryAgainIfDue(): void;
	/** Stops its `serve` and waits until it has ended, for a daemon that stops. */
	stop(): Promise<void>;
	/** Settles once nothing it was doing is still under way. */
	settled(): Promise<void>;
}

export interface TailnetControlOptions {
	readonly dataDirectory: AbsolutePath;
	/** Whether this is the daemon of the machine's default data folder. */
	readonly defaultFolder: boolean;
	readonly tailscale: TailscaleOptions;
	readonly clock: Clock;
	readonly log: DaemonLog;
	/** Opens the daemon's tailnet listener, or again with new settings; its port. */
	readonly listen: (
		options: TailnetOptions
	) => Promise<Result<PortNumber, TailnetListenerUnavailable>>;
	/** Closes the tailnet listener. */
	readonly stopListening: () => Promise<void>;
}

/** How long a `serve` an earlier daemon left behind has to end once asked, before it is made to. */
const LEFT_SERVE_STOPS_WITHIN_MS = 5_000;

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function endProcess(pid: ProcessId): Promise<boolean> {
	for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
		try {
			process.kill(pid, signal);
		} catch {
			return true;
		}
		const until = Date.now() + LEFT_SERVE_STOPS_WITHIN_MS;
		while (Date.now() < until) {
			if (await processGone(pid)) return true;
			await wait(50);
		}
	}
	return processGone(pid);
}

interface Serving {
	readonly serve: ServeProcess;
	readonly address: TailnetAddress;
	readonly listener: PortNumber;
}

export async function tailnetControl(options: TailnetControlOptions): Promise<TailnetControl> {
	const { clock, log, dataDirectory } = options;
	const command = options.tailscale.command ?? MACHINE_TAILSCALE;
	const platform = options.tailscale.platform ?? process.platform;
	const notHere: TailscaleProblem | undefined = !tailscaleOfferedOn(platform)
		? { kind: 'not-offered', platform }
		: options.defaultFolder
			? undefined
			: { kind: 'not-default-folder' };
	const read = await readTailnetRecord(dataDirectory);
	if (read.unreadable !== undefined) {
		log(
			`diff delver could not read what it remembers of your tailnet (${read.unreadable}), so it is not on your tailnet until diff-delver --tailscale turns it on again.`
		);
	}
	let on = read.record.on && notHere === undefined;
	// A serve an earlier daemon of this data folder recorded, which may be running still.
	let recorded: RecordedServe | undefined = read.record.serve;
	let serving: Serving | undefined;
	let state: TailnetState = on ? { kind: 'starting' } : { kind: 'off' };
	let lastTry: Timestamp | undefined;
	// The reason the log last gave for not serving, so it says each reason once, not every minute.
	let saidWhy: ReviewerMessage | undefined;
	let stopping = false;
	let trying = false;
	let queue: Promise<unknown> = Promise.resolve();
	const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
		const next = queue.then(work);
		queue = next.catch(() => undefined);
		return next;
	};

	const remember = async (): Promise<void> => {
		const serve =
			serving === undefined ? undefined : { pid: serving.serve.pid, listener: serving.listener };
		try {
			await writeTailnetRecord(dataDirectory, { on, serve });
			recorded = serve;
		} catch (error) {
			log(
				`diff delver could not write what it remembers of your tailnet in ${dataDirectory} (${error instanceof Error ? error.message : String(error)}).`
			);
		}
	};

	/** Stops the `serve` a killed daemon left at `listener`, or has Tailscale stop serving the port. */
	const takeOver = async (listener: PortNumber): Promise<Result<void, TailscaleProblem>> => {
		const left = recorded?.listener === listener ? recorded : undefined;
		const args = left === undefined ? undefined : await processArguments(left.pid);
		if (left !== undefined && args !== undefined && isServeOf(args, listener)) {
			if (await endProcess(left.pid)) {
				log('diff delver stopped the tailscale serve an earlier diff delver left behind.');
				return ok(undefined);
			}
		}
		const off = await serveOff(command);
		if (!off.ok) return off;
		log(
			'diff delver had Tailscale stop serving port 12321, which an earlier diff delver left passing requests to nothing.'
		);
		return ok(undefined);
	};

	const ended = async (current: Serving, why: TailscaleWords): Promise<void> => {
		// Stopped on purpose, or replaced.
		if (serving !== current) return;
		serving = undefined;
		await options.stopListening();
		lastTry = clock.now();
		notServing(reviewerMessage(`Tailscale stopped serving diff delver: ${why}.`));
		await remember();
	};

	/** Serves on the tailnet now, or says why it cannot. */
	const serve = async (): Promise<Result<TailnetAddress, TailscaleProblem>> => {
		if (serving !== undefined) return ok(serving.address);
		const facts = await readTailnetFacts(command);
		if (!facts.ok) return facts;
		const served = await readServed(command);
		if (!served.ok) return served;
		const who = whoServes(served.value, recorded === undefined ? [] : [recorded.listener]);
		if (who.kind === 'other') return err({ kind: 'port-taken' });
		const account = options.tailscale.account ?? (await findTailscaledAccount());
		if (account === undefined) return err({ kind: 'account-unknown' });
		if (who.kind === 'ours') {
			const taken = await takeOver(who.listener);
			if (!taken.ok) return taken;
		}
		const listened = await options.listen({
			name: facts.value.name,
			ownAddresses: facts.value.ownAddresses,
			account,
			...(options.tailscale.connectionTables === undefined
				? {}
				: { connectionTables: options.tailscale.connectionTables })
		});
		if (!listened.ok) return err({ kind: 'listener', detail: firstWords(listened.error.reason) });
		const started = await startServe(command, listened.value);
		if (!started.ok) {
			await options.stopListening();
			return started;
		}
		const current: Serving = {
			serve: started.value,
			address: tailnetOrigin(facts.value.name),
			listener: listened.value
		};
		serving = current;
		void started.value.ended.then((why) => inTurn(() => ended(current, why)));
		return ok(current.address);
	};

	const stopServing = async (): Promise<void> => {
		const current = serving;
		if (current === undefined) return;
		serving = undefined;
		await current.serve.stop();
		await options.stopListening();
	};

	function notServing(reason: ReviewerMessage): void {
		state = { kind: 'not-serving', reason };
		if (reason !== saidWhy) log(describeNotServing(reason));
		saidWhy = reason;
	}

	function nowServing(address: TailnetAddress): void {
		state = { kind: 'serving', address };
		saidWhy = undefined;
	}

	const tryNow = async (): Promise<void> => {
		const served = await serve();
		lastTry = clock.now();
		if (served.ok) {
			nowServing(served.value);
			await remember();
		} else notServing(describeTailscaleProblem(served.error));
	};

	return {
		state: () => state,
		turnOn: () =>
			inTurn(async (): Promise<TailnetChange> => {
				if (notHere !== undefined) {
					return { kind: 'refused', reason: describeTailscaleProblem(notHere), stillOn: false };
				}
				if (stopping) {
					return {
						kind: 'refused',
						reason: reviewerMessage('diff delver is stopping. Run the command again.'),
						stillOn: on
					};
				}
				const wasOn = on;
				const served = await serve();
				lastTry = clock.now();
				if (!served.ok) {
					const reason = describeTailscaleProblem(served.error);
					if (wasOn) notServing(reason);
					return { kind: 'refused', reason, stillOn: wasOn };
				}
				on = true;
				nowServing(served.value);
				await remember();
				if (!wasOn) log(`diff delver was turned on for your tailnet, at ${served.value}.`);
				return { kind: 'serving', address: served.value, newly: !wasOn };
			}),
		turnOff: () =>
			inTurn(async (): Promise<TailnetChange> => {
				const wasOn = on;
				on = false;
				await stopServing();
				state = { kind: 'off' };
				saidWhy = undefined;
				await remember();
				if (wasOn) log('diff delver was turned off for your tailnet.');
				return { kind: 'off', wasOn };
			}),
		resume: () =>
			inTurn(async () => {
				if (on && !stopping) await tryNow();
			}),
		tryAgainIfDue: () => {
			if (stopping || !on || serving !== undefined || trying) return;
			if (lastTry !== undefined && timeBetween(lastTry, clock.now()) < TAILNET_RETRY_EVERY_MS) {
				return;
			}
			trying = true;
			void inTurn(async () => {
				if (!stopping && on && serving === undefined) await tryNow();
			}).finally(() => {
				trying = false;
			});
		},
		stop: () => {
			stopping = true;
			return inTurn(async () => {
				if (serving === undefined) return;
				await stopServing();
				await remember();
			});
		},
		settled: async () => {
			for (;;) {
				const now = queue;
				await now;
				if (queue === now) return;
			}
		}
	};
}
