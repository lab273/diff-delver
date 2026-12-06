<!--
	What a Delve's dock holds (`OverallReview.svelte`): finishing the review, the
	draft's comments, the threads of earlier reviews, the questions for the agent
	asked on another version and the agent's notes. As of a finished review
	it is drawn only when something had been said.
-->
<script lang="ts">
	import type { DraftCommentView, EarlierThreadView } from '#lib/api/schemas.ts';
	import type { PullRequestRef } from '#lib/core/github/pull-request.ts';
	import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
	import { describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import AgentNote from './AgentNote.svelte';
	import AgentNotes from './AgentNotes.svelte';
	import AgentRequest from './AgentRequest.svelte';
	import CommentList from './CommentList.svelte';
	import type { CommentPlace, Comments, Writing } from './comments.svelte.ts';
	import EarlierThreads from './EarlierThreads.svelte';
	import FinishReview from './FinishReview.svelte';
	import OverallReview from './OverallReview.svelte';
	import type { Viewer } from './viewer.svelte.ts';
	import { untrack } from 'svelte';

	let {
		viewer,
		comments,
		pullRequest,
		canReview,
		writable,
		asOf,
		expanded,
		byFile,
		onexpand,
		next,
		onnext,
		onfinish,
		onlisted,
		onthread,
		onlines,
		onfinished,
		showNewer,
		control = $bindable(),
		height = $bindable(0),
		bodyHeight = $bindable(0)
	}: {
		viewer: Viewer;
		comments: Comments;
		/** The pull request the Delve follows, to post its reviews to. */
		pullRequest: PullRequestRef | undefined;
		canReview: boolean;
		/** Whether the Delve is open and shown as it is now. */
		writable: boolean;
		/** The finished review the page shows the Delve as of. */
		asOf: ReviewNumber | undefined;
		expanded: boolean;
		/** The diff's lines are not shown, as in the list of files. */
		byFile: boolean;
		onexpand: (expanded: boolean) => void;
		next: 'start' | 'next' | 'finish' | undefined;
		onnext: (collapseDock: boolean) => void;
		onfinish: () => void;
		/** Goes to what the list of the draft's comments lists. */
		onlisted: (place: CommentPlace, what: DraftCommentView | Writing) => void;
		onthread: (thread: EarlierThreadView) => void;
		/** Goes to lines of the version shown, then puts the keyboard on what the selector finds there. */
		onlines: (anchor: CommentPlace['anchor'], focus: string) => void;
		onfinished: () => void;
		showNewer: () => void;
		/** The list of comments' heading, which takes the keyboard when what had it is gone. */
		control?: HTMLElement | undefined;
		height?: number;
		/** How tall its open body is, which on a narrow window opens down over the page. */
		bodyHeight?: number;
	} = $props();

	const summary = $derived(viewer.summary);
	const open = $derived(summary.state.kind === 'open');

	// Each read of the Delve as open, by its frame, a refresh or a tick, is a new
	// summary: sent after a refusal because it was closed, it takes the refusal
	// back and saves the overall review's words refused so again.
	$effect(() => {
		if (summary.state.kind === 'open') {
			untrack(() => {
				comments.readOpen(viewer.summarySentAt);
			});
		}
	});
	const waiting = $derived(viewer.notes.filter((n) => !n.dismissed).length);
	const shown = $derived(canReview && viewer.threads.length > 0);
	const otherVersions = $derived(viewer.requests.filter((r) => r.version !== viewer.version));
	/**
	 * The agent's notes and the questions for it on lines the page does not
	 * draw: in the changes since a review, in a file that did not change since
	 * or on lines this version deletes, which it draws as earlier code, read
	 * only (DESIGN 6.5); and in a Markdown file drawn rendered (DESIGN 8.4),
	 * whose source going to them shows.
	 */
	const listsUndrawn = $derived(viewer.since !== undefined || viewer.markdownRendered);
	const undrawnNotes = $derived(
		!listsUndrawn || !viewer.showNotes
			? []
			: viewer.notes.filter((n) => !n.dismissed && !viewer.drawsAt(n.anchor))
	);
	const undrawnRequests = $derived(
		!listsUndrawn
			? []
			: viewer.requests.filter(
					(r) =>
						r.version === viewer.version && r.anchor.kind === 'lines' && !viewer.drawsAt(r.anchor)
				)
	);
	const navigationOnly = $derived(asOf !== undefined && !shown && otherVersions.length === 0);
	const drawn = $derived(!navigationOnly || next !== undefined);

	$effect(() => {
		if (!drawn) {
			height = 0;
			bodyHeight = 0;
		}
	});
</script>

{#snippet goTo(anchor: CommentPlace['anchor'], focus: string, what: string)}
	<p class="go-to">
		<button
			type="button"
			class="small"
			aria-label="Go to the lines of {what}"
			onclick={() => {
				onlines(anchor, focus);
			}}
		>
			Go to its lines
		</button>
	</p>
{/snippet}

{#if drawn}
	<OverallReview
		id={summary.id}
		{comments}
		{open}
		{canReview}
		expanded={expanded && !navigationOnly}
		{navigationOnly}
		notesWaiting={asOf === undefined ? waiting : 0}
		earlierOpen={shown
			? viewer.threads.filter(
					(t) => t.status !== 'resolved' && comments.resolutionOf(t.id) !== true
				).length
			: 0}
		questions={otherVersions.length}
		{asOf}
		{onexpand}
		{next}
		onnext={() => {
			onnext(!navigationOnly);
		}}
		{onfinish}
		bind:height
		bind:bodyHeight
	>
		{#snippet drafts()}
			{#key summary.id}
				<CommentList
					{comments}
					version={summary.version}
					{open}
					diffHidden={byFile}
					{showNewer}
					ongo={onlisted}
					drawsAt={viewer.drawsAt}
					reachesAt={viewer.reachesAt}
					bind:control
				/>
			{/key}
		{/snippet}
		{#snippet earlier()}
			{#if shown}
				<EarlierThreads
					threads={viewer.threads}
					drawsAt={viewer.drawsAt}
					reachesAt={viewer.reachesAt}
					{comments}
					shown={viewer.version}
					act={writable}
					{asOf}
					ongo={onthread}
					{showNewer}
				/>
			{/if}
			{#if otherVersions.length > 0}
				<section class="other-requests" aria-labelledby="other-requests-heading">
					<h3 id="other-requests-heading">Questions for the agent on other versions</h3>
					{#each otherVersions as request (request.id)}
						<p class="asked-on muted">Asked on version {request.version}</p>
						<AgentRequest {request} {viewer} {comments} act={canReview && writable} />
					{/each}
				</section>
			{/if}
		{/snippet}
		{#snippet notes()}
			{#if undrawnNotes.length > 0 || undrawnRequests.length > 0}
				<section class="other-requests" aria-labelledby="undrawn-heading">
					{#if viewer.since === undefined}
						<h3 id="undrawn-heading">Not drawn while Markdown is rendered</h3>
						<p class="muted">
							Their lines are in a Markdown file drawn rendered. Go to its lines shows its source.
						</p>
					{:else}
						<h3 id="undrawn-heading">Not drawn in the changes since</h3>
						<p class="muted">
							Their lines are in a file that did not change since, or are lines this version
							deletes, which the changes since show as earlier code, read only. Show the whole diff
							to see them at their lines.
						</p>
					{/if}
					{#each undrawnNotes as note (note.id)}
						<AgentNote
							{note}
							act={canReview && writable}
							ondismiss={async () => {
								const refusal = await viewer.changeNotes({ action: 'dismiss', note: note.id });
								return refusal === undefined ? undefined : comments.refused(refusal);
							}}
							onpromote={async () => {
								const refusal = await viewer.changeNotes({ action: 'promote', note: note.id });
								if (refusal !== undefined) return comments.refused(refusal);
								await comments.load();
								return undefined;
							}}
						/>
						{#if viewer.reachesAt(note.anchor)}
							{@render goTo(
								note.anchor,
								`[data-agent-note="${String(note.id)}"]`,
								`the agent note on ${shownPath(note.anchor.path)}, ${describeCommentLines(note.anchor)}`
							)}
						{/if}
					{/each}
					{#each undrawnRequests as request (request.id)}
						<AgentRequest {request} {viewer} {comments} act={canReview && writable} />
						{#if request.anchor.kind === 'lines' && viewer.reachesAt(request.anchor)}
							{@render goTo(
								request.anchor,
								`[data-agent-request="${String(request.id)}"]`,
								`the question for the agent on ${shownPath(request.anchor.path)}, ${describeCommentLines(request.anchor)}`
							)}
						{/if}
					{/each}
				</section>
			{/if}
			{#if asOf === undefined && (viewer.notes.length > 0 || viewer.notesPromoted > 0 || viewer.earlierNotes !== null)}
				<AgentNotes
					{waiting}
					dismissed={viewer.notes.filter((n) => n.dismissed).length}
					promoted={viewer.notesPromoted}
					earlier={viewer.earlierNotes}
					act={canReview && writable}
					onrestore={async () => {
						const refusal = await viewer.changeNotes({ action: 'bring-back' });
						return refusal === undefined ? undefined : comments.refused(refusal);
					}}
				/>
			{/if}
		{/snippet}
		{#snippet finishing()}
			{#key summary.id}
				<FinishReview
					id={summary.id}
					{pullRequest}
					{comments}
					version={summary.version}
					{open}
					{onfinished}
				/>
			{/key}
		{/snippet}
	</OverallReview>
{/if}

<style>
	.other-requests {
		margin-block: var(--space-12);
	}

	.go-to {
		margin: 0 var(--space-12) var(--space-12);
	}

	.asked-on {
		margin: var(--space-8) 0 0;
		font-size: var(--size-small);
	}
</style>
