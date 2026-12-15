<!--
	A thread of an earlier review (DESIGN 6.3), drawn under the last of its
	lines in the version shown, or, when its lines are gone, in the list above
	the diff with the code it was on. It says where it came from and how it
	stands, in the words of DESIGN 8.5 ("Open", "Code changed since",
	"Resolved"), then each message with the review it was written in, and,
	when its code changed since, the way to see how (`ThreadChange.svelte`). It is
	drawn apart from the draft's own comments: a quieter frame, with its
	status first.

	While the Delve is open, the reviewer replies to it,
	resolves it or opens it again. Both are part of the draft: the reply is a
	comment of the draft, shown here with Edit and Delete, and what the draft
	does to it says so, with the way to take that back.
-->
<script lang="ts">
	import SyncSpinner from '#lib/ui/SyncSpinner.svelte';
	import { reviewSync } from '#lib/ui/review-sync.svelte.ts';
	import type { EarlierThreadView } from '#lib/api/schemas.ts';
	import { describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import { describeThreadStart, threadStatusWords } from '#lib/core/review/threads.ts';
	import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import { tick } from 'svelte';
	import PathText from '#lib/ui/PathText.svelte';
	import VisibleText from '#lib/ui/VisibleText.svelte';
	import CommentWords from './CommentWords.svelte';
	import SavedComment from './SavedComment.svelte';
	import ThreadChange from './ThreadChange.svelte';
	import type { Comments } from './comments.svelte.ts';
	import { wordsOf, type Said } from './said.ts';
	import { handFocusTo } from './hand-focus.ts';
	import { revealAsKeyboardOpens, revealInFooter } from './footer-scroll.ts';

	let {
		thread,
		comments,
		shown,
		asOf,
		act,
		listed = false,
		ongo,
		showNewer
	}: {
		thread: EarlierThreadView;
		comments: Comments;
		/** The version the page shows. */
		shown: RevisionNumber;
		/** The finished review the page shows the Delve as of, if any. */
		asOf: ReviewNumber | undefined;
		/** Whether it can be replied to or resolved here: the Delve is open. */
		act: boolean;
		/** In the list above the diff, where it names its file. */
		listed?: boolean;
		/** From the list: goes to its lines in the diff, when it has some. */
		ongo?: (() => void) | undefined;
		showNewer: () => void;
	} = $props();

	let article = $state<HTMLElement>();
	let input = $state<HTMLTextAreaElement>();
	let replyLabel = $state<HTMLElement>();
	let saveButton = $state<HTMLButtonElement>();
	let busy = $state(false);
	let refused = $state.raw<Said>();
	const problem = $derived(wordsOf(refused));
	const inputId = $props.id();

	const start = $derived(describeThreadStart(thread));
	const first = $derived(thread.messages[0]);
	/** Its lines in words, as they are in the version shown, or as they were. */
	const lines = $derived(
		thread.at !== null
			? describeCommentLines(thread.at)
			: first === undefined
				? ''
				: `${describeCommentLines(first.anchor)} in version ${String(first.version)}`
	);
	const path = $derived(thread.at?.path ?? first?.anchor.path);
	const name = $derived(
		`the ${start.toLowerCase()} on ${listed && path !== undefined ? `${shownPath(path)}, ` : ''}${lines}`
	);
	const reply = $derived(comments.replyTo(thread.id));
	const typing = $derived(comments.replying.get(thread.id));
	const resolution = $derived(comments.resolutionOf(thread.id));
	/** How it stands, with what the draft does to it. */
	const standing = $derived(
		resolution === true
			? 'Resolved in this review'
			: resolution === false
				? 'Opened again in this review'
				: threadStatusWords(thread.status)
	);

	async function run(action: () => Promise<Said | undefined>): Promise<void> {
		if (busy) return;
		busy = true;
		refused = await action();
		busy = false;
	}

	/**
	 * Whether `element` is on the screen with nothing drawn over its top and its foot, at
	 * its middle, since a hit at a rounded corner misses it.
	 */
	function uncovered(element: HTMLElement): boolean {
		const box = element.getBoundingClientRect();
		const middle = box.left + box.width / 2;
		const points: [number, number][] = [
			[middle, box.top + 1],
			[middle, box.bottom - 1]
		];
		return points.every(([x, y]) => {
			const at = document.elementFromPoint(x, y);
			return at !== null && element.contains(at);
		});
	}

	async function startReply(): Promise<void> {
		if (!comments.replying.has(thread.id)) comments.replying.set(thread.id, '');
		await tick();
		input?.focus({ preventScroll: true });
		// The whole box on the screen, Save reply under it too, not only the field, as a
		// new comment's is: from its label to Save reply, as one, its top first when it is too tall.
		// Nothing moves when Save reply is already seen, uncovered, so a short window keeps
		// the line replied to in sight instead of trading it for the margin above the dock.
		if (saveButton === undefined || uncovered(saveButton)) return;
		revealInFooter(replyLabel === undefined ? saveButton : [replyLabel, saveButton]);
	}

	async function saveReply(): Promise<void> {
		await run(() => comments.reply(thread.id, shown));
		if (problem === '') {
			await tick();
			handFocusTo(article, { preventScroll: true });
		}
	}

	async function cancelReply(): Promise<void> {
		comments.replying.delete(thread.id);
		refused = undefined;
		await tick();
		handFocusTo(article, { preventScroll: true });
	}
</script>

<article
	bind:this={article}
	class="thread card reviewer-voice"
	class:listed
	tabindex="-1"
	data-thread={listed ? undefined : thread.id}
	data-listed-thread={listed ? thread.id : undefined}
	aria-label="{start}, {standing}, on {listed && path !== undefined
		? `${shownPath(path)}, `
		: ''}{lines}"
