<!--
	Every comment and flag of the reviewer's draft, in one place in the
	draft's footer (`OverallReview.svelte`), drawn while it is open: how many there are, each with its file, its lines and when it was written, on
	whichever version it was written; and whatever is being written whose lines
	are not on the page, so it is never out of reach, questions for the agent
	among them, which can be discarded here or moved by asking on a line.
-->
<script lang="ts">
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import CommentBox from './CommentBox.svelte';
	import SavedComment from './SavedComment.svelte';
	import type { DraftCommentView } from '#lib/api/schemas.ts';
	import { describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import { describeDraftComments } from '#lib/core/review/overall-review.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import VisibleText from '#lib/ui/VisibleText.svelte';
	import type { CommentPlace, Comments, Writing } from './comments.svelte.ts';

	let {
		comments,
		version,
		open,
		diffHidden,
		showNewer,
		ongo,
		drawsAt,
		reachesAt
	}: {
		comments: Comments;
		/** The version the page shows. */
		version: RevisionNumber;
		/** Whether the Delve is open. */
		open: boolean;
		/** The diff's lines are not shown, as in the list of files: every box waits here. */
		diffHidden: boolean;
		showNewer: () => void;
		/** Goes to lines of the version shown, in the diff: a saved comment's, or a box's. */
		ongo: (place: CommentPlace, what: DraftCommentView | Writing) => void;
		/**
		 * Whether lines of the version shown are drawn among the lines: not, in
		 * the changes since a review, on the side this version deletes, which
		 * are listed here in full with no way to them.
		 */
		drawsAt: (anchor: CommentPlace['anchor']) => boolean;
		/** Whether going to lines brings them into view, as in a Markdown file drawn rendered, whose source it shows. */
		reachesAt: (anchor: CommentPlace['anchor']) => boolean;
	} = $props();

	/** The list's heading, which takes the keyboard when what had it is gone. */
	let control = $state<HTMLElement>();

	const headingId = $props.id();
	const saved = $derived(comments.saved);
	/** What is being written and has no place among the lines on the page now. */
	const waiting = $derived(
		comments.writing.filter(
			(w) => w.inList === 0 && w.inPanel === 0 && (diffHidden || w.inDiff === 0)
		)
	);
	/** Questions for the agent being written whose box is not on the page: on another version, or the diff hidden. */
	const asksAway = $derived(
		comments.asks.filter(
			(ask) =>
				ask.worthKeeping &&
				(diffHidden || ask.place.version !== version || !drawsAt(ask.place.anchor))
		)
	);
	/** What is being written under its lines, or under a declaration's row, somewhere in the diff: a way back to each. */
	const underLines = $derived(
		comments.writing.filter((w) => w.inPanel > 0 || (!diffHidden && w.inDiff > 0))
	);
</script>

<section class="comments" aria-labelledby={headingId}>
	<h3 id={headingId} tabindex="-1" bind:this={control}>
		Draft comments{saved === undefined
			? ''
			: comments.flagCount === 0
				? ` (${String(comments.commentCount)})`
				: `: ${describeDraftComments(comments.commentCount, comments.flagCount)}`}
	</h3>
	{#if underLines.length > 0}
		<ul class="unsaved bare" aria-label="Comments not saved yet">
			{#each underLines as writing (writing.key)}
				{@const lines = describeCommentLines(writing.place.anchor)}
				<li>
					<span>Not saved yet:</span>
					<span class="path"><PathText path={writing.place.anchor.path} /></span>
					<span>{lines}</span>
					<button
						type="button"
						class="small"
						aria-label="Go to the comment you are writing: {shownPath(
							writing.place.anchor.path
						)}, {lines}"
						onclick={() => {
							ongo(writing.place, writing);
						}}
					>
						Go to it
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if asksAway.length > 0}
		<ul class="unsaved bare" aria-label="Questions for the agent not asked yet">
			{#each asksAway as ask (ask.key)}
				{@const lines = describeCommentLines(ask.place.anchor)}
				<li>
					<span>Question not asked yet:</span>
					<span class="path"><PathText path={ask.place.anchor.path} /></span>
					<span>{lines}, version {ask.place.version}</span>
					<span class="words">“<VisibleText text={ask.text.trim()} />”</span>
					<span class="muted keys-hint">
						To ask it, press <kbd>q</kbd> on a line: it moves there.
					</span>
					<span class="muted touch-hint">
						To ask it, tap <span class="with-numbers">the number of a line</span><span
							class="without-numbers"
						>
							beside a line
						</span><span class="without-gutter">a line outside a name</span> and choose Ask: it moves
						there.
					</span>
					<button
						type="button"
						class="small quiet"
						aria-label="Discard the question not asked yet on {shownPath(
							ask.place.anchor.path
						)}, {lines}"
						onclick={() => {
							comments.dropAsk(ask);
							control?.focus();
						}}
					>
						Discard
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	{#each waiting as writing (writing.key)}
		<CommentBox
			{comments}
			{writing}
			{version}
			{open}
			where="waiting"
			{showNewer}
			onclosed={() => {
				control?.focus();
			}}
		/>
	{/each}
	<div class="panel" aria-busy={comments.loading && saved === undefined}>
		{#if comments.problem !== ''}
			<p role="alert">{comments.problem}</p>
			<button type="button" onclick={() => void comments.load()}>Try again</button>
		{:else if saved === undefined}
			<p role="status">Loading your comments…</p>
		{:else if saved.length === 0}
			<p class="muted">
				No comments yet.
				<span class="keys-hint">
					To write one, press the number of a line in a file, or press <kbd>c</kbd> on a line. Drag
					over the numbers, or hold Shift with the arrow keys, to take several lines. To flag lines
					to look at again, press <kbd>f</kbd> on one.
				</span>
				<span class="touch-hint">
					To write one, or to flag lines to look at again, tap <span class="with-numbers">
						the number of a line
					</span><span class="without-numbers">beside a line</span><span class="without-gutter">
						a line outside a name
					</span> in a file.
				</span>
			</p>
		{:else}
			<ul class="bare">
				{#each saved as comment (comment.id)}
					<!-- A comment on a file the diff does not change is gone to in the file reader. -->
					{@const undrawn =
						comment.version === version && comment.fileInDiff && !reachesAt(comment.anchor)}
					<li>
						<SavedComment
							{comments}
							{comment}
							now={comments.now}
							shown={version}
							{open}
							listed
							{showNewer}
							undrawn={undrawn
								? 'The changes since do not draw its lines: they are in a file that did not change since, or are lines this version deletes. Show the whole diff to see it among them.'
								: undefined}
							ongo={undrawn
								? undefined
								: () => {
										ongo(comment, comment);
									}}
							ongone={() => {
								control?.focus();
							}}
						/>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</section>

<style>
	.comments {
		margin-block: var(--space-12);
	}

	.panel p {
		max-width: var(--measure);
	}

	.unsaved li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-8);
		margin-top: var(--space-8);
	}
</style>
