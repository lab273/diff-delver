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
 * only it keeps the same address, and only on Linux and macOS; any other turns
 * nothing on and says why.
 *
 * What it remembers is in the data folder (`tailnet-file.ts`): whether it is
 * on, written only once it serves, so a check that fails remembers nothing;
 * and the process id of its `serve` and its listener's port, written the
 * moment it is started, before Tailscale lists it, so the next daemon, if
 * this one is killed, can end that `serve`; a start that fails forgets it once
 * it has ended. A recorded `serve` is
 * ended (`leftover-serve.ts`: the process while its arguments say it is still
 * that `serve`, then Tailscale asked to stop serving the port if it still
 * lists the listener) at every start before anything else is checked, when
 * it is turned off and when the daemon stops, and forgotten only once
 * Tailscale no longer serves its listener; the daemon's own `serve`, once
 * ended, is recorded the same way, since tailscaled may list it a moment
 * longer. Anything else serving the port is another's, and is left alone.
 *
 * Turning it off takes effect at once: a start under way is cut short, its
 * questions to Tailscale and a `serve` still starting killed, and nothing
 * serves once the change has its turn. A daemon that stops cuts a start
 * short the same way and gives its `serve` at most `STOP_WITHIN_MS` beyond
 * asking it to stop.
 *
 * A `serve` that ends while it is on, or a start that fails, leaves the daemon
 * serving on the machine as usual; it says why in its log, once for each
 * reason, and tries again once `TAILNET_RETRY_EVERY_MS` has passed by its
 * clock, from the daemon's own repeating check, reading the machine's name
 * again, since it can change. While it serves, it reads Tailscale's status
 * as often: a renamed machine is served again at its new name, and one whose
 * Tailscale stopped or signed out stops serving there and says why.
 * Changes are made one at a time.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { AccountId } from '#lib/core/account-id.tiny.ts';
