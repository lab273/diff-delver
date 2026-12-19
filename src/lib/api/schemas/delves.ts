/**
 * A Delve as the API lists and opens it: its size and summary, the list of
 * Delves, what diff delver takes on disk, and starting, opening and the
 * start page's choice.
 */
import { z } from 'zod';
import { parseGitHubBranchName } from '#lib/core/github/github-branch-name.tiny.ts';
import { parsePullRequestAddress } from '#lib/core/github/pull-request-address.tiny.ts';
import {
	lineCount,
	fileCount,
	byteSize,
	reportId,
	message,
	absolutePath,
	timestamp,
	unitCount,
	version,
	parsed,
	source
} from './fields.ts';

const lines = z.object({ added: lineCount, removed: lineCount });

/**
 * A diff's size: its files, every line it adds and removes, and of those the
 * lines that are tests, which a page shows apart (`core/reports/diff-size.ts`).
 */
export const DiffSizeSchema = z.object({
	files: fileCount,
	added: lineCount,
	removed: lineCount,
	tests: lines
});
export type DiffSizeView = z.output<typeof DiffSizeSchema>;

/** A diff's binary files and their sizes in bytes. */
export const BinaryFilesSchema = z.object({
	added: z.object({ files: fileCount, bytes: byteSize }),
	removed: z.object({ files: fileCount, bytes: byteSize }),
	changed: z.object({ files: fileCount, before: byteSize, after: byteSize })
});

export const DiffSummarySchema = z.object({
	id: reportId,
	/** The source in plain words: "Uncommitted changes". */
	title: message,
	/** The repository's folder name. */
	repository: message,
	/** The folder the diff was opened in, to open something else of its repository. */
	directory: absolutePath,
	state: z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('open') }),
		z.object({ kind: z.literal('closed'), reason: message })
	]),
	lastActivityAt: timestamp,
	size: DiffSizeSchema,
	/** In words, tests apart: "3 files changed, 40 lines added and 12 removed, plus 6 added in tests". */
	sizeText: message,
	/** Its binary files, or null when they could not be counted. */
	binary: BinaryFilesSchema.nullable(),
	/** In words, "1 binary file added (12 KB)"; null when there are none or they are not known. */
	binaryText: message.nullable(),
	progress: z.object({
		counted: unitCount,
		reviewed: unitCount,
		ignored: unitCount,
		uncategorised: unitCount
	}),
	/** In words: "12 of 42 changes reviewed". */
	progressText: message,
	/** How many files could not be included. */
	leftOut: fileCount,
	/** Which version of its files it shows. */
	version,
	/** For a Delve of a pull request, the link to it on GitHub; null for any other source. */
	pullRequest: z
		.object({
			/** Made from the pull request's identity, never taken from GitHub. */
			address: parsed(z.string(), parsePullRequestAddress),
			/** Unknown until an older Delve is next checked. */
			status: z.enum(['draft', 'open', 'closed', 'merged']).nullable(),
			/** "Pull request #12 on GitHub". */
			text: message
		})
		.nullable(),
	/**
	 * What it takes on disk (DESIGN 9.1), estimates, once measured, on the list
	 * of Delves and the Storage page; null until then and everywhere else.
	 */
	disk: z
		.object({
			/** What deleting it frees. */
			own: byteSize,
			/** What it shares with other Delves of its repository. */
			shared: byteSize,
			/** "About 40 MB on disk". */
			text: message,
			/** Both figures in a sentence, for hovering over `text`. */
			inFull: message,
			/** What deleting it frees, and when: "Deleting it frees about 40 MB on disk within about an hour." */
			deleting: message
		})
		.nullable()
});
export type DiffSummary = z.output<typeof DiffSummarySchema>;

/** What an update did, as a page or the command says it. */
export const UpdateViewSchema = z.object({
	/** The version it made. */
	version,
	filesChanged: fileCount,
	filesGone: fileCount,
	newToReview: unitCount,
	newIgnored: unitCount,
	gone: unitCount,
	reviewedBefore: unitCount,
	reviewedKept: unitCount,
	/** In words: "2 files changed: 14 changes new to review. …" */
	text: message
});
export type UpdateView = z.output<typeof UpdateViewSchema>;

/** Something to open, as the start page's choice offers it. */
export const CandidateSchema = z.object({
	source,
	/** In plain words, with its size: "Uncommitted changes (12 files)". */
	description: message
});
export type Candidate = z.output<typeof CandidateSchema>;

/** A source to offer instead, such as the commit the changes went into. */
export const NextSourceSchema = z.object({ source, offer: message });
export type NextSourceOffer = z.output<typeof NextSourceSchema>;

const OpenedSchema = z.object({
	kind: z.literal('opened'),
	diff: DiffSummarySchema,
	/** It was open already and has been resumed. */
	resumed: z.boolean(),
	/** Resumed and brought up to date with its files: what the update did. */
	update: UpdateViewSchema.nullable()
});

