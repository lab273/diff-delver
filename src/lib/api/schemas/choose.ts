/**
 * The choose page: a repository's branches, a branch's commits, the size of
 * a run of them, asking its remotes, and its open pull requests.
 */
import { z } from 'zod';
import { parseCommitId } from '#lib/core/commit-id.tiny.ts';
import { parseBranchRef } from '#lib/core/history/branch-ref.tiny.ts';
import { parseRemoteName } from '#lib/core/history/remote-name.tiny.ts';
import { parseCommitCount } from '#lib/core/history/commit-count.tiny.ts';
import { parseBranchCount } from '#lib/core/history/branch-count.tiny.ts';
import { parseSubjectLine } from '#lib/core/history/subject-line.tiny.ts';
import { parseAuthorName } from '#lib/core/history/author-name.tiny.ts';
import { parsed, absolutePath, timestamp, message, source } from './fields.ts';
import { flagInQuery } from './search.ts';
import { DiffSizeSchema, BinaryFilesSchema } from './delves.ts';

const commitId = parsed(z.string(), parseCommitId);
const branchRef = parsed(z.string(), parseBranchRef);
const remoteName = parsed(z.string(), parseRemoteName);
const commitCount = parsed(z.number(), parseCommitCount);

/** GET /api/history?directory=…&find=…: a repository's branches, and when it last fetched. */
export const HistoryQuerySchema = z.object({
	directory: absolutePath,
	/** Only branches whose name holds this, in any case. */
	find: z.string().default('')
});
export type HistoryQuery = z.output<typeof HistoryQuerySchema>;

export const HistorySchema = z.object({
	/** The daemon's time, for "2 days ago". */
	now: timestamp,
	repository: message,
	/** The branch the others are compared with; null when none can be told. */
	main: branchRef.nullable(),
	/** The branches to show: the checked-out one first, then the most recently changed. */
	branches: z.array(
		z.object({
			ref: branchRef,
			/** When its newest commit was made; null when git cannot read a time from it. */
			committedAt: timestamp.nullable(),
			current: z.boolean(),
			main: z.boolean(),
			/** Commits the main branch lacks; null with no main branch. */
			ahead: commitCount.nullable()
		})
	),
	/** How many branches match, shown or not. */
	matching: parsed(z.number(), parseBranchCount),
	/** The repository has no commits yet: no branch, and nothing checked out. */
	noCommits: z.boolean(),
	remotes: z.array(remoteName),
	/** Its remote on GitHub, whose pull requests the page offers to list; null for none. */
	gitHub: z.object({ remote: remoteName, repository: z.string() }).nullable(),
	lastFetch: z.discriminatedUnion('kind', [
		z.object({ kind: z.literal('no-remote') }),
		z.object({ kind: z.literal('never'), remotes: z.array(remoteName) }),
		z.object({ kind: z.literal('fetched'), at: timestamp, remotes: z.array(remoteName) })
	])
});
export type HistoryView = z.output<typeof HistorySchema>;
export type BranchView = HistoryView['branches'][number];

/**
 * GET /api/history/commits?directory=…&branch=…&from=…&onMain=…: a page of a
 * branch's commits. `from` and `onMain` are the `next` of the page before.
 */
export const CommitsQuerySchema = z.object({
	directory: absolutePath,
	branch: branchRef,
	/** Where the page starts; the branch's newest commit when absent. */
	from: commitId.optional(),
	/** Whether the main branch has `from`, as the page before said: then it has all that follow. */
	onMain: flagInQuery.optional()
});
export type CommitsQuery = z.output<typeof CommitsQuerySchema>;

/** A commit's or a run's size, its tests told by their paths, with its binary files as a Delve's. */
const CommitSizeSchema = DiffSizeSchema.extend({
	/** Its binary files, or null when they could not be counted. */
	binary: BinaryFilesSchema.nullable(),
	/** In words, "1 binary file added (12 KB)"; null when there are none or they are not known. */
	binaryText: message.nullable()
});

export const CommitsSchema = z.object({
	commits: z.array(
		z.object({
			commit: commitId,
			parent: z.discriminatedUnion('kind', [
				z.object({ kind: z.literal('commit'), commit: commitId }),
				z.object({ kind: z.literal('none') }),
				z.object({ kind: z.literal('not-downloaded') })
			]),
			merge: z.boolean(),
			subject: parsed(z.string(), parseSubjectLine),
			author: parsed(z.string(), parseAuthorName),
			/** When it was made; null when git cannot read a time from it. */
			committedAt: timestamp.nullable(),
			/** Against its first parent; null when it could not be measured without downloading. */
			size: CommitSizeSchema.nullable(),
			/** Whether the main branch has it too. */
			onMain: z.boolean()
		})
	),
	/** Where the next page starts, and whether the main branch has that commit; null after the last. */
	next: z.object({ commit: commitId, onMain: z.boolean() }).nullable()
});
export type CommitsView = z.output<typeof CommitsSchema>;
export type CommitView = CommitsView['commits'][number];

/** GET /api/history/size?directory=…&from=…&to=…: the size of a run of commits, `from` absent for nothing before. */
export const RunSizeQuerySchema = z.object({
	directory: absolutePath,
	from: commitId.optional(),
	to: commitId
});
export type RunSizeQuery = z.output<typeof RunSizeQuerySchema>;

export const RunSizeSchema = z.object({ size: CommitSizeSchema.nullable() });
export type RunSizeView = z.output<typeof RunSizeSchema>;

/** POST /api/history/check: asks the repository's remotes what they have. Only when the person asks. */
export const RemoteCheckRequestSchema = z.object({ directory: absolutePath });
export type RemoteCheckRequest = z.input<typeof RemoteCheckRequestSchema>;

export const RemoteCheckSchema = z.object({
	remotes: z.array(
		z.discriminatedUnion('kind', [
			z.object({
				kind: z.literal('compared'),
				remote: remoteName,
				/** Branches, by their name on the remote, with commits this copy has not fetched. */
				changed: z.array(z.string()),
				/** Branches on the remote this copy has never fetched. */
				added: z.array(z.string())
			}),
			z.object({ kind: z.literal('failed'), remote: remoteName, problem: message })
		])
	)
});
export type RemoteCheckView = z.output<typeof RemoteCheckSchema>;

/**
 * POST /api/history/pull-requests: the repository's open pull requests on
 * GitHub, a network call made only when the person opens the list.
 */
export const PullRequestsRequestSchema = z.object({ directory: absolutePath });
export type PullRequestsRequest = z.input<typeof PullRequestsRequestSchema>;

export const PullRequestsSchema = z.object({
	/** The repository on GitHub, as GitHub names it: `owner/name`. */
	repository: z.string(),
	/** What the list says of itself: how many, in which repository, and what to do. */
	summary: message,
	pulls: z.array(
		z.object({
			/** Its address, which opens it. */
			source,
			number: z.number().int().positive(),
			/** `#12 Add a discount rate`, with what cannot be seen written out. */
			title: message,
			/** Who opened it, from which branch into which, and when it was updated. */
			details: message,
			draft: z.boolean()
		})
	),
	/** Whether GitHub has more than were listed. */
	more: z.boolean()
});
export type PullRequestsView = z.output<typeof PullRequestsSchema>;
export type PullRequestView = PullRequestsView['pulls'][number];
