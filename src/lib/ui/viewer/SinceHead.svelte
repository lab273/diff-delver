<!--
	The head of the changes since a review (DESIGN 6.5), above the diff while
	the page shows them: in one sentence, since when, how the source moved, how
	many files the author changed and how many of the reviewer's comments'
	code changed, with the way to the first of those and back to the whole
	diff, which keeps the part the reader is in.
-->
<script lang="ts">
	import type { DiffPage, EarlierThreadView } from '#lib/api/schemas.ts';
	import type { SinceStart } from '#lib/core/since/since-files.ts';
	import { describeSinceHead, describeSinceStart } from '#lib/core/since/since-view.ts';

	let {
		since,
		comparison,
		threads,
		onwhole,
		onthread
	}: {
		since: SinceStart;
		comparison: NonNullable<DiffPage['comparison']>;
		/** The threads of earlier reviews, whose code may have changed since. */
		threads: readonly EarlierThreadView[];
		/** Shows the whole diff again. */
		onwhole: () => void;
		/** Goes to the first thread whose code changed. */
		onthread: () => void;
	} = $props();

	const heading = $derived(`Changes since ${describeSinceStart(since)}`);
	const threadsChanged = $derived(threads.filter((t) => t.status === 'changed').length);
	const sentence = $derived(
		describeSinceHead({
			start: since,
			movement: comparison.movement,
			base: comparison.base ?? undefined,
			movementWords: comparison.movementWords,
			authorFiles: comparison.files.filter((f) => f.kind !== 'base-only').length,
			threadsChanged
		})
	);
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

	p {
		flex: 1;
		margin: 0;
		text-wrap: pretty;
	}

	.actions {
		flex: none;
		margin: 0;
	}
</style>
