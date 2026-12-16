/**
 * GET /api/diffs/:id/declarations?version=N&view=V: Declarations changed
 * (DESIGN 8.7), the rows each file's part in each group of the view lists,
 * for the version the page shows. Diff delver's own words: the agent writes
 * none of it. A file in a language with no pack, and an ignored part, has
 * none.
 */
import { z } from 'zod';
import { parseCodeHeader } from '#lib/core/code/code-header.tiny.ts';
import { parseCodeName } from '#lib/core/code/code-name.tiny.ts';
import { parseDeclarationToken } from '#lib/core/code/declaration-token.tiny.ts';
import { parseLineLead } from '#lib/core/code/line-lead.tiny.ts';
import { DEFINITION_KINDS } from '#lib/core/code/tags.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseTextColumn } from '#lib/core/code/text-column.tiny.ts';
import { escapedPath, inQuery, lineNumber, parsed, reviewNumber, ViewSchema } from './fields.ts';
import { GroupKeySchema } from './places.ts';
import { side } from './frame.ts';
import { ColourRunsSchema } from './colours.ts';

const declarationToken = parsed(z.string(), parseDeclarationToken);

/** Maximum rows per request. Larger panels save in batches. */
export const MOST_ROWS_READ = 5000;

/**
 * POST /api/diffs/:id/declarations/read: the reviewer has read these rows of
 * Declarations changed, by the tokens the page was sent for them, as when
 * they move on from a panel (DESIGN 8.7).
 */
export const DeclarationsReadRequestSchema = z.object({
	tokens: z.array(declarationToken).min(1).max(MOST_ROWS_READ),
	/** Omitted by a page that only records reading, before the panel had an undo. */
	read: z.boolean().default(true)
});
export type DeclarationsReadRequest = z.input<typeof DeclarationsReadRequestSchema>;

/** The recorded state of the rows. */
export const DeclarationsReadSchema = z.object({ read: z.boolean() });
export type DeclarationsRead = z.output<typeof DeclarationsReadSchema>;

export const DeclarationsQuerySchema = z.object({
	version: inQuery(parseRevisionNumber),
	view: ViewSchema
});
export type DeclarationsQuery = z.output<typeof DeclarationsQuerySchema>;

const codeName = parsed(z.string(), parseCodeName);
const codeHeader = parsed(z.string(), parseCodeHeader);
const kind = z.enum(DEFINITION_KINDS);
/** Where each line of a header is written in its file: its line, and the column it starts at. */
const headerAt = z
	.array(z.object({ line: lineNumber, column: parsed(z.number(), parseTextColumn) }))
	.min(1);
/** What a header's first line has before it on its line, as white space. */
const lead = parsed(z.string(), parseLineLead);

const StateSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('added') }),
	z.object({ kind: z.literal('removed') }),
	z.object({ kind: z.literal('changed') }),
	z.object({ kind: z.literal('signature changed'), old: codeHeader }),
	z.object({ kind: z.literal('renamed'), from: codeName }),
	z.object({
		kind: z.literal('moved'),
		from: z.discriminatedUnion('kind', [
			z.object({ kind: z.literal('file'), path: escapedPath }),
			z.object({ kind: z.literal('container'), name: codeName }),
			z.object({ kind: z.literal('top') })
		])
	})
]);
export type DeclarationStateView = z.output<typeof StateSchema>;

export const DeclarationRowSchema = z.object({
	/** Its place among its file's rows, the same in every group. */
	number: z.number().int().nonnegative(),
	kind,
	name: codeName,
	header: codeHeader,
	headerAt,
	headerLead: lead,
	state: StateSchema,
	/**
	 * Where it was in the base, unless it was added or removed: the file it
	 * was in, by its path in the diff, and its header there.
	 */
	before: z
		.object({ path: escapedPath, header: codeHeader, headerAt, headerLead: lead })
		.nullable(),
	/** What holds it, outermost first, for context, with its header's first line on each side. */
	containers: z.array(
		z.object({
			kind,
			name: codeName,
			header: codeHeader,
			old: lineNumber.nullable(),
			new: lineNumber.nullable(),
			/** The column its header starts at, on the row's side. */
			column: parsed(z.number(), parseTextColumn),
			/** What its header's first line has before it there, as white space. */
			lead
		})
	),
	/** Its side and whole lines. */
	side,
	first: lineNumber,
	last: lineNumber,
	/** Its first changed line in this group, which the row goes to. */
	at: z.object({ side, line: lineNumber }),
	/** Where its first change in this group is among its file's lines as the diff shows them. */
	order: z.number().int().nonnegative(),
	/** What names it as listed here, to say it was read (DESIGN 8.7). */
	token: declarationToken,
	/** Whether the reviewer has read it as listed here. */
	read: z.boolean(),
	/** The last finished review, only when this declaration changed since it. */
	newSince: reviewNumber.nullable()
});
export type DeclarationRowView = z.output<typeof DeclarationRowSchema>;

export const PartDeclarationsSchema = z.object({
	group: GroupKeySchema,
	path: escapedPath,
	rows: z.array(DeclarationRowSchema)
});
export type PartDeclarationsView = z.output<typeof PartDeclarationsSchema>;

export const DeclarationsSchema = z.object({
	parts: z.array(PartDeclarationsSchema),
	/** The files whose code diff delver could not read, which list none. */
	unread: z.array(escapedPath),
	/** The files diff delver has not read yet, as when it was busy: asked for again, they may have some. */
	pending: z.array(escapedPath)
});
export type DeclarationsView = z.output<typeof DeclarationsSchema>;

export const DeclarationColoursQuerySchema = z.object({
	version: inQuery(parseRevisionNumber)
});
export type DeclarationColoursQuery = z.output<typeof DeclarationColoursQuerySchema>;

/**
 * GET /api/diffs/:id/declarations/colours?version=N: the colours of the
 * headers of Declarations changed (DESIGN 8.3), as the same code is coloured
 * in each file, for each file's rows by their place among them (`number`):
 * each run over the header's own text, empty where it is drawn plain. The
 * rows are drawn plain until it comes.
 */
export const DeclarationColoursSchema = z.object({
	files: z.array(
		z.object({
			path: escapedPath,
			rows: z.array(
				z.object({
					number: z.number().int().nonnegative(),
					header: ColourRunsSchema,
					/** The old header's, where it was in the base in the same file. */
					old: ColourRunsSchema,
					/** Those of what holds it, outermost first. */
					containers: z.array(ColourRunsSchema)
				})
			)
		})
	)
});
export type DeclarationColoursView = z.output<typeof DeclarationColoursSchema>;
export type RowColoursView = DeclarationColoursView['files'][number]['rows'][number];
