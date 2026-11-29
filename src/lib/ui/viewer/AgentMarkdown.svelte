<script lang="ts">
	import type { AgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
	import { renderAgentMarkdown } from './agent-markdown.ts';

	let {
		markdown,
		kind
	}: {
		markdown: AgentMarkdown;
		/** What it is, said above it; left out where what is round it says so. */
		kind?: 'overview' | 'summary' | 'step note' | 'what to look for';
	} = $props();
	const html = $derived(renderAgentMarkdown(markdown));
</script>

<div
	class="agent-prose"
	class:agent-voice={kind !== undefined}
	class:look-for={kind === 'what to look for'}
>
	{#if kind === 'what to look for'}
		<p class="label">
			<strong class="voice-name">Agent:</strong>
			<span class="chip attention">{kind}</span>
		</p>
	{:else if kind !== undefined}
		<p class="label muted"><strong class="voice-name">Agent</strong> {kind}</p>
	{/if}
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- The renderer escapes raw HTML and discards resource URLs. -->
	{@html html}
</div>

<style>
	.agent-prose {
		max-width: var(--measure);
		margin-block: var(--space-8) var(--space-12);
		overflow-wrap: anywhere;
	}

	/* The agent's, marked by more than the colour of its name. */
	.agent-voice {
		margin-top: 0;
		padding-inline-start: var(--space-12);
	}

	/* Apart from the summary above it, which says what the code does. */
	.look-for {
		padding-block: var(--space-4);
		padding-inline-end: var(--space-12);
		border-block: 1px solid var(--color-attention-border);
		border-inline-end: 1px solid var(--color-attention-border);
		border-radius: var(--radius);
		background: var(--color-attention-background);
	}

	.label {
		font-size: var(--size-small);
	}

	.agent-prose > :global(*) {
		margin-block: var(--space-4);
	}

	.agent-prose :global(pre) {
		overflow-x: auto;
	}

	.agent-prose :global(blockquote) {
		margin-inline: 0;
		padding-inline-start: var(--space-12);
		border-inline-start: 3px solid var(--color-border);
	}

	.agent-prose :global(table) {
		display: block;
		overflow-x: auto;
	}
</style>
