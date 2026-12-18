<!-- A pull request's public discussion, fetched once per version and on Refresh. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { describeApiError } from '#lib/api/client.ts';
	import type { DiscussionView, DiffSummary } from '#lib/api/schemas.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import { pageClient } from '#lib/ui/client.ts';

	let {
		summary,
		onJump
	}: {
		summary: DiffSummary;
		onJump: (path: EscapedPath, at: { side: Side; line: LineNumber }) => void;
	} = $props();

	let dialog: HTMLDialogElement;
	let discussion = $state.raw<DiscussionView>();
	let problem = $state('');
	let loading = $state(true);
	const agents = $derived([
		...new Set(discussion?.comments.flatMap((c) => (c.agent === null ? [] : [c.agent])))
	]);

	async function refresh(): Promise<void> {
		loading = true;
		problem = '';
		const read = await pageClient().discussion(summary.id);
		if (read.ok) discussion = read.value;
		else problem = describeApiError(read.error);
		loading = false;
	}

	onMount(() => {
		void refresh();
	});
</script>

<button
	type="button"
	class="quiet open-discussion"
	aria-haspopup="dialog"
	onclick={() => {
		dialog.showModal();
	}}
>
	PR comments
	{#if problem}
		· Unavailable
	{:else if discussion}
		· {discussion.comments.length}{discussion.more ? '+' : ''}
		{#each agents as agent (agent)}<strong>{agent}</strong>{/each}
	{:else}
		…
	{/if}
</button>

<dialog bind:this={dialog} aria-labelledby="discussion-heading">
	<div class="top">
		<h2 id="discussion-heading">GitHub comments</h2>
		<button
			class="quiet"
			type="button"
			onclick={() => {
				dialog.close();
			}}
		>
			Close
		</button>
		<button type="button" onclick={refresh} disabled={loading}>Refresh</button>
	</div>
	<div class="scroll">
		{#if loading}
			<p role="status">Reading comments from GitHub…</p>
		{:else if problem}
			<p class="problem" role="alert">{problem}</p>
		{/if}
		{#if discussion}
			{#if problem}
				<p class="muted">Showing the last comments loaded.</p>
			{/if}
			{#if discussion.more}
				<p>
					Only the first 300 of each kind are checked. <a
						href={summary.pullRequest?.address}
						target="_blank"
						rel="external noopener noreferrer"
					>
						See all on GitHub
					</a>
				</p>
			{:else if !discussion.comments.length}
				<p>No comments on this pull request yet.</p>
			{/if}
			<ul class="bare">
				{#each discussion.comments as comment (comment)}
					{@const loc = comment.location}
					<li>
						<div class="by">
							{#if comment.agent}<strong>{comment.agent}</strong>{/if}
							<bdi>{comment.author}</bdi>
							<span class="muted">
								{comment.kind} · {describeTimeAgo(comment.at, discussion.now)}
							</span>
							<a
								href={`${summary.pullRequest?.address ?? ''}${comment.fragment}`}
								target="_blank"
								rel="external noopener noreferrer"
							>
								On GitHub
							</a>
						</div>
						{#if loc}
							{@const side = loc.side}
							{@const line = loc.last}
							{@const label =
								shownPath(loc.path) +
								(line === null
									? ''
									: `:${loc.first === null ? '' : String(loc.first) + '–'}${String(line)}`) +
								(side === null ? '' : side === 'old' ? ' · Before' : ' · After')}
							{#if loc.current && discussion.version === summary.version && line !== null && side !== null}
								<button
									type="button"
									class="quiet place"
									onclick={() => {
										dialog.close();
										onJump(loc.path, { side, line });
									}}
								>
									{label}
								</button>
							{:else}
								<span class="muted">
									{label}{line !== null ? ' · Line unavailable in this version' : ''}
								</span>
							{/if}
						{/if}
						<p dir="auto">{comment.body}</p>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</dialog>

<style>
	.open-discussion {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-8);
		padding: var(--space-4) 0;
	}
	strong {
		color: var(--color-accent);
	}
	dialog[open] {
		display: flex;
		flex-direction: column;
		width: min(44rem, calc(100% - var(--space-16)));
		overflow-wrap: anywhere;
	}
	.top,
	.by {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: var(--space-8);
	}
	.top {
		padding-bottom: var(--space-12);
	}
	h2 {
		margin: 0 auto 0 0;
	}
	.scroll {
		overflow: auto;
		overscroll-behavior: contain;
		padding-inline: var(--space-4);
	}
	li {
		border-top: 1px solid var(--color-border);
		padding-block: var(--space-12);
	}
	.by {
		font-weight: var(--weight-semibold);
	}
	.by .muted,
	.by a {
		font-weight: var(--weight-regular);
		font-size: var(--size-small);
	}
	.by a {
		margin-left: auto;
	}
	.place {
		text-align: left;
		padding: var(--space-4) 0;
	}
	p {
		white-space: pre-wrap;
		margin: var(--space-4) 0 0;
	}
	@media (pointer: coarse) {
		button {
			min-height: 2.75rem;
		}
	}
</style>
