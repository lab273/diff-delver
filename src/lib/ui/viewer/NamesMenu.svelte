<!--
	Names on this line (DESIGN 8.7): the names a line of code uses, each
	once, as buttons; choosing one peeks at where it is defined. Drawn in the
	menu under a line of the diff, and under a line of the file reader. The
	first name takes the keyboard once the names come, if the keyboard is in
	the menu or nowhere.
-->
<script lang="ts">
	import { namesOnce, type NameOnLine } from '#lib/core/code/names-on-line.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { tick } from 'svelte';
	import type { LineNames, LineNamesAnswer } from './line-names.ts';

	let {
		names,
		side,
		line,
		onpick
	}: {
		names: LineNames;
		side: Side;
		line: LineNumber;
		/** A name chosen, with the line's names each once. */
		onpick: (name: NameOnLine, all: readonly NameOnLine[]) => void;
	} = $props();

	let answer = $state.raw<LineNamesAnswer>();
	let list: HTMLElement | undefined = $state();
	const once = $derived(answer?.kind === 'names' ? namesOnce(answer.names) : []);

	$effect(() => {
		const asked = { side, line };
		let stopped = false;
		answer = undefined;
		void names.of(asked.side, asked.line).then(async (read) => {
			if (stopped) return;
			answer = read;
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
