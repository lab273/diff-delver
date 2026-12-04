/**
 * What the daemon and its highlighting worker say to each other
 * (`colour-worker.ts`, `highlight-worker.ts`): a side of a file's lines and
 * its language go in, its colours packed come back, or why it could not be
 * coloured; the worker says once that it is ready, its highlighter made, and
 * which file it turns to whenever it turns to another, so the daemon knows
 * which one it was on should it never answer. Each side reads what the other sent with these schemas, since a
 * message crosses between threads as plain data.
 */
import { z } from 'zod';
import { LANGUAGES } from '#lib/core/highlight/language.ts';

export const ColourRequestSchema = z.object({
	id: z.number().int().nonnegative(),
	lines: z.array(z.string()),
	language: z.enum(LANGUAGES)
});
export type ColourRequest = z.infer<typeof ColourRequestSchema>;

export const ColourReplySchema = z.discriminatedUnion('kind', [
	z.object({
		id: z.number().int().nonnegative(),
		kind: z.literal('coloured'),
		runs: z.instanceof(Uint32Array),
		starts: z.instanceof(Uint32Array)
	}),
	z.object({
		id: z.number().int().nonnegative(),
		kind: z.literal('failed'),
		why: z.string()
	}),
	z.object({ kind: z.literal('ready') }),
	z.object({ id: z.number().int().nonnegative(), kind: z.literal('colouring') })
]);

/** The id of a request the worker cannot otherwise read, so it can still say it failed. */
export const RequestIdSchema = z.object({ id: z.number().int().nonnegative() });
export type ColourReply = z.infer<typeof ColourReplySchema>;
