/**
 * What the daemon and its highlighting worker say to each other
 * (`colour-worker.ts`, `highlight-worker.ts`): a side of a file's lines and
 * its language go in, its colours packed come back, or why it could not be
 * coloured. Each side reads what the other sent with these schemas, since a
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
	})
]);
export type ColourReply = z.infer<typeof ColourReplySchema>;
