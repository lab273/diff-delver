<!--
	The panel that opens another Delve without leaving the page: the other
	Delves, most recently active first, as the list of Delves shows them,
	with a box to find one by name when there are more than a handful; the way
	to open something new in this Delve's repository; and the list of all of
	them. Each is a link. The list is asked for when the panel opens, not with
	the page. The list of Delves scrolls inside it, so the way to something new,
	the list of all Delves and Close stay in sight under it. Escape or Close puts
	it away and focus goes back where it was.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';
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

	let dialog: HTMLDialogElement | undefined = $state();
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

	$effect(() => {
		if (dialog === undefined) return;
		if (switcher.open && !dialog.open) {
			dialog.showModal();
			heading?.focus();
			untrack(() => void ask());
		} else if (!switcher.open && dialog.open) {
			dialog.close();
		}
	});
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="open-another-heading"
	aria-busy={switcher.open && listed === undefined}
	oncancel={() => {
		// Escape: put away at once, so a key pressed straight after works on the page.
		switcher.open = false;
	}}
	onclose={() => {
		switcher.open = false;
	}}
>
	<h2 id="open-another-heading" tabindex="-1" bind:this={heading}>Open another Delve</h2>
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
	<div class="actions">
		<a href={resolve('/')}>All Delves</a>
		<button
			type="button"
			onclick={() => {
				switcher.open = false;
			}}
		>
			Close
		</button>
	</div>
</dialog>

<style>
	dialog {
		width: min(36rem, calc(100% - var(--space-32)));
	}

	/* A column whose list takes what room is left and scrolls: only while open, or it would show closed. */
	dialog[open] {
		display: flex;
		flex-direction: column;
	}

	.new {
		flex: none;
	}

	h2 {
		margin-bottom: var(--space-12);
	}

	.new h3 {
		margin-top: var(--space-16);
	}

	.ways li + li {
		margin-top: var(--space-4);
	}

	.actions a {
		margin-right: auto;
	}
	@media (pointer: coarse) {
		button {
			min-height: 2.75rem;
		}
	}
</style>
