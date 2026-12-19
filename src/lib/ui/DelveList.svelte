<!-- The home page and switcher share the same search, filters and rows. -->
<script lang="ts">
	import type { DiffList, ListedDiff } from '#lib/api/schemas.ts';
	import { findDelves, folderToShow, offersFinding } from '#lib/core/reports/switch-delves.ts';
	import { inReviewOrder } from '#lib/core/github/pull-stacks.ts';
	import { parsePullRequestUrl } from '#lib/core/github/pull-request.ts';
	import DelveEntry from './DelveEntry.svelte';
	import type { DeleteTarget } from './delete-target.ts';
	import { hasUnsavedWords } from './viewer/kept-comments.ts';

	let {
		list,
		panel,
		ondelete
	}: {
		list: DiffList;
		panel?: { current: string | undefined; heading: HTMLElement | undefined; close: () => void };
		ondelete?: (target: DeleteTarget) => void;
	} = $props();

	let typed = $state('');
	let showClosed = $state(false);
	let input = $state<HTMLInputElement>();
	const readable = $derived(
		list.diffs.filter((d) => d.kind === 'diff').filter((d) => d.id !== panel?.current)
	);
	const closed = $derived(readable.filter((d) => d.state.kind === 'closed'));
	const finding = $derived(offersFinding(readable.length));
	const matches = $derived(finding ? findDelves(readable, typed, list.repositories) : readable);
	const visible = $derived(new Set(matches.filter((d) => showClosed || d.state.kind !== 'closed')));
	const ordered = $derived(
		inReviewOrder(list.diffs, (d) => {
			if (
				d.kind !== 'diff' ||
				d.state.kind === 'closed' ||
				!d.branches ||
				!d.pullRequest ||
				(d.pullRequest.status !== 'open' && d.pullRequest.status !== 'draft')
			)
				return undefined;
			const ref = parsePullRequestUrl(d.pullRequest.address);
			if (!ref.ok) return undefined;
			const { host, owner, name } = ref.value.repository;
			return { ...d.branches, repository: `${host}/${owner}/${name}`, number: ref.value.number };
		})
	);
	const rows = $derived(
		ordered.filter(({ diff: d }) =>
			d.kind === 'diff' ? visible.has(d) : !panel && (!finding || !typed.trim())
		)
	);
	const label = $derived(
		panel && list.diffs.some((d) => d.kind === 'diff' && d.id === panel.current)
			? 'Your other Delves'
			: 'Your Delves'
	);

	$effect(() => {
		if (panel && input && document.activeElement === panel.heading) input.focus();
	});

	function target(diff: ListedDiff): DeleteTarget | undefined {
		if (diff.id === null) return undefined;
		return {
			id: diff.id,
			name: diff.kind === 'diff' ? `${diff.title} in ${diff.repository}` : 'this damaged entry',
			disk: diff.kind === 'diff' ? diff.disk : null
		};
	}
</script>

