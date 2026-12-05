<!--
	Home: every diff that has been opened, most recently active first, or, for a
	newcomer, the one command that opens one.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { invalidate } from '$app/navigation';
	import { describeApiError } from '#lib/api/client.ts';
	import type { ListedDiff } from '#lib/api/schemas.ts';
	import { folderToShow } from '#lib/core/reports/switch-delves.ts';
	import { STARTING_TO_SERVE } from '#lib/core/tailscale/tailnet-state.ts';
	import ChooseLink from '#lib/ui/ChooseLink.svelte';
	import CopyCommand from '#lib/ui/CopyCommand.svelte';
	import DeleteDelve from '#lib/ui/DeleteDelve.svelte';
	import type { DeleteTarget } from '#lib/ui/delete-target.ts';
	import DelveEntry from '#lib/ui/DelveEntry.svelte';
	import Notice from '#lib/ui/Notice.svelte';
	import ReviewAccess from '#lib/ui/ReviewAccess.svelte';
	import { RUN_COMMAND } from '#lib/ui/run-command.ts';
	import { CHECK_RELEASES_OFFER, NEWER_RELEASE_WORDS, YOUR_DELVES_LINK } from '#lib/ui/page-ids.ts';
	import { handFocusTo } from '#lib/ui/viewer/hand-focus.ts';
	import { releaseNotice } from '#lib/ui/release-notice.svelte.ts';
	import { tailnetWatch } from '#lib/ui/tailnet-watch.svelte.ts';
	import { tick } from 'svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let heading: HTMLHeadingElement | undefined = $state();
	let deleting: DeleteTarget | undefined = $state();
	let status = $state('');
	let problem = $state('');
	const tailnet = tailnetWatch();
	const release = releaseNotice();

	/** Turns checking on again; the offer goes, so the keyboard goes to the words that come back, or to Your Delves. */
	async function checkAgain(): Promise<void> {
		await release.setChecking(true);
		if (!release.read.checking) return;
		await tick();
		handFocusTo(
			document.getElementById(NEWER_RELEASE_WORDS) ?? document.getElementById(YOUR_DELVES_LINK)
		);
	}

	function nameOf(diff: ListedDiff): string {
		return diff.kind === 'diff' ? `${diff.title} in ${diff.repository}` : 'this damaged entry';
	}

	async function deleted(said: string): Promise<void> {
		status = said;
		await invalidate('app:diffs');
		// The row that had focus is gone: start again from the top of the list.
		heading?.focus();
	}
</script>

<svelte:head>
	<title>diff delver</title>
</svelte:head>

<h1 id="your-delves" tabindex="-1" bind:this={heading}>Your Delves</h1>

<p class="status" role="status">{status}</p>
{#if problem !== ''}
	<Notice tone="danger" heading="The Delve was not deleted">
		<p>{problem}</p>
	</Notice>
{/if}

{#if !data.listed.ok}
	<Notice tone="danger" heading="Your Delves cannot be listed">
		<p>{describeApiError(data.listed.error)}</p>
	</Notice>
{:else if data.listed.value.diffs.length === 0}
	<section class="empty" aria-labelledby="first-step">
		<p class="muted">No Delves yet.</p>
		<h2 id="first-step">Start a Delve</h2>
		<p>In a terminal, go to a git repository with changes and run:</p>
		<CopyCommand command={RUN_COMMAND} label="Copy the command" />
		<p>It opens your uncommitted changes or a comparison with the main branch in this browser.</p>
	</section>
{:else}
	{@const now = data.listed.value.now}
	{@const repositories = data.listed.value.repositories}
	<ul class="diffs bare card" aria-labelledby="your-delves">
		{#each data.listed.value.diffs as diff, index (diff.kind === 'diff' ? diff.id : `damaged-${String(index)}`)}
			<li>
				<div class="entry">
					{#if diff.kind === 'diff'}
						<DelveEntry {diff} {now} folder={folderToShow(diff, repositories)} />
					{:else}
						<div class="line">
							<span class="title">A Delve that cannot be read</span>
							<span class="chip attention">Damaged</span>
						</div>
						<p class="details muted">{diff.problem}</p>
					{/if}
				</div>
				{#if data.canReview && diff.id !== null}
					{@const id = diff.id}
					<button
						type="button"
						class="small quiet delete-link"
						aria-label="Delete {nameOf(diff)}"
						onclick={() => {
							problem = '';
							deleting = { id, name: nameOf(diff), disk: diff.kind === 'diff' ? diff.disk : null };
						}}
					>
						Delete
					</button>
				{/if}
			</li>
		{/each}
	</ul>
	{#if !data.canReview}
		<ReviewAccess diff={null} what="deleting" />
	{/if}
	<p class="storage">
		<a href={resolve('/storage')}>What your Delves take on disk</a>
	</p>
	{#if release.read.running !== null && !release.read.checking}
		<p class="releases muted">
			diff delver does not check for new releases.
			<button
				id={CHECK_RELEASES_OFFER}
				type="button"
				class="quiet"
				onclick={() => void checkAgain()}
			>
				Check once a day
			</button>
			{release.problem}
		</p>
	{/if}
	{#if tailnet.state.kind === 'serving'}
		<p class="another-device">
			On your tailnet:
			<button type="button" class="quiet" onclick={() => (tailnet.dialogOpen = true)}>
				Open on another device
			</button>
		</p>
	{:else if tailnet.state.kind === 'starting'}
		<p class="another-device muted">{STARTING_TO_SERVE}</p>
	{:else if tailnet.state.kind === 'not-serving'}
		<p class="another-device muted">
			Not on your tailnet now. {tailnet.state.reason} diff delver tries again every minute.
		</p>
	{/if}
	<section class="open-more" aria-labelledby="open-more-heading">
		<h2 id="open-more-heading">Open something else</h2>
		<ul class="bare">
			{#each repositories as repository (repository.directory)}
				<li><ChooseLink {repository} /></li>
			{/each}
		</ul>
		<p class="more muted">
			For a repository that is not here yet, run <code>{RUN_COMMAND}</code> in it.
		</p>
	</section>
{/if}

<DeleteDelve
	bind:target={deleting}
	ondeleted={deleted}
	onfailed={(said: string) => {
		problem = said;
	}}
/>

<style>
	.status {
		margin: 0;
	}

	.status:not(:empty) {
		margin-bottom: var(--space-16);
	}

	.storage,
	.releases,
	.another-device {
		margin: var(--space-12) 0 0;
	}

	/* A control among words: as near them as a word is. */
	.releases button,
	.another-device button {
		padding-inline: var(--space-4);
	}

	h2 {
		margin: var(--space-24) 0 var(--space-8);
	}

	.open-more li + li {
		margin-top: var(--space-4);
	}

	.more {
		margin: var(--space-12) 0 0;
	}

	.diffs li {
		display: flex;
		align-items: flex-start;
		gap: var(--space-16);
		padding: var(--space-12) var(--space-16);
	}

	.entry {
		flex: 1;
		min-width: 0;
	}

	.line {
		display: flex;
		align-items: center;
		gap: var(--space-8);
	}

	.title {
		font-weight: var(--weight-semibold);
	}

	.details {
		margin: var(--space-2) 0 0;
	}
</style>
