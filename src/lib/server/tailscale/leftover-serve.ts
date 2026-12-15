/**
 * Ending a `tailscale serve` that is no longer wanted (DESIGN 9.2): one a
 * killed daemon of this data folder left behind, as `tailscale.json` records
 * it, or the daemon's own once it has ended, which tailscaled may still list
 * for a moment, since it notices only then that its session closed.
 *
 * The recorded process is ended only while its arguments say it is still that
 * `serve` (`isServeOf`), read again before it is killed; any other process
 * that has since been given its id is left alone. Then what Tailscale serves
 * is read until the recorded listener is no longer among it, for up to
 * `LISTED_AFTER_END_MS`; if it still is, and nothing else serves the port,
 * Tailscale is asked to stop serving it. Only once Tailscale is seen not to
 * serve the listener is the serve gone; until then the caller keeps the
 * record, so the next try, or the next daemon, takes it as its own. One
 * exception: when the process has ended, or was no longer that `serve`, and
 * Tailscale cannot be asked because it is not installed or tailscaled is not
 * running, the serve is gone too, since a foreground serve's configuration
 * ends with its process and with tailscaled.
 */
import type { PortNumber } from '#lib/core/port-number.tiny.ts';
import type { ProcessId } from '#lib/core/process-id.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import {
	isServeOf,
	serveArguments,
	servesListener,
	whoServes,
	type TailscaleProblem
} from '#lib/core/tailscale/tailscale.ts';
import type { TailscaleCommand } from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { macProcess } from './macos.ts';
import { cutShort, processArguments, processGone, signalProcess } from './processes.ts';
import { readServed, serveOff } from './tailscale-command.ts';
import type { RecordedServe } from './tailnet-file.ts';

/** How long a recorded `serve` has to end once asked, before it is made to. */
const ENDS_WITHIN_MS = 1_500;

/** How long tailscaled may go on listing a `serve` that has ended, before Tailscale is asked to stop serving the port. */
export const LISTED_AFTER_END_MS = 2_000;

const LOOK_EVERY_MS = 50;

function wait(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (cutShort(signal)) {
			resolve();
			return;
		}
		const done = (): void => {
			clearTimeout(timer);
			signal.removeEventListener('abort', done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal.addEventListener('abort', done);
	});
}

/** Whether `pid` is still a `serve` of `listener`, by its arguments now. */
async function stillServeOf(pid: ProcessId, listener: PortNumber): Promise<boolean> {
	// ps prints a single string, not argv. Require our exact final arguments.
	if (process.platform === 'darwin') {
		const line = await macProcess(pid, 'args');
		return (
			line?.trimEnd().endsWith(' ' + serveArguments(listener).join(' ')) === true &&
			!(await processGone(pid))
		);
	}
	const args = await processArguments(pid);
	return args !== undefined && isServeOf(args, listener) && !(await processGone(pid));
}

/**
 * Ends the recorded process while it is still that `serve`: asked first, then
 * made to. `not-a-serve` when it was not one to begin with; `ended` once it no
 * longer is; `refused` when it is and could not be ended.
 */
async function endProcess(
	serve: RecordedServe,
	signal: AbortSignal
): Promise<'not-a-serve' | 'ended' | 'refused'> {
	if (!(await stillServeOf(serve.pid, serve.listener))) return 'not-a-serve';
	for (const kill of ['SIGTERM', 'SIGKILL'] as const) {
		// Read again before it is made to: the id may have been given to another process.
		if (kill === 'SIGKILL' && !(await stillServeOf(serve.pid, serve.listener))) return 'ended';
		const sent = signalProcess(serve.pid, kill);
		if (sent === 'gone') return 'ended';
		if (sent === 'refused') return 'refused';
		const until = Date.now() + ENDS_WITHIN_MS;
		while (Date.now() < until && !cutShort(signal)) {
			if (await processGone(serve.pid)) return 'ended';
			await wait(LOOK_EVERY_MS, signal);
		}
		if (cutShort(signal)) break;
	}
	return (await stillServeOf(serve.pid, serve.listener)) ? 'refused' : 'ended';
}

/** How a recorded `serve` was found to be gone. */
export type ServeGone =
	/** Its process was still that `serve`, and was ended. */
	| 'ended'
	/** Its process was not that `serve` any more, and Tailscale no longer served its listener. */
	| 'unlisted'
	/** Tailscale still served its listener, and was asked to stop serving the port. */
	| 'served-off';

/** Problems that mean nothing is served on the tailnet at all: no Tailscale, or no tailscaled. */
const NOTHING_SERVED: ReadonlySet<TailscaleProblem['kind']> = new Set([
	'not-installed',
	'not-running'
]);

/**
 * Ends a recorded `serve` and waits until Tailscale no longer serves its
 * listener, or says why it may still: Tailscale could not be asked, the
 * process would not end, or something else serves the port beside it. Gives
 * up, keeping the record, once `signal` fires.
 */
export async function endServe(
	command: TailscaleCommand,
	serve: RecordedServe,
	signal: AbortSignal
): Promise<Result<ServeGone, TailscaleProblem>> {
	const ended = await endProcess(serve, signal);
	if (cutShort(signal)) return err({ kind: 'interrupted' });
	const gone = ok<ServeGone>(ended === 'ended' ? 'ended' : 'unlisted');
	/** Why it may still be served, unless Tailscale's absence says it is not. */
	const notAsked = (problem: TailscaleProblem): Result<ServeGone, TailscaleProblem> =>
		ended !== 'refused' && NOTHING_SERVED.has(problem.kind) ? gone : err(problem);
	const until = Date.now() + LISTED_AFTER_END_MS;
	for (;;) {
		const served = await readServed(command, signal);
		if (!served.ok) return notAsked(served.error);
		if (!servesListener(served.value, serve.listener)) return gone;
		if (ended === 'refused' || Date.now() >= until) break;
		await wait(LOOK_EVERY_MS * 2, signal);
		if (cutShort(signal)) return err({ kind: 'interrupted' });
	}
	// Still served: only what is all ours is stopped, as anything else at the port is another's.
	const served = await readServed(command, signal);
	if (!served.ok) return notAsked(served.error);
	if (!servesListener(served.value, serve.listener)) return ok('unlisted');
	if (whoServes(served.value, [serve.listener]).kind !== 'ours') return err({ kind: 'port-taken' });
	const off = await serveOff(command, signal);
	if (!off.ok) return off;
	if (ended !== 'refused') return ok('served-off');
	// A process that would not end may serve again; it is gone only once Tailscale says so.
	const after = await readServed(command, signal);
	if (!after.ok) return after;
	return servesListener(after.value, serve.listener)
		? err({ kind: 'left-behind', pid: serve.pid })
		: ok('served-off');
}
