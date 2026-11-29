<!--
	Storage (DESIGN 9.1): what diff delver takes on disk, as last measured in
	the background. Each repository's store with its size and when it was
	measured, the Delves in it by what deleting each would free, with Delete,
	and the database's size. A Delve's figures are estimates; one opened a
	moment ago may have none yet.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidate } from '$app/navigation';
	import { describeApiError } from '#lib/api/client.ts';
	import DeleteDelve from '#lib/ui/DeleteDelve.svelte';
	import type { DeleteTarget } from '#lib/ui/delete-target.ts';
	import Notice from '#lib/ui/Notice.svelte';
	import ReviewAccess from '#lib/ui/ReviewAccess.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let heading: HTMLHeadingElement | undefined = $state();
	let deleting: DeleteTarget | undefined = $state();
	let status = $state('');
	let problem = $state('');
</script>

<svelte:head>
	<title>Storage · diff delver</title>
</svelte:head>

<h1 tabindex="-1" bind:this={heading}>Storage</h1>

<p class="status" role="status">{status}</p>
{#if problem !== ''}
	<Notice tone="danger" heading="The Delve was not deleted">
		<p>{problem}</p>
	</Notice>
{/if}

{#if !data.storage.ok}
	<Notice tone="danger" heading="What diff delver takes on disk cannot be read">
		<p>{describeApiError(data.storage.error)}</p>
	</Notice>
{:else}
	{@const storage = data.storage.value}
	<p class="lead">
		diff delver keeps a copy of what each Delve shows, one store for each repository, so it can be
		read after the repository has moved on. What each Delve takes is an estimate: Delves of a
		repository share what they have in common, and only what a Delve alone holds is freed when it is
		deleted. Sizes are measured a minute or so after anything changes.
	</p>
	{#if storage.stores.length === 0}
		<p>No Delves are stored.</p>
	{/if}
	{#each storage.stores as store, index (index)}
		<section aria-labelledby="store-{String(index)}">
			<h2 id="store-{String(index)}">
				{store.repository} <span class="size muted">{store.sizeText}</span>
			</h2>
			{#if store.delves.length === 0}
				<p class="muted">No Delves. What is left is freed the next time it is tidied.</p>
			{:else}
				<ul class="delves bare card">
					{#each store.delves as diff (diff.id)}
						<li>
							<a href={resolve('/diffs/[id]', { id: diff.id })}>{diff.title}</a>
							<span class="muted" title={diff.disk?.inFull}>
								{diff.disk?.text ?? 'Not measured yet'}
							</span>
							{#if data.canReview}
								<button
									type="button"
									class="small"
									aria-label="Delete {diff.title} in {store.repository}"
									onclick={() => {
										problem = '';
										deleting = {
											id: diff.id,
											name: `${diff.title} in ${store.repository}`,
											disk: diff.disk
										};
									}}
								>
									Delete
								</button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/each}
	<section aria-labelledby="database">
		<h2 id="database">
			Your Delves’ details, comments and reviews <span class="size muted">
				{storage.databaseText}
			</span>
		</h2>
		<p class="muted">Kept in one database, beside the stores.</p>
	</section>
	{#if !data.canReview}
		<ReviewAccess diff={null} what="deleting" />
	{/if}
{/if}

<DeleteDelve
	bind:target={deleting}
	ondeleted={async (said: string) => {
		status = said;
		await invalidate('app:diffs');
		heading?.focus();
	}}
	onfailed={(said: string) => {
		problem = said;
	}}
/>

<style>
	.status {
		margin: 0;
	}

	.status:not(:empty),
	.lead {
		margin-bottom: var(--space-16);
	}

	.lead {
		max-width: var(--measure);
	}

	h2 {
		margin: var(--space-24) 0 var(--space-8);
	}

	.size {
		font-size: var(--size-body);
		font-weight: var(--weight-regular);
	}

	.delves li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-16);
		padding: var(--space-8) var(--space-16);
	}

	.delves button {
		margin-left: auto;
	}
</style>
