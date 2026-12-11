/**
 * What the daemon and its code worker say to each other (`code-reader.ts`,
 * `code-worker.ts`): a side of a file's lines and the grammar to read them
 * with go in; what the grammar found comes back (`ParsedCode`), or why it
 * could not be read. The worker says once that it is ready, its runtime
 * loaded. Each side reads what the other sent with these schemas, since a
 * message crosses between threads as plain data.
 *
 * What comes back is an object of its own (`found`), so the tags of a later
 * step go in it beside the error lines.
 */
import { z } from 'zod';
import { GRAMMAR_NAMES } from '#lib/core/code/grammars.ts';

export const CodeRequestSchema = z.object({
	id: z.number().int().nonnegative(),
	grammar: z.enum(GRAMMAR_NAMES),
	lines: z.array(z.string())
});
export type CodeRequest = z.infer<typeof CodeRequestSchema>;

export const FoundSchema = z.object({
	hasErrors: z.boolean(),
	errorLines: z.array(z.number().int().positive())
});

export const CodeReplySchema = z.discriminatedUnion('kind', [
	z.object({ id: z.number().int().nonnegative(), kind: z.literal('parsed'), found: FoundSchema }),
	z.object({ id: z.number().int().nonnegative(), kind: z.literal('failed'), why: z.string() }),
	z.object({ kind: z.literal('ready') })
]);
export type CodeReply = z.infer<typeof CodeReplySchema>;

/** The id of a request the worker cannot otherwise read, so it can still say it failed. */
export const CodeRequestIdSchema = z.object({ id: z.number().int().nonnegative() });
