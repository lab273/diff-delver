<!--
	Storage (DESIGN 9.1): what diff delver takes on disk, as last measured in
	the background. Each repository's store with its size and when it was
	measured, the Delves in it by what deleting each would free, with Delete,
	the database's size, and that of what was kept of the code read (DESIGN
	8.7). A Delve's figures are estimates; one opened a
	moment ago may have none yet.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidate } from '$app/navigation';
	import { describeApiError } from '#lib/api/client.ts';
	import DeleteDelve from '#lib/ui/DeleteDelve.svelte';
	import type { DeleteTarget } from '#lib/ui/delete-target.ts';
	import Notice from '#lib/ui/Notice.svelte';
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
		Delves from the same repository share a store. Deleting a Delve frees only the space it uses
		alone. Sizes are estimates measured about a minute after a change.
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
							<button
								type="button"
								class="small quiet delete-link"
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
	<section aria-labelledby="code-read">
		<h2 id="code-read">
			What diff delver has read of your code <span class="size muted">{storage.codeText}</span>
		</h2>
		<p class="muted">
			The declarations found in each file, kept once for every Delve that has the file, and removed
			once none has it.
		</p>
	</section>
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
