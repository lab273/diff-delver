/**
 * `diff-delver tailscale off` when no daemon of the data folder is running
 * (DESIGN 9.2). Starting one to turn it off would have it serve first, since a
 * daemon that starts serves while the data folder says it is on; so the
 * command writes `tailscale.json` itself and ends a `serve` a killed daemon
 * left behind, as a daemon would (`leftover-serve.ts`). It keeps that `serve`
 * recorded, for the next daemon, when it cannot be seen gone.
 *
 * It does so only when no daemon can be running (`daemonToTurnOff`): no
 * lockfile, or one whose process does not exist or started after the
 * lockfile was written, so is another program given its id since. A daemon whose process
 * exists but does not answer may be slow, or still starting, and is waited
 * for as long as the command waits for a daemon to start; ending its live
 * `serve` from outside would only have it serve again. A daemon that starts
 * meanwhile reads `tailscale.json` again before it serves, so the off written
 * here wins.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { TailscaleProblem } from '#lib/core/tailscale/tailscale.ts';
import { machineTailscale } from './tailscale-command.ts';
import type { TailscaleCommand } from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parseTimestamp } from '#lib/core/timestamp.tiny.ts';
import type { Lock } from '../daemon/lockfile.ts';
import { LOCKFILE_NAME, readLockfile } from '../daemon/lockfile.ts';
import { START_WITHIN_MS } from '../daemon/launcher.ts';
import { probeLock, processExists } from '../daemon/probe.ts';
import { startedAfterLock } from '#lib/core/daemon/process-start.ts';
import { endServe } from './leftover-serve.ts';
import { processStartedAt } from './processes.ts';
import { readTailnetRecord, writeTailnetRecord } from './tailnet-file.ts';

/** How long the command gives a `serve` left behind to end and be seen gone. */
const LEFT_SERVE_GONE_WITHIN_MS = 15_000;

/** The daemon of a data folder, as `tailscale off` finds it. */
export type DaemonToTurnOff =
	/**
	 * None can be running: no lockfile, one that is not a lock, or one whose
	 * process does not exist or started after it was written.
	 */
	| { readonly kind: 'none' }
	| { readonly kind: 'answering'; readonly lock: Lock }
	/** Its process exists but has not answered within the time given. */
	| { readonly kind: 'silent'; readonly lock: Lock };

/** How often a daemon that does not answer is asked again. */
const ASK_AGAIN_EVERY_MS = 250;

/**
 * The daemon of `dataDirectory`, without starting one: asked again, while its
 * process exists and it does not answer, for up to `withinMs`, the time the
 * command gives a daemon to start.
 */
export async function daemonToTurnOff(
	dataDirectory: AbsolutePath,
	withinMs: number = START_WITHIN_MS
): Promise<DaemonToTurnOff> {
	const until = Date.now() + withinMs;
	for (;;) {
		const content = await readLockfile(dataDirectory);
		if (content.kind !== 'lock' || !(await couldHaveWritten(dataDirectory, content.lock)))
			return { kind: 'none' };
		if ((await probeLock(content.lock)).kind === 'answering') {
			return { kind: 'answering', lock: content.lock };
		}
		if (Date.now() >= until) return { kind: 'silent', lock: content.lock };
		await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_EVERY_MS));
	}
}

/**
 * Whether the lock's process could be the daemon that wrote it: it exists, and
 * did not start after the lockfile was written, as a program given the id of a
 * daemon killed outright, or of one before the machine restarted, would. When
 * the file was written is the file system's, not the time the lockfile holds,
 * which is the daemon's clock and may be set otherwise.
 */
async function couldHaveWritten(dataDirectory: AbsolutePath, lock: Lock): Promise<boolean> {
	if (!processExists(lock.pid)) return false;
	const [started, written] = await Promise.all([
		processStartedAt(lock.pid),
		stat(join(dataDirectory, LOCKFILE_NAME)).then(
			(file) => parseTimestamp(Math.floor(file.mtimeMs)),
			() => undefined
		)
	]);
	if (started === undefined || written === undefined || !written.ok) return true;
	return !startedAfterLock(started, written.value);
}

export interface TurnedOffAlone {
	/** Whether it had been on. */
	readonly wasOn: boolean;
	/** Why a `serve` left behind may still be running, if it may. */
	readonly leftBehind?: TailscaleProblem;
}

export async function turnOffWithoutDaemon(
	dataDirectory: AbsolutePath,
	command: TailscaleCommand = machineTailscale()
): Promise<TurnedOffAlone> {
	const { on, serve } = (await readTailnetRecord(dataDirectory)).record;
	if (!on && serve === undefined) return { wasOn: false };
	await writeTailnetRecord(dataDirectory, { on: false, serve });
	if (serve === undefined) return { wasOn: on };
	const gone = await endServe(command, serve, AbortSignal.timeout(LEFT_SERVE_GONE_WITHIN_MS));
	if (!gone.ok) return { wasOn: on, leftBehind: gone.error };
	await writeTailnetRecord(dataDirectory, { on: false });
	return { wasOn: on };
}
