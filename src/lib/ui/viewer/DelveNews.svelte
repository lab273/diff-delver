<!--
	What just happened to a Delve, said once under its bar: what the last update
	brought, with what happened since the last review when there is one, which
	can be put away, and that everything is reviewed. One short line each, whose
	heading the page gives the keyboard, with what it offers to do.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		heading,
		headingId,
		onputaway,
		busy = false,
		reserve = false,
		children,
		actions
	}: {
		heading: string;
		headingId: string;
		/** Puts it away for good; without it, it stays while it is so. */
		onputaway?: () => void;
		/** Whether its words are still being worked out. */
		busy?: boolean;
		/**
		 * Whether its words keep at least two lines' height, so words worked out
		 * after it is drawn, longer than the ones before, do not move the diff.
		 */
		reserve?: boolean;
		children: Snippet;
		/** What it offers to do, before Put away. */
		actions?: Snippet;
	} = $props();
</script>

<section class="news" aria-label={heading} aria-busy={busy}>
	<h2 id={headingId} tabindex="-1">{heading}</h2>
	<p class="muted" class:reserve>{@render children()}</p>
	{@render actions?.()}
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

	p.reserve {
		min-height: 2lh;
	}

	.news > :global(button) {
		flex: none;
	}

	.news > :global(button:last-child) {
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
