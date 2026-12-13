<!--
	One saved comment, as the reviewer reads it back: under its lines in the
	diff, or in the list of all comments. Its words are the reviewer's own and
	are drawn as plain text, line breaks kept: nothing in them is read as
	markup, so nothing in them can do anything.

	While the Delve is open its words can be changed in place, in the box they
	were written in, and it can be deleted, which asks first, as deleting does
	everywhere: nothing brings a deleted comment back.

	A flag is drawn the same way, marked as a flag in the page's colour for
	attention, with its words when the reviewer wrote some: they can be added
	or changed in the same box, and Clear takes it off at once, without asking,
	since flagging the lines again is one press.
-->
<script lang="ts">
	import type { DraftCommentView } from '#lib/api/schemas.ts';
	import { describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import { describeOtherVersion } from '#lib/core/review/comment-places.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import { tick } from 'svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import PathText from '#lib/ui/PathText.svelte';
	import CommentBox from './CommentBox.svelte';
	import CommentWords from './CommentWords.svelte';
	import type { Comments, NotDeleted } from './comments.svelte.ts';
	import { wordsOf } from './said.ts';
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
	import { handFocusTo } from './hand-focus.ts';

	let {
		comments,
		comment,
		now,
		shown,
		open,
		listed = false,
		panelRow,
		drawsBox = true,
		ongo,
		undrawn,
		showNewer,
		ongone
	}: {
		comments: Comments;
		comment: DraftCommentView;
		/** The daemon's time when the draft was read, to say how long ago; undefined, and it is not said. */
		now: Timestamp | undefined;
		/** The version the page shows. */
		shown: RevisionNumber;
		/** Whether the Delve is open, so the comment can be changed or deleted. */
		open: boolean;
		/** In the list of all comments, where it names its file and says when its lines are elsewhere. */
		listed?: boolean;
		/**
		 * Under a row of Declarations changed (DESIGN 8.7): the row, by its
		 * panel and its key there, where Edit opens the box.
		 */
		panelRow?: string | undefined;
		/**
		 * Under a row: whether its panel is open and on the screen, so a box
		 * opened there is drawn here; otherwise its lines draw it.
		 */
		drawsBox?: boolean;
		/** From the list: goes to its lines in the diff. Offered when they are in the version shown. */
		ongo?: (() => void) | undefined;
		/** From the list: why its lines are not drawn in the diff now, though they are in the version shown. */
		undrawn?: string | undefined;
		showNewer: () => void;
		/** After it was deleted and has gone: the keyboard needs somewhere to be. */
		ongone: () => void;
	} = $props();

	let article = $state<HTMLElement>();
	/** The box open on its words, wherever on the page it was opened. */
	const changing = $derived(comments.changing(comment));
	/** Where it is drawn: among the lines, in the list, or under a row of Declarations changed. */
	const drawnIn = $derived(listed ? 'list' : panelRow !== undefined ? 'panel' : 'lines');
	/** A box opened under a row whose panel draws it now; while none does, its lines draw it. */
	const underRow = $derived(changing?.openedIn === 'panel' && changing.inPanel > 0);
	/** Whether that box is drawn here: where Edit was pressed, so there is one box and not two. */
	const here = $derived.by(() => {
		if (changing === undefined) return false;
		switch (drawnIn) {
			case 'list':
				return changing.openedIn === 'list';
			case 'panel':
				return drawsBox && changing.openedIn === 'panel' && changing.panelRow === panelRow;
			case 'lines':
				return changing.openedIn === 'lines' || (changing.openedIn === 'panel' && !underRow);
		}
	});
	let asking = $state(false);
	let deleting = $state(false);
	let notDeleted = $state.raw<NotDeleted>();
	/** Why it was not deleted, while that is still true. */
	const notDeletedWords = $derived(wordsOf(notDeleted?.said));

	const flag = $derived(comment.kind === 'flag');
	/** A reply to a thread of an earlier review, drawn with its thread. */
	const reply = $derived(comment.replyTo !== null);
	/** What it is, as its buttons name it: "your comment", "your flag", "your reply". */
	const yours = $derived(flag ? 'your flag' : reply ? 'your reply' : 'your comment');

	async function remove(): Promise<void> {
		if (deleting) return;
		deleting = true;
		const refused = await comments.remove(comment, shown);
		deleting = false;
		asking = false;
		notDeleted = refused;
		await tick();
		if (refused === undefined) ongone();
	}

	const elsewhere = $derived(describeOtherVersion(comment.version, shown));

	const lines = $derived(describeCommentLines(comment.anchor));
	/** What it is on, as its buttons name it: its file too, in the list. */
	const name = $derived(listed ? `${shownPath(comment.anchor.path)}, ${lines}` : lines);
	/** "written 5 minutes ago", and "edited just now" once its words were changed. */
	const when = $derived.by(() => {
		if (now === undefined) return '';
		const written = `written ${describeTimeAgo(comment.writtenAt, now)}`;
		return comment.editedAt === null
			? written
			: `${written}, edited ${describeTimeAgo(comment.editedAt, now)}`;
	});
</script>

<article
	bind:this={article}
	class="comment card reviewer-voice"
	class:listed
	class:flag
	tabindex="-1"
	data-comment={drawnIn === 'lines' ? comment.id : undefined}
	aria-label="{flag ? 'Your flag' : reply ? 'Your reply' : 'Your comment'} on {listed
		? `${shownPath(comment.anchor.path)}, `
		: ''}{lines}"
