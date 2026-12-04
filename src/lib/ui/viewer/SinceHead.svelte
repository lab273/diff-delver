<!--
	The head of the changes since a review (DESIGN 6.5), above the diff while
	the page shows them: in one sentence, since when, how the source moved, how
	many files the author changed and, from the latest finished review, how
	many of the reviewer's comments' code changed, with the way to the first of those and back to the whole
	diff, which keeps the part the reader is in, and Compare with, to start
	from another earlier version or finished review.
-->
<script lang="ts">
	import type { DiffPage, EarlierThreadView } from '#lib/api/schemas.ts';
	import type { SinceStart } from '#lib/core/since/since-files.ts';
	import { startOfChoice } from '#lib/core/since/since-choices.ts';
	import {
		describeSince,
		describeSinceStart,
		sameSinceStart,
		threadsChangedSince
	} from '#lib/core/since/since-view.ts';
	import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
	import CompareWith from './CompareWith.svelte';

	let {
		since,
		comparison,
		threads,
		latestReview,
		choices,
		now,
		onwhole,
		onthread,
		oncompare
	}: {
		since: SinceStart;
		comparison: NonNullable<DiffPage['comparison']>;
		/** The threads of earlier reviews, whose code may have changed since. */
		threads: readonly EarlierThreadView[];
		/** The Delve's latest finished review: only from it is a thread's status measured from the start shown. */
		latestReview: ReviewNumber | null;
		/** Where else the changes since can start, newest first. */
		choices: DiffPage['sinceChoices'];
		/** The daemon's time, for "2 days ago". */
		now: Timestamp;
		/** Shows the whole diff again. */
		onwhole: () => void;
		/** Goes to the first thread whose code changed. */
		onthread: () => void;
		/** Shows the changes since another start. */
		oncompare: (start: SinceStart) => void;
	} = $props();

	const heading = $derived(`Changes since ${describeSinceStart(since)}`);
	// Offered only where the sentence speaks of them: from the latest review, when something of the author's changed.
	const threadsChanged = $derived(threadsChangedSince(since, latestReview, comparison, threads));
	const sentence = $derived(describeSince(since, latestReview, comparison, threads));
</script>

<section class="since card" aria-labelledby="since-heading">
	<h2 id="since-heading" tabindex="-1">{heading}</h2>
	<p class="muted">{sentence}</p>
	<div class="actions">
		{#if threadsChanged > 0}
			<button type="button" class="small" onclick={onthread}>
				Go to the first comment whose code changed
			</button>
		{/if}
		{#if choices.some((c) => !sameSinceStart(startOfChoice(c), since))}
			<CompareWith id="since-compare-with" {choices} shown={since} {now} onchoose={oncompare} />
		{/if}
		<button type="button" class="small" onclick={onwhole}>Show the whole diff</button>
	</div>
</section>

<style>
	.since {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-4) var(--space-12);
		margin-bottom: var(--space-12);
		padding: var(--space-8) var(--space-12);
	}

	h2 {
		margin: 0;
		font-size: var(--size-body);
	}

	/* The sentence keeps a readable width, and the actions go under it when there is no room beside. */
	p {
		flex: 1 1 24rem;
		margin: 0;
		text-wrap: pretty;
	}

	.actions {
		flex: none;
		margin: 0;
	}
</style>
