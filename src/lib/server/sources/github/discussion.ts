/**
 * Existing public comments on a pull request. GitHub lists conversation,
 * reviews and comments on code separately. Only the known endpoints are
 * requested, never an address supplied by a comment or a pagination header.
 */
import { z } from 'zod';
import type { DiscussionView } from '#lib/api/schemas.ts';
import type { CommitId } from '#lib/core/commit-id.tiny.ts';
import { pullRequestAuthorOf } from '#lib/core/github/github-author.tiny.ts';
import type { PullRequestRef } from '#lib/core/github/pull-request.ts';
import { visibleText } from '#lib/core/hidden-characters.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseTimestamp, type Timestamp } from '#lib/core/timestamp.tiny.ts';
import type { GitHubAccess } from './github-access.ts';
import { ask, refusal, repositoryPath } from './github-api.ts';
import type { GitHubApiError } from './github-error.ts';

type Comment = DiscussionView['comments'][number];
const line = z.int().positive().transform(lineNumberOf).nullish();
const entry = z.object({
	id: z.int().positive(),
	user: z.unknown().transform(pullRequestAuthorOf),
	body: z.string().nullable(),
	created_at: z.string().optional(),
	submitted_at: z.string().nullish(),
	state: z.string().optional(),
	path: z.string().optional(),
	side: z.enum(['LEFT', 'RIGHT']).nullish(),
	line,
	start_line: line,
	original_line: line,
	position: z.number().nullish(),
	commit_id: z.string().nullish()
});

function location(row: z.output<typeof entry>, head: CommitId | undefined): Comment['location'] {
	const path = parseRepoPath(row.path ?? '');
	if (!path.ok) return null;
	const current =
		row.position !== null && row.line != null && head !== undefined && row.commit_id === head;
	return {
		path: escapedRepoPath(path.value),
		side: row.side == null ? null : row.side === 'LEFT' ? 'old' : 'new',
		first: row.start_line ?? null,
		last: row.line ?? row.original_line ?? null,
		current
	};
}

function agentOf(login: string): Comment['agent'] {
	switch (login.toLowerCase()) {
		case 'chatgpt-codex-connector[bot]':
		case 'codex[bot]':
			return 'Codex';
		case 'claude[bot]':
		case 'claude-code[bot]':
			return 'Claude';
		default:
			return null;
	}
}

/** Stop even if a busy pull request keeps getting new replies as we read. */
const PAGES_PER_LIST = 3;

export async function readDiscussion(
	access: GitHubAccess,
	ref: PullRequestRef,
	version: RevisionNumber,
	head: CommitId | undefined,
	now: Timestamp
): Promise<Result<DiscussionView, GitHubApiError>> {
	const { repository } = ref;
	const token = await access.token(repository.host);
	const root = repositoryPath(repository);
	const pull = `${root}/pulls/${String(ref.number)}`;
	const comments: Comment[] = [];
	let more = false;
	const lists: { kind: Comment['kind']; path: string; prefix: string }[] = [
		{
			kind: 'Conversation',
			path: `${root}/issues/${String(ref.number)}/comments`,
			prefix: '#issuecomment-'
		},
		{ kind: 'Review', path: `${pull}/reviews`, prefix: '#pullrequestreview-' },
		{ kind: 'Inline', path: `${pull}/comments`, prefix: '#discussion_r' }
	];
	for (const list of lists) {
		for (let page = 1; page <= PAGES_PER_LIST; page++) {
			const result = await ask(
				access,
				repository,
				`${list.path}?per_page=100&page=${String(page)}`,
				token
			);
			if (!result.ok) return result;
			const answer = result.value;
			if (answer.status !== 200) return err(refusal(answer, repository, token, now));
			const rows = z.array(entry).safeParse(answer.body);
			if (!rows.success)
				return err({
					kind: 'GitHubAnswerUnreadable',
					host: repository.host,
					status: answer.status
				});
			for (const row of rows.data) {
				if (row.state === 'PENDING') continue;
				const body = (row.body ?? '')
					.replace(/<!-- diff delver: review \d+ of [\w-]+, [a-f0-9]{32} -->\s*$/, '')
					.trim();
				if (!body) continue;
				const at = parseTimestamp(Date.parse(row.submitted_at ?? row.created_at ?? ''));
				if (!at.ok)
					return err({
						kind: 'GitHubAnswerUnreadable',
						host: repository.host,
						status: answer.status
					});
				const login =
					row.user.kind === 'account'
						? row.user.login
						: row.user.kind === 'deleted'
							? 'Deleted account'
							: 'Unknown account';
				comments.push({
					kind: list.kind,
					author: reviewerMessage(visibleText(login)),
					agent: agentOf(login),
					body: reviewerMessage(body.split(/\r?\n/).map(visibleText).join('\n')),
					at: at.value,
					fragment: list.prefix + String(row.id),
					location: list.kind === 'Inline' ? location(row, head) : null
				});
			}
			if (!/rel="next"/.test(answer.headers.get('link') ?? '')) break;
			if (page === PAGES_PER_LIST) more = true;
		}
	}
	comments.sort((a, b) => b.at - a.at);
	return ok({ version, now, more, comments });
}
