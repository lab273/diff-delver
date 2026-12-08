/**
 * The daemon itself: which build it is, entry codes, review windows,
 * stopping, the newer release it knows of and serving on the tailnet.
 */
import { z } from 'zod';
import { parseCodeVersion } from '#lib/core/code-version.tiny.ts';
import { parseProcessId } from '#lib/core/process-id.tiny.ts';
import { parseEntryCode } from '#lib/core/entry-code.tiny.ts';
import { parseReleaseVersion } from '#lib/core/release-version.tiny.ts';
import { parseTailnetAddress } from '#lib/core/daemon/tailnet-address.tiny.ts';
import { parsed, reportId, message } from './fields.ts';

/**
 * GET /api/daemon: which build the daemon runs, and which process it is, so the command can tell it is the one its lockfile names.
 *
 * An older copy of the command reads this from a newer daemon, to find that it
 * is newer and use it, and to stop it (`launcher.ts`), so it never changes
 * between releases: only fields may be added. The same holds for stopping
 * (POST /api/daemon/stop), whose answer the command does not read. What else
 * the command asks a newer daemon (start, open, an entry code) may change: an
 * answer it cannot read is then said as this copy being too old.
 */
export const DaemonInfoSchema = z.object({
	version: parsed(z.string(), parseCodeVersion),
	pid: parsed(z.number(), parseProcessId)
});
export type DaemonInfo = z.output<typeof DaemonInfoSchema>;

/** POST /api/entry: a single-use code for the address the command opens. */
export const EntryCodeSchema = z.object({ code: parsed(z.string(), parseEntryCode) });
export type EntryCodeResponse = z.output<typeof EntryCodeSchema>;

/**
 * POST /api/review-window: asks diff delver to open a Delve, or the list of
 * Delves, in the person's own browser, in a window that may write their drafts.
 */
export const ReviewWindowRequestSchema = z.strictObject({ diff: reportId.nullable() });
export type ReviewWindowRequest = z.output<typeof ReviewWindowRequestSchema>;

/**
 * What became of asking: a browser was asked to open it, there is none to ask,
 * or one was asked for too short a while ago. Never the address: that goes to
 * the browser alone.
 */
export const ReviewWindowSchema = z.strictObject({
	outcome: z.enum(['opened', 'no-browser', 'too-soon'])
});
export type ReviewWindow = z.output<typeof ReviewWindowSchema>;

/**
 * POST /api/daemon/stop: why, for the daemon's log. A command older than this
 * sends no body, and a daemon older than this reads none.
 */
export const StopRequestSchema = z.object({
	by: z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('command') }),
		z.object({ kind: z.literal('replacement'), version: parsed(z.string(), parseCodeVersion) })
	])
});
export type StopRequest = z.output<typeof StopRequestSchema>;

/** POST /api/daemon/stop. */
export const StoppingSchema = z.object({ stopping: z.literal(true) });
export type Stopping = z.output<typeof StoppingSchema>;

// ── Releases ─────────────────────────────────────────────────────────────────

/**
 * GET /api/release: the newer release of diff delver the daemon knows of, if
 * any, while the person lets it ask (`releases/newer-release.ts`), for the
 * command's line about it.
 */
export const NewerReleaseSchema = z.strictObject({
	newer: parsed(z.string(), parseReleaseVersion).nullable()
});
export type NewerReleaseView = z.output<typeof NewerReleaseSchema>;

// ── The tailnet ──────────────────────────────────────────────────────────────

/**
 * GET /api/tailnet: whether diff delver is on the person's tailnet, and where
 * (DESIGN 9.2), for the command and the pages.
 */
const tailnetAddress = parsed(z.string(), parseTailnetAddress);

export const TailnetStateSchema = z.discriminatedUnion('kind', [
	z.strictObject({ kind: z.literal('off') }),
	z.strictObject({ kind: z.literal('starting') }),
	z.strictObject({ kind: z.literal('serving'), address: tailnetAddress }),
	z.strictObject({ kind: z.literal('not-serving'), reason: message })
]);
export type TailnetStateView = z.output<typeof TailnetStateSchema>;

/** POST /api/daemon/tailnet: the command turning serving on the tailnet on or off. */
export const TailnetChangeRequestSchema = z.strictObject({ on: z.boolean() });
export type TailnetChangeRequest = z.output<typeof TailnetChangeRequestSchema>;

/** What became of it. */
export const TailnetChangeSchema = z.discriminatedUnion('kind', [
	z.strictObject({ kind: z.literal('serving'), address: tailnetAddress, newly: z.boolean() }),
	z.strictObject({ kind: z.literal('refused'), reason: message, stillOn: z.boolean() }),
	z.strictObject({ kind: z.literal('off'), wasOn: z.boolean() })
]);
export type TailnetChangeView = z.output<typeof TailnetChangeSchema>;
