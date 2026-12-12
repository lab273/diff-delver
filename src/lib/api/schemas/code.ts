/**
 * Codebase exploration's names and definitions (DESIGN 8.7), found by diff
 * delver in the code of the version the page shows. The page receives what
 * reading the code found, never a grammar.
 *
 * GET /api/diffs/:id/names?version=N&side=S&path=P&first=A&last=B: the names
 * the lines of a file use, each where it is written, to choose from.
 *
 * GET /api/diffs/:id/definition?version=N&side=S&path=P&line=L&name=X:
 * where a name written there is defined, looked up on the side the line is
 * on, ranked by nearness (`#lib/core/code/lookup.ts`), with how far the tree's
 * index has got.
 *
 * Either names a file by its path in the diff, whose old side is read at its
 * old path, or, with `exact=1`, by its path on that side, any file of it.
 */
import { z } from 'zod';
import { parseCodeHeader } from '#lib/core/code/code-header.tiny.ts';
import { parseCodeName } from '#lib/core/code/code-name.tiny.ts';
import { NEARNESS } from '#lib/core/code/lookup.ts';
import { DEFINITION_KINDS } from '#lib/core/code/tags.ts';
import { parseLineNumber } from '#lib/core/line-number.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { escapedPath, fileCount, inQuery, lineNumber, parsed } from './fields.ts';
import { side } from './frame.ts';

const codeName = parsed(z.string(), parseCodeName);
const codeHeader = parsed(z.string(), parseCodeHeader);

/** The most lines whose names one request asks for. */
export const MOST_NAMED_LINES = 400;

export const NamesQuerySchema = z
	.object({
		version: inQuery(parseRevisionNumber),
		side,
		path: escapedPath,
		exact: z.literal('1').optional(),
		first: inQuery(parseLineNumber),
		last: inQuery(parseLineNumber)
	})
	.refine((q) => q.first <= q.last, 'the first line comes after the last')
	.refine((q) => q.last - q.first < MOST_NAMED_LINES, 'too many lines at once');
export type NamesQuery = z.output<typeof NamesQuerySchema>;

/** A name written on a line: its column from 0, in UTF-16 units, as the line's text counts. */
export const NameOnLineSchema = z.object({
	name: codeName,
	column: z.number().int().nonnegative()
});
export type NameOnLine = z.output<typeof NameOnLineSchema>;

export const NamesSchema = z.discriminatedUnion('kind', [
	/** Its lines' names, those with none left out, in order. */
	z.object({
		kind: z.literal('names'),
		lines: z.array(z.object({ line: lineNumber, names: z.array(NameOnLineSchema) }))
	}),
	/** A file in a language with no pack: its names cannot be chosen. */
	z.object({ kind: z.literal('no pack') }),
	/**
	 * Its code was not read: too large, looking generated, or the code worker
	 * could not read it; `later` when asking again may find them.
	 */
	z.object({ kind: z.literal('not read'), later: z.boolean() })
]);
export type NamesView = z.output<typeof NamesSchema>;

export const DefinitionQuerySchema = z.object({
	version: inQuery(parseRevisionNumber),
	side,
	path: escapedPath,
	exact: z.literal('1').optional(),
	line: inQuery(parseLineNumber),
	name: codeName
});
export type DefinitionQuery = z.output<typeof DefinitionQuerySchema>;

/** Where a definition is, on a side. */
const PlaceSchema = z.object({ path: escapedPath, first: lineNumber, last: lineNumber });

export const FoundDefinitionSchema = z.object({
	kind: z.enum(DEFINITION_KINDS),
	name: codeName,
	header: codeHeader,
	/** The names of the definitions that hold it, outermost first. */
	containers: z.array(codeName),
	side,
	path: escapedPath,
	first: lineNumber,
	last: lineNumber,
	nearness: z.enum(NEARNESS),
	/** The first of its lines the Delve changes, when it changes any. */
	changedAt: lineNumber.nullable(),
	/** The same definition on the other side, when it is there too. */
	other: PlaceSchema.nullable()
});
export type FoundDefinitionView = z.output<typeof FoundDefinitionSchema>;

/** Where the index of the side's tree is, which the lookup used when ready. */
export const IndexStateSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('ready') }),
	z.object({ kind: z.literal('building'), read: fileCount, files: fileCount }),
	z.object({ kind: z.literal('too large'), files: fileCount }),
	/** The tree could not be listed: only the diff's own files were looked in. */
	z.object({ kind: z.literal('failed') })
]);
export type IndexStateView = z.output<typeof IndexStateSchema>;

export const DefinitionSchema = z.object({
	name: codeName,
	/** The side looked in: the base for a removed line or a file before the changes, else the head. */
	side,
	index: IndexStateSchema,
	found: z.discriminatedUnion('kind', [
		z.object({
			kind: z.literal('found'),
			candidates: z.array(FoundDefinitionSchema).min(1),
			/** How many more there are than are listed. */
			more: z.number().int().nonnegative(),
			/** Whether the first is shown with its code, rather than the list. */
			showFirst: z.boolean(),
			/** Whether it was found by name alone: any answer but a local one. */
			byName: z.boolean()
		}),
		z.object({
			kind: z.literal('none'),
			/** The import that names it, from a package no file of the repository is in. */
			library: codeName.nullable(),
			/** How many files of the repository were not read, as too large or generated. */
			notRead: fileCount,
			/** The languages of its files that diff delver does not read yet. */
			otherLanguages: z.array(z.string())
		}),
		/** The file's own code was not read, or its language has no pack. */
		z.object({ kind: z.literal('not read'), later: z.boolean() })
	])
});
export type DefinitionView = z.output<typeof DefinitionSchema>;