>
	<p class="where muted">
		<strong class="voice-name">You</strong>
		<span>{start}</span>
		<span class="chip" class:attention={thread.status === 'changed' && resolution === undefined}>
			{standing}
		</span>
		{#if listed && path !== undefined}<span class="path"><PathText {path} /></span>{/if}
		<span>{lines}</span>
	</p>
	{#if thread.at === null}
		<p class="gone muted">Its lines are no longer in this version.</p>
		{#if thread.quoted.length > 0}
			<div class="code card" aria-label="The code it was on">
				{#each thread.quoted as line, i (i)}<span class="line">
						<VisibleText text={line} />
					</span>{/each}
			</div>
		{/if}
	{/if}
	{#each thread.messages as message, i (i)}
		{#if i > 0}<p class="from muted">Reply in review {message.review}</p>{/if}
		{#if message.body !== ''}<CommentWords words={message.body} />{/if}
	{/each}
	{#if thread.status === 'changed'}
		<div class="change"><ThreadChange {thread} {comments} {shown} {asOf} {name} /></div>
	{/if}
	{#if reply !== undefined}
		<SavedComment
			{comments}
			comment={reply}
			now={comments.now}
			{shown}
			open={act}
			{showNewer}
			ongone={() => {
				handFocusTo(article, { preventScroll: true });
			}}
		/>
	{:else if typing !== undefined && act}
		<label bind:this={replyLabel} class="from muted" for={inputId}>Your reply</label>
		<textarea
			bind:this={input}
			id={inputId}
			rows="3"
			value={typing}
			readonly={busy}
			use:revealAsKeyboardOpens={() =>
				[replyLabel, saveButton].filter((element) => element !== undefined)}
			oninput={(event) => {
				comments.replying.set(thread.id, event.currentTarget.value);
			}}
			onkeydown={(event) => {
				if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
					event.preventDefault();
					void saveReply();
				} else if (event.key === 'Escape' && !busy && typing.trim() === '') {
					event.preventDefault();
					void cancelReply();
				}
			}}></textarea>
	{/if}
	{#if problem !== ''}<p class="problem" role="alert">{problem}</p>{/if}
	{#if act || (listed && ongo !== undefined)}
		<p class="actions">
			{#if listed && ongo !== undefined}
				<button
					type="button"
					class="small"
					class:quiet={act}
					aria-label="Go to the lines of {name}"
					onclick={ongo}
				>
					Go to its lines
				</button>
			{/if}
			{#if act}
				{#if reply === undefined && typing !== undefined}
					<button
						bind:this={saveButton}
						type="button"
						class="small primary"
						disabled={busy}
						onclick={saveReply}
					>
						{#if busy && reviewSync.visible}<SyncSpinner />{/if}Save reply
					</button>
					<button type="button" class="small quiet" disabled={busy} onclick={cancelReply}>
						{typing.trim() === '' ? 'Cancel' : 'Discard'}
					</button>
				{:else if reply === undefined}
					<button type="button" class="small" aria-label="Reply to {name}" onclick={startReply}>
						Reply
					</button>
				{/if}
				{#if resolution !== undefined}
					<button
						type="button"
						class="small quiet"
						disabled={busy}
						aria-label="{resolution ? 'Keep open' : 'Keep resolved'}: {name}"
						onclick={() => run(() => comments.resolve(thread.id, shown, 'undo'))}
					>
						{resolution ? 'Keep open' : 'Keep resolved'}
					</button>
				{:else if thread.status === 'resolved'}
					<button
						type="button"
						class="small quiet"
						disabled={busy}
						aria-label="Reopen {name}"
						onclick={() => run(() => comments.resolve(thread.id, shown, 'reopen'))}
					>
						Reopen
					</button>
				{:else}
					<button
						type="button"
						class="small quiet"
						disabled={busy}
						aria-label="Resolve {name}"
						onclick={() => run(() => comments.resolve(thread.id, shown, 'resolve'))}
					>
						Resolve
					</button>
				{/if}
			{/if}
		</p>
	{/if}
</article>

<style>
	.thread {
		max-width: var(--measure);
		margin: var(--space-8) var(--space-12);
		padding: var(--space-8) var(--space-12);
		font-family: var(--font-body);
		font-size: var(--size-body);
		line-height: 1.5;
		scroll-margin-top: var(--clear-top);
	}

	.thread.listed {
		margin-inline: 0;
	}

	p {
		margin: 0;
	}

	.where {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 var(--space-8);
		font-size: var(--size-small);
	}

	.from,
	.gone {
		display: block;
		margin-top: var(--space-4);
		font-size: var(--size-small);
	}

	.code {
		margin: var(--space-4) 0;
		padding: var(--space-4) var(--space-8);
		font-family: var(--font-code);
		font-variant-ligatures: none;
		font-size: var(--size-code);
		line-height: var(--line-code);
		letter-spacing: var(--code-spacing);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.code .line {
		display: block;
		min-height: 1lh;
	}

	textarea {
		display: block;
		width: 100%;
		margin-top: var(--space-4);
	}

	.thread :global(.words) {
		margin-top: var(--space-4);
	}

	.thread :global(.comment) {
		margin-inline: 0;
	}

	.change,
	.problem,
	.actions {
		margin-top: var(--space-8);
	}
</style>
