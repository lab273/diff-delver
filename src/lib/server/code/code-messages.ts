/**
 * What the daemon and its code worker say to each other (`code-reader.ts`,
 * `code-worker.ts`): a side of a file's lines and the grammar to read them
 * with go in; what the grammar found comes back (`ParsedCode`), or why it
 * could not be read. The worker says once that it is ready, its runtime
 * loaded, and that it has started on a file, before it parses it. Each side
 * reads what the other sent with these schemas, since a message crosses
 * between threads as plain data.
 *
 * A failure says whose it is (`cause`): the grammar's, which could not be
 * loaded; the request's, which the worker could not read; or the file's,
 * which went wrong while it was parsed. A parsed file says which WebAssembly
 * it was read with (`wasm`, `wasmIdentity`), so what is kept of it is kept
 * under the key of what was really loaded.
 *
 * What comes back is an object of its own (`found`): the error lines and,
 * for a grammar with a pack, its tags (`tags-of.ts`).
 */
import { z } from 'zod';
import { GRAMMAR_NAMES } from '#lib/core/code/grammars.ts';
import { DEFINITION_KINDS } from '#lib/core/code/tags.ts';

export const CodeRequestSchema = z.object({
	id: z.number().int().nonnegative(),
	grammar: z.enum(GRAMMAR_NAMES),
	mode: z.enum(['tags', 'colours', 'both']).optional(),
	lines: z.array(z.string())
});
export type CodeRequest = z.infer<typeof CodeRequestSchema>;

const line = z.number().int().positive();
const word = z
	.string()
	.min(1)
	.refine((text) => !text.includes('\n'));

const place = z.object({ line, column: z.number().int().nonnegative() });

export const DefinitionMessageSchema = z.object({
	kind: z.enum(DEFINITION_KINDS),
	name: word,
	parent: z.number().int().nonnegative().optional(),
	local: z.boolean(),
	first: line,
	last: line,
	scope: z.object({ first: line, last: line }).optional(),
	value: z.object({ from: place, to: place }).optional(),
	header: z.string().min(1),
	headerAt: z.array(place).min(1),
	headerLead: z.string().regex(/^[ \t]*$/u),
	text: z.string().regex(/^[0-9a-f]{32}$/),
	shape: z.string().regex(/^[0-9a-f]{32}$/)
});
export type DefinitionMessage = z.infer<typeof DefinitionMessageSchema>;

export const TagsMessageSchema = z.object({
	definitions: z.array(DefinitionMessageSchema),
	references: z.array(z.object({ name: word, line, column: z.number().int().nonnegative() })),
	imports: z.array(z.object({ name: word, member: z.boolean() })),
	package: word.optional()
});
export type TagsMessage = z.infer<typeof TagsMessageSchema>;

export const FoundSchema = z.object({
	hasErrors: z.boolean(),
	errorLines: z.array(z.number().int().positive()),
	tags: TagsMessageSchema.optional()
});

export const CodeReplySchema = z.discriminatedUnion('kind', [
	z.object({
		id: z.number().int().nonnegative(),
		kind: z.literal('parsed'),
		found: FoundSchema,
		colours: z
			.object({ runs: z.instanceof(Uint32Array), starts: z.instanceof(Uint32Array) })
			.optional(),
		wasm: z.string()
	}),
	z.object({
		id: z.number().int().nonnegative(),
		kind: z.literal('failed'),
		cause: z.enum(['grammar', 'request', 'parse']),
		why: z.string()
	}),
	z.object({ id: z.number().int().nonnegative(), kind: z.literal('started') }),
	z.object({ kind: z.literal('ready') })
]);
export type CodeReply = z.infer<typeof CodeReplySchema>;

/** The id of a request the worker cannot otherwise read, so it can still say it failed. */
export const CodeRequestIdSchema = z.object({ id: z.number().int().nonnegative() });
