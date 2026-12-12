<!--
	Names on this line (DESIGN 8.7): the names a line of code uses, each
	once, as buttons; choosing one peeks at where it is defined. Drawn in the
	menu under a line of the diff, under a line of the file reader and under
	a line of Declarations changed, whose names may come from several of its
	file's lines. The
	first name takes the keyboard once the names come, if the keyboard is in
	the menu or nowhere.
-->
<script lang="ts">
	import { namesOnce, type NameOnLine } from '#lib/core/code/names-on-line.ts';
	import { tick, untrack } from 'svelte';
	import type { LineNamesAnswer } from './line-names.ts';

	let {
		read,
		onpick
	}: {
		/** Asks for the line's names (`LineNames.of`). */
		read: () => Promise<LineNamesAnswer>;
		/** A name chosen, with the line's names each once. */
		onpick: (name: NameOnLine, all: readonly NameOnLine[]) => void;
	} = $props();

	let answer = $state.raw<LineNamesAnswer>();
	let list: HTMLElement | undefined = $state();
	const once = $derived(answer?.kind === 'names' ? namesOnce(answer.names) : []);

	$effect(() => {
		const asked = read;
		let stopped = false;
		answer = undefined;
		// Read again only for another line: what the reading looks at as it starts, such as
		// the rows a redraw gives again, is not what this follows.
		void untrack(asked).then(async (found) => {
			if (stopped) return;
			answer = found;
			await tick();
			const menu = list?.closest('[data-line-menu]');
			const at = document.activeElement;
			if (at === null || at === document.body || (menu?.contains(at) ?? false))
				list?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
		});
		return () => {
			stopped = true;
		};
	});
</script>

<span class="names" bind:this={list}>
	{#if answer === undefined}
		<span role="status">Reading its names…</span>
	{:else if answer.kind === 'names'}
		{#if once.length === 0}
			<span>No names on this line.</span>
		{:else}
			{#each once as on (on.name)}
				<button
					type="button"
					class="small quiet tool"
					onclick={() => {
						onpick(on, once);
					}}
				>
					<code class="name">{on.name}</code>
				</button>
			{/each}
		{/if}
	{:else if answer.kind === 'no pack'}
		<span>
			diff delver does not read this file’s language yet, so its names cannot be looked up.
		</span>
	{:else if answer.kind === 'not read'}
		<span>
			{answer.later
				? 'This file’s code is not read yet. Try again in a moment.'
				: 'This file’s code was not read, as generated or too large.'}
		</span>
	{:else}
		<span role="alert">{answer.message}</span>
	{/if}
</span>

<style>
	.names {
		display: contents;
	}

	.name {
		font-family: var(--font-code);
		font-variant-ligatures: none;
		font-size: var(--size-code);
	}

	@media (pointer: coarse) {
		button {
			min-height: 2.75rem;
		}
	}
</style>
