/**
 * The stand-in `tailscale` command (`tailscale-stand-in-core.ts`) for a Vitest
 * test: in a temporary folder of its own, with any `serve` it leaves running
 * stopped when the test is done.
 */
import { onTestFinished } from 'vitest';
import { tempDirectory } from './fixture-repos.ts';
import { tailscaleStandInIn, type TailscaleStandIn } from './tailscale-stand-in-core.ts';

export {
	STAND_IN_ADDRESS,
	STAND_IN_DEVICE,
	STAND_IN_NAME,
	STAND_IN_OWN,
	type RunningServe,
	type StandInCall,
	type StandInState,
	type TailscaleStandIn
} from './tailscale-stand-in-core.ts';

/** A stand-in that answers as a signed-in Tailscale with HTTPS certificates, operator rights and nothing served. */
export async function tailscaleStandIn(): Promise<TailscaleStandIn> {
	return tailscaleStandInIn(await tempDirectory(), onTestFinished);
}
