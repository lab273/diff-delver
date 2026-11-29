<!--
	A choice in a menu (`Menu.svelte`) that is on or off, or, as one of several
	of which one is on, a radio choice, with the key that changes it too. The
	menu stays open.
-->
<script lang="ts">
	import Mark from './Mark.svelte';
	import { menuOfItem } from './menu.ts';

	let {
		kind,
		checked,
		words,
		key,
		closes = false,
		onpick
	}: {
		kind: 'checkbox' | 'radio';
		checked: boolean;
		words: string;
		key?: string;
		/** Puts the menu away, as a choice that takes the reader elsewhere does. */
		closes?: boolean;
		onpick: () => void;
	} = $props();

	const menu = menuOfItem();
</script>

<button
	type="button"
	class="menu-item quiet tool"
	role={kind === 'radio' ? 'menuitemradio' : 'menuitemcheckbox'}
	aria-checked={checked}
	tabindex="-1"
	onclick={() => {
		if (closes) menu.putAway(true);
		onpick();
	}}
>
	<span class="mark">
		{#if checked}<Mark shape={kind === 'radio' ? 'dot' : 'tick'} />{/if}
	</span>
	<span class="words">{words}</span>
	{#if key !== undefined}<kbd aria-hidden="true">{key}</kbd>{/if}
</button>

<style>
	.mark {
		display: flex;
		flex: none;
		width: 0.75rem;
	}
</style>