const NothingToReviewSchema = z.object({
	kind: z.literal('nothing'),
	/** The source in plain words, when one was asked for. */
	source: message.nullable(),
	/** Why there is nothing, and what to do instead. */
	reason: message,
	/** Files that could not be included, which may be why it looks empty. */
	leftOut: z.array(message),
	/** What to offer instead, when it can be told. */
	next: NextSourceSchema.nullable(),
	/** Other sources that could still be opened. */
	candidates: z.array(CandidateSchema)
});

/** GET /api/diffs: every diff, most recently active first. */
export const DiffListSchema = z.object({
	/** The daemon's time, for "5 minutes ago". */
	now: timestamp,
	diffs: z.array(
		z.discriminatedUnion('kind', [
			DiffSummarySchema.extend({
				kind: z.literal('diff'),
				branches: z
					.object({
						base: parsed(z.string(), parseGitHubBranchName),
						head: parsed(z.string(), parseGitHubBranchName).nullable()
					})
					.nullable()
			}),
			z.object({
				kind: z.literal('damaged'),
				/** Null when even its id cannot be read; such an entry cannot be deleted from here. */
				id: reportId.nullable(),
				problem: message
			})
		])
	),
	/**
	 * The repositories of the diffs listed, each once, in the list's order: where
	 * "Choose commits or a branch" can open something new without a terminal.
	 */
	repositories: z.array(
		z.object({
			/** The repository's folder name. */
			repository: message,
			directory: absolutePath,
			/** Another repository listed has the same folder name. */
			sameName: z.boolean(),
			/** Its folder is still there. */
			there: z.boolean()
		})
	)
});
export type DiffList = z.output<typeof DiffListSchema>;

/** GET /api/storage: what diff delver takes on disk (DESIGN 9.1), as last measured. */
export const StorageSchema = z.object({
	/** The database's size on disk, exactly, with when: "1.2 MB on disk, measured just now", or "Not measured yet". */
	databaseText: message,
	/** What diff delver kept of the code it read (DESIGN 8.7), exactly, with when, or "Not measured yet". */
	codeText: message,
	/** Each repository's store, the largest first, then those not measured yet. */
	stores: z.array(
		z.object({
			/** The repository it holds, by its folder name. */
			repository: message,
			/** Its size on disk, exactly, with when it was measured, or "Not measured yet". */
			sizeText: message,
			/** Its Delves, with what each takes in it; those that free most first. */
			delves: z.array(DiffSummarySchema)
		})
	)
});
export type Storage = z.output<typeof StorageSchema>;
export type ListedDiff = DiffList['diffs'][number];
export type ListedRepository = DiffList['repositories'][number];

/** POST /api/start: what `diff-delver` with no arguments opens in a folder. */
export const StartRequestSchema = z.object({ directory: absolutePath });
export type StartRequest = z.input<typeof StartRequestSchema>;

export const StartResponseSchema = z.discriminatedUnion('kind', [
	OpenedSchema,
	/** What it would have opened could not be opened: `problem` says why. */
	z.object({
		kind: z.literal('failed'),
		source,
		/** The source in plain words. */
		description: message,
		problem: message,
		/** Other sources that could be opened instead. */
		candidates: z.array(CandidateSchema)
	}),
	z.object({
		kind: z.literal('choose'),
		repository: message,
		candidates: z.array(CandidateSchema)
	}),
	NothingToReviewSchema
]);
export type StartResponse = z.output<typeof StartResponseSchema>;

/** POST /api/open: one source in a folder. */
export const OpenRequestSchema = z.object({ directory: absolutePath, source: z.string() });
export type OpenRequest = z.input<typeof OpenRequestSchema>;

export const OpenResponseSchema = z.discriminatedUnion('kind', [
	OpenedSchema,
	NothingToReviewSchema
]);
export type OpenResponse = z.output<typeof OpenResponseSchema>;

/** GET /api/suggest?directory=…: what could be opened in a folder, without opening anything. */
export const SuggestResponseSchema = z.object({
	repository: message,
	/**
	 * The source that was asked for, when one was: `problem` says why it cannot be
	 * opened, or is null when it can, and then `changes` says whether it has
	 * anything to review.
	 */
	asked: z.object({ problem: message.nullable(), changes: z.boolean() }).nullable(),
	suggestion: z.discriminatedUnion('kind', [
		z.object({
			kind: z.literal('one'),
			candidate: CandidateSchema,
			others: z.array(CandidateSchema)
		}),
		z.object({ kind: z.literal('choose'), candidates: z.array(CandidateSchema) }),
		z.object({ kind: z.literal('nothing'), reason: message, candidates: z.array(CandidateSchema) })
	])
});
export type SuggestResponse = z.output<typeof SuggestResponseSchema>;
