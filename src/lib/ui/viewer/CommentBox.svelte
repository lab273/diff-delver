<!--
	The box a comment is written in, or a saved one's words are changed in:
	under its lines when they are on the page (`lines`), in place of the saved
	comment being changed (`comment`, or `listed` in the list of comments), or
	in that list when nothing else on the page draws it (`waiting`), with the
	same words wherever it is, since the page keeps them (`comments.svelte.ts`).

	Nothing typed is ever thrown away by anything but Discard: a save that is
	refused keeps the words and says why, and when the Delve has a newer version
	than the page shows, offers the way to it. A new comment whose lines are in
	a version no longer shown waits here until the reviewer chooses lines of the
	version shown, and moves there with its words.

	The box sets no limit on its field, which would cut a long paste short
	without a word: it says how far over the words are, and will not save them.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import SyncSpinner from '#lib/ui/SyncSpinner.svelte';
	import { reviewSync } from '#lib/ui/review-sync.svelte.ts';
	import { revealAsKeyboardOpens, revealInFooter } from './footer-scroll.ts';
	import { onMount, tick } from 'svelte';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import { MAX_COMMENT_LENGTH, describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import {
		onTheLinesOf,
		shortHeader,
		type CommentedRow
	} from '#lib/core/viewer/declaration-comments.ts';
	import { formatCount } from '#lib/core/viewer/words.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import CommentWords from './CommentWords.svelte';
	import type { Comments, Writing } from './comments.svelte.ts';
	import { wordsOf } from './said.ts';

	let {
		comments,
		writing,
		version,
		open,
		where,
		declaration,
		alternatives,
		showNewer,
		onclosed
	}: {
		comments: Comments;
		alternatives?: Snippet<[Writing]> | undefined;
		writing: Writing;
		/** The version the page shows. */
		version: RevisionNumber;
		/** Whether the Delve is open: a closed one saves nothing. */
		open: boolean;
		/**
		 * Where it is drawn: under its lines in the diff, under a row of
		 * Declarations changed (`panel`), in place of the saved comment it
		 * changes (in the diff, or `listed` in the list of comments), or waiting
		 * in that list because nothing else on the page draws it.
		 */
		where: 'lines' | 'panel' | 'comment' | 'listed' | 'waiting';
		/** Under a row of Declarations changed: the row, whose header's lines it is on. */
		declaration?: Pick<CommentedRow, 'header' | 'name'> | undefined;
		showNewer: () => void;
		/** After it was saved or discarded and has gone: the keyboard needs somewhere to be. */
		onclosed: () => void;
	} = $props();

	let form = $state<HTMLFormElement>();
	let input = $state<HTMLTextAreaElement>();
	const anchor = $derived(writing.place.anchor);
	const lines = $derived(describeCommentLines(anchor));
	/** A saved comment's words are being changed; its lines stay as they are. */
	const editing = $derived(writing.editing !== undefined);
	/** Away from its lines, it names its file too. */
	const docked = $derived(where === 'waiting' || where === 'listed');
	/** The words of a flag, which may be none: emptied and saved, the flag stays, with no words. */
	const flag = $derived(writing.editing?.kind === 'flag');
	const title = $derived(
		flag ? 'Words for your flag' : editing ? 'Editing your comment' : 'New comment'
	);
	/** A new comment whose lines are in a version the page no longer shows. */
	const waiting = $derived(!editing && writing.place.version !== version);
	const behind = $derived(writing.behindOn === version);
	/** Why the last save was refused, while that is still true. */
	const problem = $derived(wordsOf(writing.problem));
	/** How far past what a comment can hold the words are. */
	const over = $derived(Math.max(0, writing.body.length - MAX_COMMENT_LENGTH));
	const ids = $props.id();
	const blocked = $derived(writing.saving || waiting || behind || !open || over > 0);

	// Drawn somewhere of its own, it tells the list not to draw it as waiting too.
	onMount(() => {
		if (where === 'waiting') return;
		const counted = where === 'listed' ? 'inList' : where === 'panel' ? 'inPanel' : 'inDiff';
		writing[counted] += 1;
		return () => {
			writing[counted] -= 1;
		};
	});

	// The reviewer pressed its line: the box takes the keyboard, wherever it is
	// drawn, once for each press. A box drawn again later, as when its file is
	// opened again, takes nothing.
	$effect(() => {
		const asked = writing.focusAsked;
		void tick().then(() => {
			// Answered by the box that is still there once the page has settled: the
			// list draws a new comment for a moment before its lines take it over.
			if (asked === writing.focusGiven || form?.checkVisibility() !== true) return;
			// Under a dialog, as the diff is under the file reader, the box the dialog draws answers.
			const modal = document.querySelector('dialog:modal');
			if (modal !== null && !modal.contains(form)) return;
			writing.focusGiven = asked;
			input?.focus({ preventScroll: true });
			// The whole box on the screen, its buttons too, not only the field.
			revealInFooter(form);
		});
	});

	async function save(): Promise<void> {
		if (blocked) return;
		const outcome = await comments.save(writing, version);
		await tick();
		if (outcome.kind !== 'saved') {
			// Why it was not saved, and what to do, are on the screen with the box.
			if (form !== undefined) revealInFooter(form);
			return;
		}
		onclosed();
	}

	async function discard(): Promise<void> {
		if (writing.saving) return;
		comments.discard(writing);
		await tick();
		onclosed();
	}

	function onKey(event: KeyboardEvent): void {
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void save();
		} else if (event.key === 'Escape' && !writing.worthKeeping) {
			// Nothing typed: Escape puts the box away. With words in it, only Discard does.
			event.preventDefault();
			void discard();
		} else if (event.key === 'Escape' && form?.closest('dialog') != null) {
			// With words in it, in the file reader: Escape asks nothing of the dialog, which keeps them.
			event.preventDefault();
		}
	}
