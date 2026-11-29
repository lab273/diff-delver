<!--
	Something to do in a menu (`Menu.svelte`), with the key that does it too.
	The menu is put away first, with the keyboard back on its button, so what it
	does may take the keyboard from there.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { menuOfItem } from './menu.ts';

	let {
		key,
		narrow = false,
		onpick,
		children
	}: {
		/** The key that does the same, as a person reads it. */
		key?: string;
		/** Only on a narrow window, where the bar has no room for its button. */
		narrow?: boolean;
		onpick: () => void;
		children: Snippet;
	} = $props();

	const menu = menuOfItem();
</script>

<button
	type="button"
	class="menu-item quiet tool"
	class:narrow
	role="menuitem"
	tabindex="-1"
	onclick={() => {
		menu.putAway(true);
		onpick();
	}}
>
	<span class="words">{@render children()}</span>
	{#if key !== undefined}<kbd aria-hidden="true">{key}</kbd>{/if}
</button>
