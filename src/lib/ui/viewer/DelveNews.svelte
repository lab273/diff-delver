<!--
	What just happened to a Delve, said once under its bar: what the last update
	brought, which can be put away, and that everything is reviewed. One short
	line each, whose heading the page gives the keyboard.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		heading,
		headingId,
		onputaway,
		children
	}: {
		heading: string;
		headingId: string;
		/** Puts it away for good; without it, it stays while it is so. */
		onputaway?: () => void;
		children: Snippet;
	} = $props();
</script>

<section class="news" aria-label={heading}>
	<h2 id={headingId} tabindex="-1">{heading}</h2>
	<p class="muted">{@render children()}</p>
	{#if onputaway !== undefined}
		<button type="button" class="small quiet" aria-label="Put away: {heading}" onclick={onputaway}>
			Put away
		</button>
	{/if}
</section>

<style>
	.news {
		display: flex;
		align-items: baseline;
		gap: var(--space-4) var(--space-12);
		padding: var(--space-4) var(--space-24);
		border-bottom: 1px solid var(--color-border);
	}

	h2 {
		flex: none;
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
		margin-right: calc(-1 * var(--space-8));
	}

	@media (max-width: 48rem) {
		.news {
			flex-wrap: wrap;
			padding-inline: var(--space-16);
		}

		p {
			flex-basis: 100%;
		}
	}
</style>
