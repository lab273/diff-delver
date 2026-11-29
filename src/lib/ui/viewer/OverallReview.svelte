<!--
	The draft's footer, "Your draft review", pinned to the foot of a Delve's
	page: everything the reviewer has written in the draft, and finishing it.
	Put away, it is one line: the first words of the overall review (DESIGN
	6.3, the draft's summary), or that there is none, what the draft holds in
	counts, whether something typed is not saved, and the way to finish. Open,
	it holds, in this order and scrolling within itself, the box the overall
	review is written in, saved as a comment's words are: with Save or
	Control+Enter, exactly as typed, on the words the page read, so another
	tab's change is never overwritten unseen; the draft's comments (`drafts`,
	the page's `CommentList`), each a way to its lines; and finishing the
	review (`finishing`, the page's `FinishReview`). Escape, on anything in it
	that is not a box being written, puts it away.

	On a closed Delve nothing is saved or finished: the bar shows the saved
	words as text, and what was typed before it was closed with them, and says
	to reopen it.

	What is typed is held by the tab (`comments.svelte.ts`), so nothing is lost
	to an update, a regroup or a look at another Delve. Whether the bar is open
	is the person's setting, the same on every Delve.
-->
<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import {
		MAX_OVERALL_REVIEW_LENGTH,
		describeDraft,
		isWritten,
		teaserOf
	} from '#lib/core/review/overall-review.ts';
	import { countOf, formatCount } from '#lib/core/viewer/words.ts';
	import ReviewAccess from '#lib/ui/ReviewAccess.svelte';
	import VisibleText from '#lib/ui/VisibleText.svelte';
	import CommentWords from './CommentWords.svelte';
	import { revealInFooter } from './footer-scroll.ts';
	import type { Comments } from './comments.svelte.ts';

	let {
		id,
		comments,
		open,
		canReview,
		expanded,
		notesWaiting = 0,
		onexpand,
		onfinish,
		drafts,
		finishing,
		height = $bindable(0)
	}: {
		id: ReportId;
		comments: Comments;
		/** Whether the Delve is open: a closed one saves nothing. */
		open: boolean;
		/** Whether this browser may read and write the draft. */
		canReview: boolean;
		/** Whether the bar is open, with its box. */
		expanded: boolean;
		/** The agent's notes on the version shown that wait, counted apart from the reviewer's own. */
		notesWaiting?: number;
		/** The person opened or put away the bar. */
		onexpand: (expanded: boolean) => void;
		/** The person asked to finish the review: the page takes them to Finish and copy. */
		onfinish: () => void;
		/** The draft's comments, drawn under the overall review while the footer is open. */
		drafts?: Snippet;
		/** Finishing the review, drawn last while the footer is open. */
		finishing?: Snippet;
		/** How tall the bar is, so the page keeps what has the keyboard clear of it. */
		height?: number;
	} = $props();

	let toggle = $state<HTMLButtonElement>();
	let input = $state<HTMLTextAreaElement>();
	const ids = $props.id();
	const writing = $derived(comments.overallWriting);
	const loaded = $derived(comments.overall !== undefined);
	const teaser = $derived(teaserOf(comments.overall?.body ?? ''));
	const unsaved = $derived(comments.overallUnsaved);
	const counted = $derived(
		describeDraft({
			comments: (comments.saved ?? []).filter((c) => c.kind === 'comment' && c.replyTo === null)
				.length,
			flags: comments.flagCount,
			replies: (comments.saved ?? []).filter((c) => c.replyTo !== null).length,
			resolutions: comments.resolutions.length,
			beingWritten: comments.writing.filter((w) => w.editing === undefined && w.worthKeeping).length
		})
	);
	const over = $derived(Math.max(0, comments.overallText.length - MAX_OVERALL_REVIEW_LENGTH));
	const blocked = $derived(writing.saving || !open || over > 0 || !unsaved);

	// Asked to take the keyboard, as by its key: the box takes it once it is
	// drawn, as soon as the draft is read, once for each press. A bar drawn
	// again, as when the reviewer comes back to the Delve, answers nothing asked
	// before it was drawn.
	// On a closed Delve, or in a browser that may not write, there is no box:
	// the request is let go, so the box does not take the keyboard unasked later.
	let given = untrack(() => writing.focusAsked);
	$effect(() => {
		const asked = writing.focusAsked;
		if (asked === given) return;
		if (!open || !canReview) {
			given = asked;
			return;
		}
		if (!expanded || input === undefined) return;
		given = asked;
		input.focus();
	});

	async function save(): Promise<void> {
		if (blocked) return;
		await comments.saveOverall();
	}

	async function putAway(): Promise<void> {
		onexpand(false);
		await tick();
		toggle?.focus();
	}

	/**
	 * Escape anywhere in the footer puts it away, but in a field, in a dialog
	 * it opened, such as the question before deleting, or in a box with words
	 * in it, which keeps them: there Escape is theirs.
	 */
	function onFooterKey(event: KeyboardEvent): void {
		// Kept only for the focus the key moves at once, never for a later click.
		const page = { x: window.scrollX, y: window.scrollY };
		pageBeforeKey = page;
		requestAnimationFrame(() => {
			if (pageBeforeKey === page) pageBeforeKey = undefined;
		});
		if (event.key !== 'Escape' || event.defaultPrevented || !expanded) return;
		const target = event.target;
		if (!(target instanceof Element)) return;
		if (
			target instanceof HTMLTextAreaElement ||
			target instanceof HTMLInputElement ||
			target instanceof HTMLSelectElement ||
			target.closest('dialog, [role="dialog"], [role="alertdialog"]') !== null
		)
			return;
		const box = target.closest('form');
		if (
			box !== null &&
			[...box.querySelectorAll('textarea')].some((field) => field.value.trim() !== '')
		)
			return;
		event.preventDefault();
		void putAway();
	}

	/**
	 * The keyboard moving within the footer scrolls only the footer's body.
	 * The browser, bringing what takes it into view, would scroll the page
	 * too, to where the footer would be were it not pinned: the page is put
	 * back before it is drawn.
	 */
	function keepPage(event: FocusEvent): void {
		const target = event.target;
		const page = pageBeforeKey;
		pageBeforeKey = undefined;
		if (!(target instanceof Element) || page === undefined) return;
		const putBack = (): void => {
			if (window.scrollY === page.y || !target.isConnected) return;
			window.scrollTo(page.x, page.y);
			revealInFooter(target);
		};
		putBack();
		requestAnimationFrame(putBack);
	}

	/** Where the page was scrolled when a key was last pressed in the footer, as Tab is. */
	let pageBeforeKey: { x: number; y: number } | undefined;

	function onKey(event: KeyboardEvent): void {
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void save();
		} else if (event.key === 'Escape' && !unsaved) {
			// Nothing unsaved: Escape puts the bar away. With words not saved, only Discard does.
			event.preventDefault();
			void putAway();
		}
	}
</script>

<section
	class="bar card"
	data-overall-review
	class:expanded
	aria-labelledby="{ids}-heading"
	aria-busy={canReview && !loaded && comments.problem === ''}
	bind:offsetHeight={height}
>
	<div role="presentation" onkeydown={onFooterKey} onfocusin={keepPage}>
		<div class="head">
			<h2 id="{ids}-heading" class="visually-hidden">Your draft review</h2>
			<button
				type="button"
				class="toggle quiet tool"
				aria-expanded={expanded}
				aria-controls="{ids}-body"
				bind:this={toggle}
				onclick={() => {
					onexpand(!expanded);
				}}
			>
				<span class="chevron" aria-hidden="true"></span>
				Your draft review
				<kbd aria-hidden="true">v</kbd>
			</button>
			{#if !canReview}
				<span class="teaser muted">Comments are off in this browser</span>
			{:else if !expanded && loaded}
				<span class="teaser" class:muted={teaser === undefined}>
					{#if teaser === undefined}No overall review yet{:else}<VisibleText text={teaser} />{/if}
				</span>
			{:else}
				<span class="teaser"></span>
			{/if}
			{#if canReview && loaded}
				{#if unsaved}<span class="unsaved">Not saved</span>{/if}
				<span class="muted">{counted}</span>
				{#if notesWaiting > 0}
					<span class="muted">
						{countOf(notesWaiting, 'agent note', 'agent notes')} waiting
					</span>
				{/if}
				{#if open && comments.finishable}
					<button type="button" onclick={onfinish}>Finish your review</button>
				{/if}
			{/if}
		</div>
		<!-- Kept drawn while put away, so nothing in it, such as a post under way, is lost. -->
		<div class="body" id="{ids}-body" hidden={!expanded} data-footer-body>
			{#if !canReview}
				{#if expanded}<ReviewAccess diff={id} what="comments" />{/if}
			{:else if comments.problem !== '' && !loaded}
				<p class="problem" role="alert">{comments.problem}</p>
				<div class="actions">
					<button type="button" onclick={() => void comments.load()}>Try again</button>
				</div>
			{:else if loaded && !open}
				<h3>Overall review</h3>
				<div class="closed">
					<p class="muted">
						This Delve is closed, so its overall review cannot be changed and the review cannot be
						finished. Reopen it, at the top of the page, to go on.
					</p>
					<div class="other">
						{#if isWritten(comments.overall?.body ?? '')}<CommentWords
								words={comments.overall?.body ?? ''}
							/>{:else}<p>Nothing written yet.</p>{/if}
					</div>
					{#if unsaved}
						<p class="muted">
							What you typed before it was closed, not saved. It can be saved once the Delve is
							reopened:
						</p>
						<div class="other"><CommentWords words={comments.overallText} /></div>
						<div class="actions">
							<button
								type="button"
								onclick={() => {
									comments.discardOverall();
								}}
							>
								Discard changes
							</button>
						</div>
					{/if}
				</div>
			{:else if loaded}
				<h3>Overall review</h3>
				<form
					aria-busy={writing.saving}
					onsubmit={(event) => {
						event.preventDefault();
						void save();
					}}
				>
					<label for="{ids}-words">
						Your overall review of the change: what you think of it as a whole. It comes first in
						the review you finish.
					</label>
					<!-- No limit on the field itself: it would cut a long paste short without a word. -->
					<textarea
						id="{ids}-words"
						rows="4"
						aria-describedby={over > 0 ? `${ids}-over` : undefined}
						bind:this={input}
						bind:value={() => comments.overallText, (text: string) => (comments.overallText = text)}
						readonly={writing.saving}
						onkeydown={onKey}></textarea>
					{#if over > 0}
						<p class="problem" id="{ids}-over" role="status">
							{over === 1 ? '1 character' : `${formatCount(over)} characters`} too long: an overall review
							holds up to {formatCount(MAX_OVERALL_REVIEW_LENGTH)}. Shorten it to save.
						</p>
					{/if}
					{#if writing.changedElsewhere && writing.base !== undefined}
						<div class="muted">
							<p>Its words now, as changed elsewhere. Saving again puts yours in their place:</p>
							<div class="other">
								{#if writing.base.body === ''}<p>Nothing: it was emptied.</p>{:else}<CommentWords
										words={writing.base.body}
									/>{/if}
							</div>
						</div>
					{/if}
					{#if writing.problem !== ''}
						<p class="problem" role="alert">{writing.problem}</p>
					{/if}
					<div class="actions">
						<button type="submit" class="primary" aria-disabled={blocked}>
							{writing.saving ? 'Saving…' : 'Save overall review'}
						</button>
						{#if unsaved}
							<button
								type="button"
								class="quiet"
								aria-disabled={writing.saving}
								onclick={() => {
									comments.discardOverall();
								}}
							>
								Discard changes
							</button>
						{/if}
						<span class="private muted">A private draft: only you see it.</span>
					</div>
				</form>
			{/if}
			{#if canReview && loaded}
				{@render drafts?.()}
				{@render finishing?.()}
			{/if}
		</div>
	</div>
</section>

<style>
	/* Held at the foot of the window, or of the bookmarks under it on a narrow one, with nothing showing beneath it. */
	.bar {
		position: sticky;
		bottom: var(--dock-height, 0px);
		z-index: 2;
		margin-top: auto;
		border-bottom: 0;
		border-radius: var(--radius) var(--radius) 0 0;
		box-shadow: var(--shadow);
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
		padding: var(--space-8) var(--space-12);
	}

	.toggle {
		margin-left: calc(-1 * var(--space-8));
		padding-inline: var(--space-8);
		font-weight: var(--weight-semibold);
	}

	/* Points up to open the bar, which grows upwards, and down to put it away. */
	.chevron {
		margin-top: var(--space-4);
		transform: rotate(-135deg);
	}

	[aria-expanded='true'] .chevron {
		margin-top: calc(-1 * var(--space-4));
		transform: rotate(45deg);
	}

	.teaser {
		flex: 1 1 12rem;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.unsaved {
		color: var(--color-attention);
		font-weight: var(--weight-semibold);
	}

	/* The whole footer stays under about 60% of the window, so the diff is never swallowed. */
	.body {
		max-height: calc(60vh - 2.5rem);
		overflow-y: auto;
		padding: 0 var(--space-12) var(--space-12);
	}

	form,
	.closed {
		display: grid;
		gap: var(--space-8);
		max-width: 60rem;
	}

	p,
	.actions {
		margin: 0;
	}

	.other {
		padding-left: var(--space-12);
		border-left: 3px solid var(--color-border);
		color: var(--color-text);
	}

	.private {
		font-size: var(--size-small);
	}
</style>