</script>

<form
	bind:this={form}
	class="box card reviewer-voice"
	class:docked
	class:inside={where === 'comment' || where === 'listed' || (where === 'panel' && editing)}
	data-writing-comment
	aria-busy={writing.saving}
	aria-label="{title} on {docked ? `${shownPath(anchor.path)}, ` : ''}{lines}{declaration ===
	undefined
		? ''
		: `, ${onTheLinesOf(declaration)}`}"
	onsubmit={(event) => {
		event.preventDefault();
		void save();
	}}
>
	<p class="where muted" class:choices={alternatives !== undefined}>
		{#if alternatives}
			{@render alternatives(writing)}
		{:else}
			<strong class="voice-name">You</strong>
			<span>{title}</span>
		{/if}
		{#if declaration !== undefined}
			<span>
				On the lines of <code class="declaration-header">{shortHeader(declaration)}</code>
			</span>
		{/if}
		{#if docked}<span class="path"><PathText path={anchor.path} /></span>{/if}
		<span>{lines}</span>
		{#if docked && waiting}<span>Version {writing.place.version}</span>{/if}
	</p>
	{#if waiting}
		<p class="muted">
			Draft from version {writing.place.version}. Select a line in version {version} to move it.
			<span class="keys-hint">
				Click a line number or press <kbd>c</kbd> on the new line.
			</span><span class="touch-hint">
				Tap <span class="with-numbers">a line number</span><span class="without-numbers">
					beside a line
				</span><span class="without-gutter">outside a name on the line and select Comment</span>.
			</span>
		</p>
	{:else if where === 'waiting'}
		<p class="muted">
			{editing ? 'Original comment' : 'Selected lines'} outside the current view. Saving is still available.
		</p>
	{/if}
	<label>
		<span class="label" class:visually-hidden={alternatives !== undefined}>
			{flag ? 'Flag reason (optional)' : 'Comment'}
		</span>
		<!-- No limit on the field itself: it would cut a long paste short without a word. -->
		<textarea
			rows="3"
			aria-describedby={over > 0 ? `${ids}-over` : undefined}
			bind:this={input}
			value={writing.body}
			oninput={(event) => {
				comments.typeComment(writing, event.currentTarget.value);
			}}
			readonly={writing.saving}
			use:revealAsKeyboardOpens={() => (form === undefined ? [] : [form])}
			onkeydown={onKey}></textarea>
	</label>
	{#if over > 0}
		<p class="problem" id="{ids}-over" role="status">
			{over === 1 ? '1 character' : `${formatCount(over)} characters`} too long: a comment holds up to
			{formatCount(MAX_COMMENT_LENGTH)}. Shorten it to save.
		</p>
	{/if}
	{#if writing.backupProblem}
		<p class="problem" role="alert">Couldn’t autosave this draft. {writing.backupProblem}</p>
	{/if}
	{#if writing.changedElsewhere && writing.editing !== undefined}
		<div class="muted">
			<p>Comment updated elsewhere. Saving overwrites the version below.</p>
			<div class="other"><CommentWords words={writing.editing.body} /></div>
		</div>
	{/if}
	<!-- Why a save was refused, until the page shows the version that refusal was about no more. -->
	{#if problem !== '' && (writing.behindOn === undefined || behind)}
		<p class="problem" role="alert">{problem}</p>
	{/if}
	{#if !open}
		<p class="muted">Reopen this Delve to save changes.</p>
	{/if}
	<div class="actions">
		<button type="submit" class="primary" aria-disabled={blocked}>
			{#if writing.saving && reviewSync.visible}<SyncSpinner />{/if}{writing.saving
				? 'Saving…'
				: flag
					? 'Save reason'
					: editing
						? 'Save changes'
						: 'Save comment'}
		</button>
		{#if behind}
			<button type="button" class="quiet" onclick={showNewer}>Show latest version</button>
		{/if}
		<button type="button" class="quiet" aria-disabled={writing.saving} onclick={discard}>
			{editing ? 'Cancel' : 'Discard'}
		</button>
		{#if !editing}
			<span
				class="private muted"
				title="Autosaved privately. Select Save comment to include it in the review."
			>
				Private draft
			</span>
		{/if}
		<span aria-live="polite" class="visually-hidden">
			{#if writing.backedUp === writing.body && writing.worthKeeping}
				Autosaved privately. {editing ? 'Save changes' : 'Save comment'} to include it in your review.
			{/if}
		</span>
	</div>
</form>

<style>
	.box {
		display: grid;
		gap: var(--space-8);
		max-width: var(--measure);
		margin: var(--space-8) var(--space-12);
		scroll-margin-block: var(--clear-top) var(--space-12);
		padding: var(--space-8) var(--space-12);
		font-family: var(--font-body);
		font-size: var(--size-body);
		line-height: 1.5;
	}

	.box.docked {
		margin-inline: 0;
	}

	/* In place of the comment it changes, whose frame it takes. */
	.box.inside {
		margin: 0;
		padding: 0;
		border: 0;
		max-width: none;
		background: none;
	}

	p,
	.actions {
		margin: 0;
	}

	.where {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-8);
		font-size: var(--size-small);
	}

	.choices {
		align-items: center;
	}
	.choices > span:last-child {
		margin-inline-start: auto;
	}
	label {
		display: grid;
		gap: var(--space-4);
	}

	.other {
		margin-top: var(--space-4);
		padding-left: var(--space-12);
		border-left: 3px solid var(--color-border);
		color: var(--color-text);
	}

	.private {
		font-size: var(--size-small);
	}
</style>
