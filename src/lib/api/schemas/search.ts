/** Searching the diff and the whole repository, and what the file reader marks. */
import { z } from 'zod';
import { parseSearchText } from '#lib/core/search/search-text.tiny.ts';
import { parseMatchCount } from '#lib/core/search/match-count.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import {
	parsed,
	inQuery,
	frameStamp,
	ViewSchema,
	sinceStartText,
	escapedPath,
	lineNumber
} from './fields.ts';
import { GroupKeySchema, orderStep } from './places.ts';
import { lineText } from './lines.ts';

/** Text a person searches for, as typed (`search-text.tiny.ts`). */
const searchText = parsed(z.string(), parseSearchText);
const matchCount = parsed(z.number(), parseMatchCount);
/** A yes-or-no option written in an address: `true` or `false`. */
export const flagInQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

/**
 * What the file reader's address says a search of the repository looked for,
 * beside the `line` it opened at: `search=T&matchCase=B`, which the reader
 * marks in its lines by the same case rule. Read from the page's address, so
 * it is kept by a reload and by Back and Forward.
 */
export const ReaderSearchSchema = z.object({
	search: searchText,
	matchCase: flagInQuery
});
export type ReaderSearch = z.output<typeof ReaderSearchSchema>;

/**
 * GET /api/diffs/:id/search?version=N&view=V&text=T&matchCase=B&changedOnly=B:
 * a search of the version the page shows, part by part (DESIGN 8.3).
 */
export const DiffSearchQuerySchema = z.object({
	version: inQuery(parseRevisionNumber),
	assignments: frameStamp,
	view: ViewSchema,
	text: searchText,
	matchCase: flagInQuery,
	changedOnly: flagInQuery,
	/** In the changes since (DESIGN 6.5): the lines the view shows, not the whole diff's. */
	compare: sinceStartText.optional()
});
export type DiffSearchQuery = z.output<typeof DiffSearchQuerySchema>;

/**
 * What a search of the diff found: each part with any match, in reading order,
 * with how many it has in its path and its hunks' lines
 * (`core/search/diff-search.ts`). One entry per part, never one per match: the
 * page finds where each is in the part's lines when it has them.
 */
export const DiffSearchSchema = z.object({
	parts: z.array(
		z.object({
			group: GroupKeySchema,
			path: escapedPath,
			step: orderStep.nullable(),
			matches: matchCount
		})
	)
});
export type DiffSearchView = z.output<typeof DiffSearchSchema>;

/**
 * GET /api/diffs/:id/search-repository?version=N&text=T&matchCase=B: a search
 * of the whole repository as the version the page shows has it (DESIGN 8.3).
 */
export const RepositorySearchQuerySchema = z.object({
	version: inQuery(parseRevisionNumber),
	text: searchText,
	matchCase: flagInQuery
});
export type RepositorySearchQuery = z.output<typeof RepositorySearchQuerySchema>;

/**
 * What a search of the whole repository found
 * (`core/search/repository-search.ts`): the files with matching lines, in
 * git's order, each with the side Open file reads it from, `old` for a file
 * the diff deletes; each line with its number, shortened around its first
 * match when long, with where the text is in what is shown; and whether a
 * limit stopped the search, at `MOST_MATCHING_LINES` lines or after
 * `SEARCH_TIME_LIMIT_SECONDS`.
 */
export const RepositorySearchSchema = z.object({
	files: z.array(
		z.object({
			path: escapedPath,
			side: z.enum(['old', 'new']),
			lines: z.array(
				z.object({
					number: lineNumber,
					text: lineText,
					cutBefore: z.boolean(),
					cutAfter: z.boolean(),
					marks: z.array(
						z.object({ start: z.number().int().min(0), length: z.number().int().min(1) })
					)
				})
			)
		})
	),
	lines: z.number().int().min(0),
	stopped: z.enum(['lines', 'time']).nullable()
});
export type RepositorySearchView = z.output<typeof RepositorySearchSchema>;
