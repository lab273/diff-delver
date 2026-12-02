/**
 * `diff-delver tailscale off` when no daemon of the data folder is running
 * (DESIGN 9.2). Starting one to turn it off would have it serve first, since a
 * daemon that starts serves while the data folder says it is on; so the
 * command writes `tailscale.json` itself and ends a `serve` a killed daemon
 * left behind, as a daemon would (`leftover-serve.ts`). It keeps that `serve`
 * recorded, for the next daemon, when it cannot be seen gone.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { TailscaleProblem } from '#lib/core/tailscale/tailscale.ts';
import {
	MACHINE_TAILSCALE,
	type TailscaleCommand
} from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { endServe } from './leftover-serve.ts';
import { readTailnetRecord, writeTailnetRecord } from './tailnet-file.ts';

/** How long the command gives a `serve` left behind to end and be seen gone. */
const LEFT_SERVE_GONE_WITHIN_MS = 15_000;

export interface TurnedOffAlone {
	/** Whether it had been on. */
	readonly wasOn: boolean;
	/** Why a `serve` left behind may still be running, if it may. */
	readonly leftBehind?: TailscaleProblem;
}

export async function turnOffWithoutDaemon(
	dataDirectory: AbsolutePath,
	command: TailscaleCommand = MACHINE_TAILSCALE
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