import type { Clock } from '#lib/core/clock.ts';
import type { Platform } from '#lib/core/data-directory.ts';
import { tailnetOrigin } from '#lib/core/daemon/tailnet-gate.ts';
import type { TailnetAddress } from '#lib/core/daemon/tailnet-address.tiny.ts';
import type { TailscaleCommand } from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { firstWords, type TailscaleWords } from '#lib/core/tailscale/tailscale-words.tiny.ts';
import type { PortNumber } from '#lib/core/port-number.tiny.ts';
import type { TailnetName } from '#lib/core/daemon/tailnet-name.tiny.ts';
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
	tailscaleOfferedOn,
	whoServes,
	type TailscaleProblem
} from '#lib/core/tailscale/tailscale.ts';
import { timeBetween, type Timestamp } from '#lib/core/timestamp.tiny.ts';
import type { DaemonLog } from '../daemon/daemon-log.ts';
import type { TailnetListenerUnavailable, TailnetOptions } from '../daemon/tailnet-listener.ts';
import { endServe } from './leftover-serve.ts';
import { cutShort, findTailscaledAccount } from './processes.ts';
import {
	machineTailscale,
	readServed,
	readTailnetFacts,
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
	/** Override the native connection lookup with Linux tables in this folder. */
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

/**
 * How long a daemon that stops gives its `serve`, and one left behind, to end
 * and be seen gone by Tailscale, beyond the moment its own `serve` is asked to
 * stop: the command that replaces a daemon waits five seconds for the whole
 * of its stopping, so this stays well under that, even when tailscaled hangs.
 */
export const STOP_WITHIN_MS = 2_500;

/** What Tailscale's status may say, while it serves, that means it serves no more. */
const ENDS_SERVING: ReadonlySet<TailscaleProblem['kind']> = new Set([
	'not-running',
	'signed-out',
	'no-certificates'
]);

interface Serving {
	readonly serve: ServeProcess;
	readonly address: TailnetAddress;
	readonly listener: PortNumber;
	readonly name: TailnetName;
}

/** A `serve` that was run and has not been seen gone: an earlier daemon's, or this one's own once it ended. */
interface Recorded {
	readonly serve: RecordedServe;
	readonly earlier: boolean;
}

function recordOf(serving: Serving): RecordedServe {
	return { pid: serving.serve.pid, listener: serving.listener };
}

export async function tailnetControl(options: TailnetControlOptions): Promise<TailnetControl> {
	const { clock, log, dataDirectory } = options;
	const command = options.tailscale.command ?? machineTailscale();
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
	let recorded: Recorded | undefined =
		read.record.serve === undefined ? undefined : { serve: read.record.serve, earlier: true };
	let serving: Serving | undefined;
	let state: TailnetState = on ? { kind: 'starting' } : { kind: 'off' };
	let lastTry: Timestamp | undefined;
	// When it last read, while serving, whether the machine's name and Tailscale's state still hold.
	let lastLook: Timestamp | undefined;
	// The reason the log last gave for not serving, so it says each reason once, not every minute.
	let saidWhy: ReviewerMessage | undefined;
	let stopping = false;
	let trying = false;
	// The start under way, which turning it off or stopping the daemon cuts short.
	let starting: AbortController | undefined;
	// Everything it asks of Tailscale gives up once the daemon begins to stop.
	const lifetime = new AbortController();
	let queue: Promise<unknown> = Promise.resolve();
	const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
		const next = queue.then(work);
		queue = next.catch(() => undefined);
		return next;
	};
	/** Work that starts to serve, cut short by turning it off or stopping. */
	const startable = async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
		const controller = new AbortController();
		starting = controller;
		try {
			return await work(AbortSignal.any([controller.signal, lifetime.signal]));
		} finally {
			if (starting === controller) starting = undefined;
		}
	};

	/**
	 * Whether the data folder says it is off while this daemon has it on: the
	 * command turns it off without a daemon when it finds none running, which a
	 * daemon starting meanwhile, or one that did not answer it, is not told of.
	 * A file that cannot be read says nothing, and turns nothing off.
	 */
	const offOnDisk = async (): Promise<boolean> => {
		if (!on) return false;
		const read = await readTailnetRecord(dataDirectory);
		return read.unreadable === undefined && !read.record.on;
	};

	/** Turns off, as the data folder now says, once what is under way has had its turn. */
	const adoptOff = (): void => {
		if (!on) return;
		on = false;
		starting?.abort();
		log('diff delver was turned off for your tailnet by diff-delver tailscale off.');
		void inTurn(off);
	};

	/**
	 * Writes whether it is on, and the `serve` that may be running: its own,
	 * else one not yet seen gone. Only turning it on writes on over an off the
	 * data folder holds; anything else takes that off as the command's, and
	 * turns off.
	 */
	const remember = async (turningOn = false): Promise<void> => {
		if (!turningOn && (await offOnDisk())) adoptOff();
		const serve = serving === undefined ? recorded?.serve : recordOf(serving);
		try {
			await writeTailnetRecord(dataDirectory, { on, serve });
		} catch (error) {
			log(
				`diff delver could not write what it remembers of your tailnet in ${dataDirectory} (${error instanceof Error ? error.message : String(error)}).`
			);
		}
	};

	/**
	 * Ends the recorded `serve`, and forgets it once Tailscale no longer serves
	 * its listener; until then it stays recorded, for the next try or daemon.
	 */
	const endRecorded = async (signal: AbortSignal): Promise<Result<void, TailscaleProblem>> => {
		const left = recorded;
		if (left === undefined) return ok(undefined);
		const gone = await endServe(command, left.serve, signal);
		if (!gone.ok) return gone;
		if (recorded === left) recorded = undefined;
		switch (gone.value) {
			case 'ended':
				log('diff delver stopped the tailscale serve an earlier diff delver left behind.');
				break;
			case 'served-off':
				log(
					left.earlier
						? 'diff delver had Tailscale stop serving port 12321, which an earlier diff delver left passing requests to nothing.'
						: 'diff delver had Tailscale stop serving port 12321, which it still listed for diff delver’s serve after that had ended.'
				);
				break;
			case 'unlisted':
				break;
		}
		await remember();
		return ok(undefined);
	};

	function notServing(reason: ReviewerMessage): void {
		state = { kind: 'not-serving', reason };
		if (reason !== saidWhy) log(describeNotServing(reason));
		saidWhy = reason;
	}

	function nowServing(address: TailnetAddress): void {
		state = { kind: 'serving', address };
		saidWhy = undefined;
		lastLook = clock.now();
	}

	/**
	 * While serving, reads Tailscale's status: a machine renamed is served again
	 * at its new name, and one whose Tailscale stopped or signed out stops
	 * serving, says why, and tries again every minute. A question that goes
	 * unanswered changes nothing.
	 */
	const lookAgain = async (signal: AbortSignal): Promise<void> => {
		const current = serving;
		if (current === undefined) return;
		lastLook = clock.now();
		const facts = await readTailnetFacts(command, signal);
		if (cutShort(signal) || serving !== current) return;
		if (facts.ok) {
			if (facts.value.name === current.name) return;
			log(
				`diff delver serves on your tailnet again, as this computer is now named ${facts.value.name} there.`
			);
			await stopServing(signal);
			await tryNow(signal);
			return;
		}
		if (!ENDS_SERVING.has(facts.error.kind)) return;
		await stopServing(signal);
		lastTry = clock.now();
		notServing(describeTailscaleProblem(facts.error, platform));
		await remember();
	};

	const ended = async (current: Serving, why: TailscaleWords): Promise<void> => {
		// Stopped on purpose, or replaced.
		if (serving !== current) return;
		serving = undefined;
		await options.stopListening();
		// Tailscale may list it a moment longer: the next try takes that as this daemon's.
		recorded = { serve: recordOf(current), earlier: false };
		lastTry = clock.now();
		notServing(reviewerMessage(`Tailscale stopped serving diff delver: ${why}.`));
		await remember();
	};

	/** Serves on the tailnet now, or says why it cannot. */
	const serve = async (signal: AbortSignal): Promise<Result<TailnetAddress, TailscaleProblem>> => {
		if (serving !== undefined) return ok(serving.address);
		const interrupted: Result<never, TailscaleProblem> = err({ kind: 'interrupted' });
		const facts = await readTailnetFacts(command, signal);
		if (!facts.ok) return facts;
		const served = await readServed(command, signal);
		if (!served.ok) return served;
		const who = whoServes(served.value, recorded === undefined ? [] : [recorded.serve.listener]);
		if (who.kind === 'other') return err({ kind: 'port-taken' });
		const account = options.tailscale.account ?? (await findTailscaledAccount());
		if (account === undefined) return err({ kind: 'account-unknown' });
		if (cutShort(signal)) return interrupted;
		const cleared = await endRecorded(signal);
		if (!cleared.ok) return cleared;
		if (cutShort(signal)) return interrupted;
		const listened = await options.listen({
			name: facts.value.name,
			ownAddresses: facts.value.ownAddresses,
			account,
			...(options.tailscale.connectionTables === undefined
				? {}
				: { connectionTables: options.tailscale.connectionTables })
		});
		if (!listened.ok) return err({ kind: 'listener', detail: firstWords(listened.error.reason) });
		// Recorded as soon as it is started, keeping whether it is on as it is, so a
		// daemon killed before Tailscale lists it leaves it for the next to end.
		let spawned: RecordedServe | undefined;
		let written: Promise<void> = Promise.resolve();
		const started = cutShort(signal)
			? interrupted
			: await startServe(command, listened.value, signal, (pid) => {
					spawned = { pid, listener: listened.value };
					recorded = { serve: spawned, earlier: false };
					written = remember();
				});
		await written;
		const own = (): boolean => spawned !== undefined && recorded?.serve === spawned;
		if (!started.ok) {
			// A failed start has ended its serve, and one killed outright is served no more.
			if (own()) {
				recorded = undefined;
				await remember();
			}
			await options.stopListening();
			return started;
		}
		if (own()) recorded = undefined;
		const current: Serving = {
			serve: started.value,
			address: tailnetOrigin(facts.value.name),
			listener: listened.value,
			name: facts.value.name
		};
		serving = current;
		void started.value.ended.then((why) => inTurn(() => ended(current, why)));
		return ok(current.address);
	};

	/** Stops its `serve`, and waits until Tailscale no longer lists it, keeping it recorded until then. */
	const stopServing = async (signal: AbortSignal): Promise<void> => {
		const current = serving;
		if (current === undefined) return;
		serving = undefined;
		await current.serve.stop();
		await options.stopListening();
		recorded = { serve: recordOf(current), earlier: false };
		await endRecorded(signal);
	};

	/**
	 * Tries to serve, while it is on and the data folder still says so; says
	 * nothing when it was turned off or stopped meanwhile.
	 */
	const tryNow = async (signal: AbortSignal): Promise<void> => {
		if (await offOnDisk()) {
			adoptOff();
			return;
		}
		const served = await serve(signal);
		if (cutShort(signal)) return;
		lastTry = clock.now();
		if (served.ok) {
			nowServing(served.value);
			await remember();
		} else notServing(describeTailscaleProblem(served.error, platform));
	};

	/** Stops serving and ends whatever `serve` is recorded, remembering it is off. */
	async function off(): Promise<void> {
		await stopServing(lifetime.signal);
		// A serve an earlier daemon left behind ends too, or stays recorded until it can be.
		await endRecorded(lifetime.signal);
		state = { kind: 'off' };
		saidWhy = undefined;
		await remember();
	}

	return {
		state: () => state,
		turnOn: () =>
			inTurn(() =>
				startable(async (signal): Promise<TailnetChange> => {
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
					// Pages say it is starting while it is turned on; on but not serving, they keep why.
					if (!wasOn) state = { kind: 'starting' };
					let served: Result<TailnetAddress, TailscaleProblem>;
					try {
						served = await serve(signal);
					} finally {
						// A start that did not serve leaves it off, as it was.
						if (!on && state.kind === 'starting' && serving === undefined) state = { kind: 'off' };
					}
					if (cutShort(signal)) {
						// Turned off, or stopping, meanwhile: that undoes whatever this did.
						return {
							kind: 'refused',
							reason: describeTailscaleProblem({ kind: 'interrupted' }),
							stillOn: false
						};
					}
					lastTry = clock.now();
					if (!served.ok) {
						const reason = describeTailscaleProblem(served.error, platform);
						if (wasOn) notServing(reason);
						return { kind: 'refused', reason, stillOn: wasOn };
					}
					on = true;
					nowServing(served.value);
					await remember(true);
					if (!wasOn) log(`diff delver was turned on for your tailnet, at ${served.value}.`);
					return { kind: 'serving', address: served.value, newly: !wasOn };
				})
			),
		turnOff: () => {
			// At once: a start under way is cut short, and nothing serves once this has its turn.
			// A start the pages and the command already called starting counts as on.
			const wasOn = on || state.kind === 'starting';
			on = false;
			starting?.abort();
			return inTurn(async (): Promise<TailnetChange> => {
				await off();
				if (wasOn) log('diff delver was turned off for your tailnet.');
				return { kind: 'off', wasOn };
			});
		},
		resume: () =>
			inTurn(() =>
				startable(async (signal) => {
					// Whether or not it is on, a serve an earlier daemon left behind is ended first.
					if (recorded !== undefined) {
						const cleared = await endRecorded(signal);
						if (!cleared.ok && !cutShort(signal) && !on) {
							log(
								`diff delver could not yet stop a tailscale serve an earlier diff delver left behind: ${describeTailscaleProblem(cleared.error, platform)}`
							);
						}
					}
					if (on && !stopping && !cutShort(signal)) await tryNow(signal);
				})
			),
		tryAgainIfDue: () => {
			if (stopping || !on || trying) return;
			if (serving !== undefined) {
				if (lastLook !== undefined && timeBetween(lastLook, clock.now()) < TAILNET_RETRY_EVERY_MS) {
					return;
				}
				trying = true;
				void inTurn(() => startable(lookAgain)).finally(() => {
					trying = false;
				});
				return;
			}
			if (lastTry !== undefined && timeBetween(lastTry, clock.now()) < TAILNET_RETRY_EVERY_MS) {
				return;
			}
			trying = true;
			void inTurn(() =>
				startable(async (signal) => {
					if (!stopping && on && serving === undefined) await tryNow(signal);
				})
			).finally(() => {
				trying = false;
			});
		},
		stop: () => {
			stopping = true;
			starting?.abort();
			lifetime.abort();
			return inTurn(async () => {
				if (serving === undefined && recorded === undefined) return;
				const signal = AbortSignal.timeout(STOP_WITHIN_MS);
				await stopServing(signal);
				await endRecorded(signal);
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
