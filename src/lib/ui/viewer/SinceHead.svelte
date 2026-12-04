<!--
	The head of the changes since a review (DESIGN 6.5), above the diff while
	the page shows them: since when, how the source moved, how many changes
	since there are, and the way back to the whole diff, which keeps the part
	the reader is in.
-->
<script lang="ts">
	import type { DiffPage, TallyView } from '#lib/api/schemas.ts';
	import type { SinceStart } from '#lib/core/since/since-files.ts';
	import { describeSinceStart } from '#lib/core/since/since-view.ts';
	import { describeChanges } from '#lib/core/viewer/words.ts';

	let {
		since,
		comparison,
		overall,
		onwhole
	}: {
		since: SinceStart;
		comparison: NonNullable<DiffPage['comparison']>;
		/** What the view counts: the changes since. */
		overall: TallyView;
		/** Shows the whole diff again. */
		onwhole: () => void;
	} = $props();

	const heading = $derived(`Changes since ${describeSinceStart(since)}`);
	const moved = $derived(
		comparison.movementWords.charAt(0).toUpperCase() + comparison.movementWords.slice(1)
	);
	const counted = $derived(
		overall.units === 0
			? 'Nothing here to tick.'
			: `${describeChanges(overall.units)} of this version changed since.`
	);
</script>

<section class="since card" aria-labelledby="since-heading">
	<h2 id="since-heading" tabindex="-1">{heading}</h2>
	<p class="muted">{moved}. {counted}</p>
	<button type="button" class="small" onclick={onwhole}>Show the whole diff</button>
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

	button {
		flex: none;
	}
</style>