{#if finding || closed.length}
	<div class="filters">
		{#if finding}
			<input
				type="search"
				aria-label="Find a Delve by name"
				placeholder="Find a Delve or repository"
				autocomplete="off"
				bind:this={input}
				bind:value={typed}
				onkeydown={(event) => {
					if (event.key === 'Escape' && panel) {
						event.preventDefault();
						panel.close();
					}
				}}
			/>
		{/if}
		{#if closed.length}
			<label>
				<input type="checkbox" bind:checked={showClosed} /> Show closed ({closed.length})
			</label>
			{#if !showClosed && closed.some((d) => hasUnsavedWords(d.id))}
				<span class="draft">Unsaved draft in a closed Delve</span>
			{/if}
		{/if}
	</div>
{/if}
{#if panel}<h3>{label}</h3>{/if}
{#if finding || !rows.length}
	<p class="count muted" role="status">
		{#if !rows.length}
			{#if !showClosed && matches.length}Only closed Delves{finding && typed.trim()
					? ' match'
					: ''}. Select Show closed to see them.
			{:else if readable.length}No matching Delves or repositories.
			{:else}No other Delves yet.{/if}
		{:else if finding && typed.trim()}{rows.length} {rows.length === 1 ? 'Delve' : 'Delves'} found
		{:else}{rows.length} {rows.length === 1 ? 'Delve' : 'Delves'}{/if}
	</p>
{/if}
{#if rows.length}
	<ul class="bare card" class:panel={panel !== undefined} aria-label={label}>
		{#each rows as { diff, stack }, index (diff.id ?? `damaged-${String(index)}`)}
			{@const remove = target(diff)}
			<li
				class:stacked={stack !== undefined}
				class:root={stack?.position === 1}
				class:above={stack && rows[index - 1]?.stack?.root === stack.root}
				class:below={stack && rows[index + 1]?.stack?.root === stack.root}
			>
				<div class="entry">
					{#if diff.kind === 'diff'}
						{#if stack}
							<div class="order">
								<span class="step">{stack.position}</span>
								{#if stack.parent === undefined}PR stack · {stack.total} pull requests{:else}Based
									on #{stack.parent}{/if}
							</div>
						{/if}
						<DelveEntry {diff} now={list.now} folder={folderToShow(diff, list.repositories)} />
					{:else}
						<strong>Unreadable Delve</strong> <span class="chip attention">Damaged</span>
						<p class="muted">{diff.problem}</p>
					{/if}
				</div>
				{#if ondelete && remove}
					<button
						type="button"
						class="quiet remove"
						aria-label="Delete {remove.name}"
						title="Delete Delve"
						onclick={() => {
							ondelete(remove);
						}}
					>
						<svg
							width="16"
							height="16"
							viewBox="0 0 16 16"
							fill="none"
							stroke="currentColor"
							stroke-width="1.4"
							stroke-linecap="round"
							aria-hidden="true"
						>
							<path d="M2 4h12M6 4V2h4v2M4 4l.6 10h6.8L12 4M7 7v4m2-4v4" />
						</svg>
					</button>
				{/if}
			</li>
		{/each}
	</ul>
{/if}

<style>
	.filters,
	label,
	li {
		display: flex;
		align-items: center;
		gap: var(--space-8);
	}
	.filters {
		flex-wrap: wrap;
		margin-bottom: var(--space-12);
	}
	input[type='search'] {
		flex: 1 1 14rem;
		min-width: 0;
	}
	label {
		cursor: pointer;
		min-height: 2rem;
	}
	.draft {
		color: var(--color-attention);
	}
	.count {
		margin: 0 0 var(--space-8);
	}
	.panel {
		overflow-y: auto;
		min-height: 6rem;
	}
	li {
		align-items: flex-start;
		padding: var(--space-12);
	}
	.stacked {
		position: relative;
		padding-inline-start: calc(var(--space-12) + var(--space-32));
	}
	.root {
		background: var(--color-subtle);
	}
	.order {
		position: relative;
		display: flex;
		align-items: center;
		min-height: 1.4rem;
		color: var(--color-muted);
		font-size: var(--size-body);
		margin-bottom: var(--space-4);
	}
	.root .order {
		color: var(--color-accent);
		font-weight: var(--weight-semibold);
	}
	.step {
		position: absolute;
		inset-inline-start: -2rem;
		display: grid;
		place-items: center;
		width: 1.4rem;
		height: 1.4rem;
		border: 1px solid var(--color-accent);
		color: var(--color-accent);
		border-radius: var(--radius-round);
		font-size: var(--size-small);
		font-weight: var(--weight-semibold);
	}
	.root .step {
		background: var(--color-accent);
		color: var(--color-background);
	}
	.above::before,
	.below::after {
		content: '';
		position: absolute;
		inset-inline-start: calc(var(--space-12) + 0.7rem);
		width: 2px;
		background: var(--color-border);
	}
	.above::before {
		top: -1px;
		height: var(--space-12);
	}
	.below::after {
		top: calc(var(--space-12) + 1.4rem);
		bottom: 0;
	}
	.entry {
		flex: 1;
		min-width: 0;
	}
	.remove {
		color: var(--color-muted);
		padding: var(--space-8);
	}
	.remove:hover,
	.remove:focus-visible {
		color: var(--color-danger);
	}
	@media (pointer: coarse) {
		.remove,
		label {
			min-height: 2.75rem;
		}
		.remove {
			min-width: 2.75rem;
		}
	}
</style>
