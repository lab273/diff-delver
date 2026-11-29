<script lang="ts">
	import type { AgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
	import { renderAgentMarkdown } from './agent-markdown.ts';

	let { markdown, label }: { markdown: AgentMarkdown; label?: string } = $props();
	const html = $derived(renderAgentMarkdown(markdown));
</script>

<div class="agent-prose" class:headed={label !== undefined}>
	{#if label !== undefined}
		<p class="label">{label}</p>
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
	.headed {
		margin-top: 0;
		padding-left: var(--space-12);
		border-left: 3px solid var(--color-agent);
	}

	.label {
		color: var(--color-agent);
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
