/** What the stand-in `tailscale` reads and writes (`tailscale-stand-in.ts`), shared by the stand-in and the tests. */
import { z } from 'zod';

/**
 * Whether a recorded foreground `serve` is still listed, as tailscaled lists
 * it: while its process runs, and for a while after it ended when it lingers.
 * A process killed outright, which could not say it ended, is gone once
 * tailscaled would see its session close.
 */
export function stillListed(serve: RunningServe, now: number): boolean {
	if (serve.until !== undefined) return now < serve.until;
	try {
		process.kill(serve.pid, 0);
		return true;
	} catch (error) {
		return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
	}
}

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
	background: z.array(z.object({ port: z.number(), proxy: z.string() })),
	/**
	 * How long a foreground `serve` stays listed after it ends, as real
	 * tailscaled takes a moment to notice: none by default.
	 */
	lingerMs: z.number(),
	/** Whether a `serve` started from now on ignores SIGTERM, as a stuck one would. */
	ignoreTerm: z.boolean(),
	/** Whether Serve is turned off for the tailnet: a `serve` says so, with a link, and waits. */
	serveNotEnabled: z.boolean(),
	/** Which stream a `serve` says what it says on: standard output, as Tailscale does, or standard error. */
	saysOn: z.enum(['stdout', 'stderr']),
	/** Whether a `serve` serves without saying anything, so only `serve status` shows it serves. */
	quiet: z.boolean(),
	/**
	 * Whether a `serve` waits before it serves, as one can while tailscaled is
	 * busy, until the test sets this false again: so a test sees it starting for
	 * as long as it likes, without racing a delay.
	 */
	serveHeld: z.boolean(),
	/** Whether `serve status` answers with what cannot be read, so it cannot say what is served. */
	garbled: z.boolean(),
	/** Whether every call from now on hangs, saying nothing, as when tailscaled hangs. */
	hang: z.boolean()
});
export type StandInState = z.output<typeof StandInStateSchema>;

export const RunningServeSchema = z.object({
	pid: z.number(),
	port: z.number(),
	proxy: z.string(),
	/** Where the test reaches it, as another device would through Tailscale. */
	reachedAt: z.number(),
	/** For one that has ended, when Tailscale stops listing it. */
	until: z.number().optional()
});
export type RunningServe = z.output<typeof RunningServeSchema>;
