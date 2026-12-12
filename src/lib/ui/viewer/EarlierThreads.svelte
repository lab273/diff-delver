<!--
	The threads of earlier reviews on the version shown (DESIGN 6.3), listed
	in the dock with how many are open and how many had their code changed
	since: each open one with its file, its lines and its first words, the
	way to go to it among the lines and, when its code changed since, to see
	how (`ThreadChange.svelte`), where it is replied to or resolved; `p`
	goes to the next. One not drawn among the lines, because its lines are
	gone, its file is not in this version's diff (as when the agent put it back
	as it was), its lines are ones this version deletes while the changes since
	a review are shown, or it was resolved in an earlier review, is drawn here in full,
	to reply to, resolve or reopen, and `p` comes here for it; one on a file
	this version's diff does not change is also drawn under its lines in the
	file reader, which Go to its lines and `p` open (DESIGN 8.7). Drawn only
	when the Delve has threads on this version.
-->
<script lang="ts">
	import type { EarlierThreadView } from '#lib/api/schemas.ts';
	import { describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import {
		describeEarlierThreads,
		describeThreadStart,
		threadStatusWords
	} from '#lib/core/review/threads.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import EarlierThread from './EarlierThread.svelte';
	import ThreadChange from './ThreadChange.svelte';
	import type { Comments } from './comments.svelte.ts';

	let {
		threads,
		drawsAt,
		reachesAt,
		readsInReader,
		comments,
		shown,
		act,
		asOf,
		ongo,
		showNewer
	}: {
		threads: readonly EarlierThreadView[];
		/**
		 * Whether lines of the version shown are drawn among the lines: not, in
		 * the changes since a review, on the side this version deletes.
		 */
		drawsAt: (at: NonNullable<EarlierThreadView['at']>) => boolean;
		/** Whether going to lines brings them into view, as in a Markdown file drawn rendered, whose source it shows. */
		reachesAt: (at: NonNullable<EarlierThreadView['at']>) => boolean;
		/** Whether its lines are read in the file reader, on a file this version's diff does not change. */
		readsInReader: (at: NonNullable<EarlierThreadView['at']>) => boolean;
		comments: Comments;
		shown: RevisionNumber;
		/** Whether they can be replied to or resolved here. */
		act: boolean;
		/** The finished review the page shows the Delve as of, whose own comments are among these. */
		asOf?: ReviewNumber | undefined;
		/** Goes to a thread among the lines of the version shown. */
		ongo: (thread: EarlierThreadView) => void;
		showNewer: () => void;
	} = $props();

	const heading = $derived(
		asOf === undefined
			? describeEarlierThreads(threads)
			: describeEarlierThreads(threads).replace(
					/^From earlier reviews/,
					`Comments up to review ${String(asOf)}`
				)
	);
	/** Whether a thread is drawn among the lines: open, with lines the version shown draws. */
	const atLines = (t: EarlierThreadView): boolean =>
		t.at !== null && t.status !== 'resolved' && drawsAt(t.at);
	/** Drawn among the lines, so listed in short here. */
	const short = $derived(threads.filter(atLines));
	/**
	 * Not drawn among the lines, so drawn here in full: one whose lines are
	 * gone, whose file is not in this version's diff, on lines the changes
	 * since a review do not draw, or resolved earlier.
	 */
	const here = $derived(threads.filter((t) => !atLines(t)));

	/** The first line of a thread's first words, cut short. */
	function teaser(thread: EarlierThreadView): string {
		const words = (thread.messages[0]?.body ?? '').trim().split('\n')[0] ?? '';
		return words.length > 80 ? `${words.slice(0, 79)}…` : words;
	}
</script>

<section class="earlier" aria-labelledby="earlier-threads-heading">
	<h3 id="earlier-threads-heading">{heading}</h3>
	<p class="muted">
		{asOf === undefined
			? 'What you said in earlier reviews, at its lines in this version.'
			: `What you had said by the end of review ${String(asOf)}, at its lines in this version, as it stood then.`}{act
			? ' A reply, and what you resolve, go in this review.'
			: ''}
		<span class="keys-hint"><kbd aria-hidden="true">p</kbd> goes to the next one open.</span>
	</p>
	{#if short.length > 0}
		<ul class="bare">
			{#each short as thread (thread.id)}
				{@const resolution = comments.resolutionOf(thread.id)}
				<li>
					<span class="chip" class:attention={thread.status === 'changed'}>
						{resolution === true ? 'Resolved in this review' : threadStatusWords(thread.status)}
					</span>
					<span>{describeThreadStart(thread)}</span>
					{#if thread.at !== null}
						<span class="path"><PathText path={thread.at.path} /></span>
						<span>{describeCommentLines(thread.at)}</span>
					{/if}
					<button
						type="button"
						class="small"
						aria-label="Go to the {describeThreadStart(thread).toLowerCase()} on {thread.at === null
							? ''
							: `${shownPath(thread.at.path)}, ${describeCommentLines(thread.at)}`}"
						onclick={() => {
							ongo(thread);
						}}
					>
						Go to its lines
					</button>
					{#if thread.status === 'changed' && thread.at !== null}
						<ThreadChange
							{thread}
							{comments}
							{shown}
							{asOf}
							name="the {describeThreadStart(thread).toLowerCase()} on {shownPath(
								thread.at.path
							)}, {describeCommentLines(thread.at)}"
						/>
					{/if}
					{#if teaser(thread) !== ''}<span class="teaser muted">“{teaser(thread)}”</span>{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#each here as thread (thread.id)}
		<EarlierThread
			{thread}
			{comments}
			{shown}
			{asOf}
			{act}
			listed
			{showNewer}
			ongo={thread.at !== null &&
			thread.status !== 'resolved' &&
			(reachesAt(thread.at) || readsInReader(thread.at))
				? () => {
						ongo(thread);
					}
				: undefined}
		/>
	{/each}
</section>

<style>
	.earlier {
		margin-block: var(--space-12);
	}

	p {
		margin: var(--space-4) 0 0;
		max-width: var(--measure);
	}

	ul {
		margin-top: var(--space-8);
	}

	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-8);
		max-width: var(--measure);
		padding: var(--space-4) 0;
	}

	.teaser {
		flex-basis: 100%;
		order: 1;
	}

	/* A thread's change, when shown, under its first words. */
	li :global(.thread-change) {
		order: 2;
	}
</style>
