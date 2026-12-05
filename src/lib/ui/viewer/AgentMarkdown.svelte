<script lang="ts">
	import type { AgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
	import { renderAgentMarkdown } from './agent-markdown.ts';

	let {
		markdown,
		kind
	}: {
		markdown: AgentMarkdown;
		/** What it is, said above it; left out where what is round it says so. */
		kind?: 'overview' | 'summary' | 'step note' | 'look for';
	} = $props();
	const html = $derived(renderAgentMarkdown(markdown));
</script>

<div
	class="agent-prose"
	class:agent-voice={kind !== undefined}
	class:look-for={kind === 'look for'}
>
	{#if kind === 'look for'}
		<p class="label">
			<strong class="voice-name">Agent:</strong>
			<span class="chip attention">What to look for</span>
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

	/* Code among the words is set apart by more than its typeface, which reads close to them. */
	.agent-prose :global(code) {
		padding: 0 var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-small);
		background: var(--color-subtle);
	}

	.agent-prose :global(pre) {
		overflow-x: auto;
		padding: var(--space-4) var(--space-8);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-small);
		background: var(--color-subtle);
	}

	.agent-prose :global(pre code) {
		padding: 0;
		border: none;
		background: none;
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
