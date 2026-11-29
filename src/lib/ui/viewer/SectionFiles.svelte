<script lang="ts">
	import type { PartIndex } from '#lib/core/part-index.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import type { GroupInfo, Viewer } from './viewer.svelte.ts';

	let {
		viewer,
		group,
		ongo
	}: {
		viewer: Viewer;
		group: GroupInfo;
		ongo: (at: PartIndex) => void;
	} = $props();

	const PAGE_SIZE = 30;
	let open = $state(false);
	let page = $state(0);
	const lastPage = $derived(Math.max(0, Math.ceil(group.count / PAGE_SIZE) - 1));
	const current = $derived(Math.min(page, lastPage));
	const first = $derived(current * PAGE_SIZE);
	const end = $derived(Math.min(first + PAGE_SIZE, group.count));
</script>

<button
	type="button"
	class="disclosure small quiet tool"
	aria-label="Files in {group.name}"
	aria-expanded={open}
	aria-controls="{group.anchor}-files"
	onclick={() => (open = !open)}
>
	<span aria-hidden="true" class="chevron"></span> Files ({group.count})
</button>
<div id="{group.anchor}-files" hidden={!open}>
	{#if open}
		<ul class="bare">
			{#each viewer.parts.slice(group.first + first, group.first + end) as { index, part, key } (key)}
				<li>
					<a
						class="quiet path"
						href="#part-{index}"
						onclick={(event) => {
							if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
							event.preventDefault();
							ongo(index);
						}}
					>
						<PathText path={part.path} />
						{#if part.step !== null}
							<span class="muted"> Step {part.step}</span>
						{/if}
						{#if part.of > 1}
							<span class="muted"> Part {part.position} of {part.of}</span>
						{/if}
					</a>
				</li>
			{/each}
		</ul>
		{#if lastPage > 0}
			<p aria-live="polite">{first + 1}–{end} of {group.count} files</p>
			<div class="pages">
				<button
					type="button"
					class="small quiet tool"
					aria-disabled={current === 0}
					onclick={() => {
						if (current > 0) page = current - 1;
					}}
				>
					Previous files
				</button>
				<button
					type="button"
					class="small quiet tool"
					aria-disabled={current === lastPage}
					onclick={() => {
						if (current < lastPage) page = current + 1;
					}}
				>
					Next files
				</button>
			</div>
		{/if}
	{/if}
</div>

<style>
	.disclosure {
		align-self: start;
		margin-left: calc(-1 * var(--space-8));
	}

	ul {
		margin-block: var(--space-4);
		padding-left: var(--space-12);
		border-left: 1px solid var(--color-border);
		max-block-size: 12rem;
		overflow: auto;
	}

	a {
		display: block;
		padding-block: var(--space-2);
	}

	a span {
		display: block;
	}

	p {
		margin: var(--space-4) 0;
	}

	.pages {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4);
	}
</style>