>
	{#if changing !== undefined && here}
		<CommentBox
			{comments}
			writing={changing}
			version={shown}
			{open}
			where={listed ? 'listed' : drawnIn === 'panel' ? 'panel' : 'comment'}
			{showNewer}
			onclosed={() => {
				handFocusTo(article, { preventScroll: true });
			}}
		/>
	{:else}
		<p class="where muted">
			<strong class="voice-name">You</strong>
			{#if flag}
				<span>Flagged to look at again</span>
			{:else if reply}
				<span>Reply in this review</span>
			{:else}
				<span>Comment</span>
			{/if}
			{#if listed}<span class="path"><PathText path={comment.anchor.path} /></span>{/if}
			<span>{lines}</span>
			{#if when !== ''}<span>{when}</span>{/if}
		</p>
		{#if listed && elsewhere !== undefined}<p class="elsewhere muted">{elsewhere}</p>{/if}
		{#if listed && elsewhere === undefined && undrawn !== undefined}
			<p class="elsewhere muted">{undrawn}</p>
		{:else if listed && elsewhere === undefined && !comment.fileInDiff}
			<p class="elsewhere muted">
				On a file the diff does not change: its lines open in the file reader.
			</p>
		{/if}
		{#if comment.body !== ''}<CommentWords words={comment.body} />{/if}
		{#if changing !== undefined}
			<p class="elsewhere muted">
				You are changing its words {underRow
					? 'under its declaration, in Declarations changed'
					: changing.openedIn !== 'list'
						? comment.fileInDiff
							? 'under its lines, in the diff'
							: 'under its lines, in the file reader'
						: 'in the list of comments, in your draft review at the foot of the page'}.
			</p>
		{/if}
		{#if notDeletedWords !== ''}
			<p class="problem" role="alert">
				It was not {flag ? 'cleared' : 'deleted'}. {notDeletedWords}
			</p>
		{/if}
		{#if open || (listed && elsewhere === undefined && ongo !== undefined)}
			<p class="actions">
				{#if listed && elsewhere === undefined && ongo !== undefined}
					<button
						type="button"
						class="small"
						aria-label="Go to its lines: {shownPath(comment.anchor.path)}, {lines}"
						onclick={ongo}
					>
						Go to its lines
					</button>
				{/if}
				{#if open}
					{@const words = flag ? (comment.body === '' ? 'Add words' : 'Edit words') : 'Edit'}
					<button
						type="button"
						class="small"
						class:quiet={listed && elsewhere === undefined && ongo !== undefined}
						aria-label={flag
							? `${words} ${comment.body === '' ? 'to' : 'for'} ${yours} on ${name}`
							: `Edit ${yours} on ${name}`}
						onclick={() => {
							notDeleted = undefined;
							comments.edit(comment, drawnIn, panelRow);
						}}
					>
						{words}
					</button>
					{#if flag}
						<button
							type="button"
							class="small quiet"
							aria-label="{deleting ? 'Clearing' : 'Clear'} {yours} on {name}"
							onclick={remove}
						>
							{deleting ? 'Clearing…' : 'Clear'}
						</button>
					{:else}
						<button
							type="button"
							class="small quiet"
							aria-label="Delete {yours} on {name}"
							onclick={() => {
								asking = true;
							}}
						>
							Delete
						</button>
					{/if}
				{/if}
				{#if notDeleted?.behind === true}
					<button type="button" class="small quiet" onclick={showNewer}>
						Show the new version
					</button>
				{/if}
			</p>
		{/if}
	{/if}
</article>
{#if asking}
	<ConfirmDialog
		bind:open={asking}
		heading={reply ? 'Delete this reply?' : 'Delete this comment?'}
		confirm="Delete"
		onconfirm={remove}
	>
		{reply ? 'Your reply' : 'Your comment'} on {name} will be deleted. Nothing brings it back.
	</ConfirmDialog>
{/if}

<style>
	.comment {
		max-width: var(--measure);
		margin: var(--space-8) var(--space-12);
		padding: var(--space-8) var(--space-12);
		font-family: var(--font-body);
		font-size: var(--size-body);
		line-height: 1.5;
		scroll-margin-top: var(--clear-top);
	}

	p {
		margin: 0;
	}

	.where {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--space-8);
		font-size: var(--size-small);
	}

	.comment.flag {
		border-block-color: var(--color-attention-border);
		border-inline-end-color: var(--color-attention-border);
		background: var(--color-attention-background);
	}

	/* In the dock's list, as wide as its column, as the rest of the dock is. */
	.comment.listed {
		max-width: none;
		margin-inline: 0;
	}

	.elsewhere {
		font-size: var(--size-small);
	}

	.problem,
	.actions {
		margin-top: var(--space-8);
	}

	.comment :global(.words) {
		margin-top: var(--space-4);
	}
</style>
