<!-- The same read-only comment in the PR discussion and under its diff line. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { DiscussionView } from '#lib/api/schemas.ts';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import { parseAgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
	import AgentMarkdown from './AgentMarkdown.svelte';

	let {
		comment,
		now,
		address,
		inline,
		children
	}: {
		comment: DiscussionView['comments'][number];
		now: DiscussionView['now'];
		address: string;
		inline?: string;
		children?: Snippet;
	} = $props();
	let expanded = $state(false);
	const markdown = $derived(parseAgentMarkdown(comment.body));
</script>

{#snippet content()}
	<div class="by">
		{#if !inline}
			<strong title={comment.author}><bdi>{comment.agent ?? comment.author}</bdi></strong>
		{/if}
		<span class="muted">
			{inline ? '' : comment.kind + ' · '}{describeTimeAgo(comment.at, now)}
		</span>
		<a href={`${address}${comment.fragment}`} target="_blank" rel="external noopener noreferrer">
			On GitHub
		</a>
	</div>

	{@render children?.()}
	<div dir="auto">
		{#if markdown.ok}
			<AgentMarkdown markdown={markdown.value} breaks />
		{:else}
			<p>{comment.body}</p>
		{/if}
	</div>
{/snippet}

{#if inline}
	<details class="posted card" bind:open={expanded}>
		<summary>GitHub · <bdi>{comment.agent ?? comment.author}</bdi> · {inline}</summary>
		{#if expanded}{@render content()}{/if}
	</details>
{:else}
	{@render content()}
{/if}

<style>
	.posted {
		max-width: var(--measure);
		margin: var(--space-8) var(--space-12);
		padding: var(--space-8) var(--space-12);
		font-family: var(--font-body);
		font-size: var(--size-body);
		line-height: 1.5;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.posted summary {
		cursor: pointer;
		color: var(--color-accent);
		font-size: var(--size-small);
		font-weight: var(--weight-semibold);
	}
	.posted[open] summary {
		margin-bottom: var(--space-8);
	}

	.by {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: var(--space-8);
	}
	strong {
		color: var(--color-accent);
	}
	p {
		white-space: pre-wrap;
	}
	.by .muted,
	.by a {
		font-weight: var(--weight-regular);
		font-size: var(--size-small);
	}
	.by a {
		margin-left: auto;
	}
</style>
