<!--
	The panel that opens another Delve without leaving the page: the other
	Delves, most recently active first, as the list of Delves shows them,
	with a box to find one by name when there are more than a handful; the way
	to open something new in this Delve's repository; and the list of all of
	them. Each is a link. The list is asked for when the panel opens, not with
	the page. All Delves and Close stay in sight as the list scrolls. Escape or Close puts
	it away and focus goes back where it was.
-->
<script lang="ts">
	import Modal from '#lib/ui/Modal.svelte';
	import { resolve } from '$app/paths';

	import { describeApiError, type ApiError } from '#lib/api/client.ts';
	import type { DiffList } from '#lib/api/schemas.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import type { Result } from '#lib/core/result.ts';
	import ChooseLink from '#lib/ui/ChooseLink.svelte';
	import DelveList from '#lib/ui/DelveList.svelte';
	import { pageClient } from '#lib/ui/client.ts';
	import type { DelveSwitcher } from '#lib/ui/delve-switcher.svelte.ts';

	let {
		switcher,
		current
	}: {
		switcher: DelveSwitcher;
		/** The Delve the page shows, which the panel leaves out. */
		current: ReportId | undefined;
	} = $props();

	let heading: HTMLHeadingElement | undefined = $state();
	let listed = $state.raw<Result<DiffList, ApiError> | undefined>();
	/** Counts the times the panel was opened, so an answer to an earlier opening is dropped. */
	let asked = 0;

	const delves = $derived(
		listed?.ok === true ? listed.value.diffs.filter((diff) => diff.kind === 'diff') : []
	);
	/** The Delve the page shows, as listed; none on a page whose Delve could not be shown. */
	const here = $derived(delves.find((diff) => diff.id === current));
	const repositories = $derived.by(() => {
		if (listed?.ok !== true) return [];
		const all = listed.value.repositories;
		return here === undefined ? all : all.filter((r) => r.directory === here.directory);
	});

	async function ask(): Promise<void> {
		asked += 1;
		const mine = asked;
		listed = undefined;
		const answer = await pageClient().listDiffs();
		if (mine !== asked) return;
		listed = answer;
	}
</script>

<Modal
	title="Open another Delve"
	bind:open={switcher.open}
	bind:heading
	busy={switcher.open && listed === undefined}
	onshow={() => void ask()}
>
	{#snippet tools()}<a href={resolve('/')}>All Delves</a>{/snippet}
	{#if switcher.open}
		{#if listed === undefined}
			<p role="status">Loading Delves…</p>
		{:else if !listed.ok}
			<p role="alert">Unable to load Delves. {describeApiError(listed.error)}</p>
		{:else}
			<DelveList
				list={listed.value}
				panel={{
					current,
					heading,
					close: () => {
						switcher.open = false;
					}
				}}
			/>
			{#if repositories.length > 0}
				<section class="new" aria-labelledby="new-heading">
					<h3 id="new-heading">
						New Delve{here === undefined ? '' : ` in ${here.repository}`}
					</h3>
					<ul class="bare ways">
						{#each repositories as repository (repository.directory)}
							<li><ChooseLink {repository} /></li>
						{/each}
					</ul>
				</section>
			{/if}
		{/if}
	{/if}
</Modal>

<style>
	.new h3 {
		margin-top: var(--space-16);
	}

	.ways li + li {
		margin-top: var(--space-4);
	}
</style>
