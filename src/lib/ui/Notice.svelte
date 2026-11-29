<!--
	A message the page explains itself with, in place: what is going on and what
	to do next, with the actions for it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		tone = 'attention',
		heading,
		plain = false,
		children,
		actions
	}: {
		/** `attention` for what needs doing, `danger` for what failed. */
		tone?: 'attention' | 'danger';
		heading: string;
		/** Without an edge and a ground of its own, where its place has them. */
		plain?: boolean;
		children: Snippet;
		actions?: Snippet;
	} = $props();
</script>

<section class={plain ? 'notice' : `notice card edged ${tone}`} aria-label={heading}>
	<h2>{heading}</h2>
	{@render children()}
	{#if actions}
		<div class="actions">{@render actions()}</div>
	{/if}
</section>

<style>
	.edged {
		padding: var(--space-12) var(--space-16);
		margin: var(--space-16) 0;
	}

	.attention {
		background: var(--color-attention-background);
		border-color: var(--color-attention-border);
	}

	.danger {
		background: var(--color-danger-background);
		border-color: var(--color-danger-border);
	}

	h2 {
		font-size: var(--size-body);
	}

	.notice :global(p) {
		margin: var(--space-4) 0 0;
	}
</style>
