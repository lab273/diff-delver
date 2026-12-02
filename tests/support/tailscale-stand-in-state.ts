/** What the stand-in `tailscale` reads and writes (`tailscale-stand-in.ts`), shared by the stand-in and the tests. */
import { z } from 'zod';

export const StandInStateSchema = z.object({
	/** Whether tailscaled answers at all. */
	running: z.boolean(),
	backendState: z.string(),
	dnsName: z.string(),
	addresses: z.array(z.string()),
	certDomains: z.array(z.string()),
	/** Whether this account may change Tailscale's settings. */
	operator: z.boolean(),
	/** Where requests come from, as `X-Forwarded-For` says. */
	device: z.string(),
	/** What is served in the background: a port and where it passes requests. */
	background: z.array(z.object({ port: z.number(), proxy: z.string() }))
});
export type StandInState = z.output<typeof StandInStateSchema>;

export const RunningServeSchema = z.object({
	pid: z.number(),
	port: z.number(),
	proxy: z.string(),
	/** Where the test reaches it, as another device would through Tailscale. */
	reachedAt: z.number()
});
export type RunningServe = z.output<typeof RunningServeSchema>;
