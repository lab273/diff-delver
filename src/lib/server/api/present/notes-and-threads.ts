/**
 * The reviewer's questions for the agent, the agent's notes, and the threads
 * of earlier reviews with their changes, as the API gives them.
 */
import {
	type AgentRequest,
	type DelveAsked,
	describeRequestAnchor,
	isOpenRequest,
	requestPrompt
} from '#lib/core/review/agent-request.ts';
import type {
	AgentRequestView,
	EarlierThreadView,
	AgentNoteView,
	ThreadChangeView,
	ThreadChangeLineView
} from '#lib/api/schemas.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import { agentPath } from '#lib/core/diff/agent-text.ts';
import type { EarlierThread } from '#lib/core/review/threads.ts';
import type { AgentNote } from '#lib/core/review/agent-note.ts';
import type { ThreadChangeContent } from '../../reports/index.ts';
import type { ThreadChangeOutcome, ThreadChangeBlock } from '#lib/core/review/thread-change.ts';
import type { DiffLine } from '#lib/core/diff/file-diff.ts';

/** The reviewer's questions for the agent as a page draws them: cancelled ones are gone. */
export function requestsView(
	requests: readonly AgentRequest[],
	delve: DelveAsked
): AgentRequestView[] {
	return requests
		.filter((request) => request.status !== 'cancelled')
		.map((request) => ({
			id: request.id,
			version: request.version,
			anchor:
				request.anchor.kind === 'section'
					? request.anchor
					: { ...request.anchor, path: escapedRepoPath(request.anchor.path) },
			about: reviewerMessage(describeRequestAnchor(request.anchor)),
			question: request.question,
			status: request.status,
			promoted: request.promoted,
			promotable: request.anchor.kind === 'lines' && request.answers.length > 0,
			prompt: isOpenRequest(request.status) ? requestPrompt(delve, request, agentPath) : null,
			answers: request.answers.map((answer) => ({
				body: answer.body,
				excerpts: answer.excerpts.map((excerpt) => ({
					path: escapedRepoPath(excerpt.path),
					side: excerpt.side,
					first: excerpt.first,
					last: excerpt.last,
					lines: [...excerpt.lines],
					more: Math.max(0, excerpt.last - excerpt.first + 1 - excerpt.lines.length)
				}))
			}))
		}));
}

/** The threads of earlier reviews as a page draws them. */
export function threadsView(threads: readonly EarlierThread[]): EarlierThreadView[] {
	return threads.map((t) => ({
		id: t.id,
		kind: t.kind,
		status: t.status,
		at: t.at === undefined ? null : { ...t.at, path: escapedRepoPath(t.at.path) },
		messages: t.messages.map((m) => ({
			review: m.review,
			kind: m.kind,
			version: m.version,
			anchor: { ...m.anchor, path: escapedRepoPath(m.anchor.path) },
			body: m.body,
			writtenAt: m.writtenAt
		})),
		quoted: [...t.quoted]
	}));
}

/** How many of a version's notes were promoted into a review, which `notesView` leaves out. */
export function promotedNotes(notes: readonly AgentNote[]): number {
	return notes.filter((note) => note.state === 'promoted').length;
}

/** The agent's notes as a page draws them: promoted ones are the reviewer's comments by then. */
export function notesView(notes: readonly AgentNote[]): AgentNoteView[] {
	return notes
		.filter((note) => note.state !== 'promoted')
		.map((note) => ({
			id: note.id,
			label: note.label,
			anchor: { ...note.anchor, path: escapedRepoPath(note.anchor.path) },
			text: note.text,
			dismissed: note.state === 'dismissed'
		}));
}

/** A thread's change (DESIGN 6.5) as the API gives it. */
export function threadChangeView(content: ThreadChangeContent): ThreadChangeView {
	const { change, earlier } = content;
	return {
		from: content.from,
		earlier: earlier === undefined ? null : { ...earlier, path: escapedRepoPath(earlier.path) },
		change: threadChangeKindView(change)
	};
}

function threadChangeKindView(change: ThreadChangeOutcome): ThreadChangeView['change'] {
	const blocks = (
		drawn: readonly ThreadChangeBlock[]
	): Extract<ThreadChangeView['change'], { kind: 'changed' }>['blocks'] =>
		drawn.map((block) =>
			block.kind === 'hidden'
				? { kind: 'hidden', old: block.old, new: block.new }
				: { kind: 'lines', lines: block.lines.map(threadChangeLineView) }
		);
	switch (change.kind) {
		case 'changed':
			return { kind: 'changed', blocks: blocks(change.blocks) };
		case 'now':
			return { kind: 'now', blocks: blocks(change.blocks), lines: change.lines };
		case 'before':
			return { kind: 'before', blocks: blocks(change.blocks), why: change.why };
		case 'same':
			return { kind: 'same', side: change.side };
		case 'kept':
		case 'not-text':
		case 'unrelated':
		case 'gone':
		case 'later':
			return { kind: change.kind };
	}
}

function threadChangeLineView(line: DiffLine): ThreadChangeLineView {
	switch (line.kind) {
		case 'context':
			return { kind: 'context', old: line.old, new: line.new, text: line.text };
		case 'deleted':
			return { kind: 'deleted', old: line.old, text: line.text };
		case 'added':
			return { kind: 'added', new: line.new, text: line.text };
	}
}
