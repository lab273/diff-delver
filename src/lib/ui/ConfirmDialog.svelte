<!--
	Asks before something that cannot be undone, such as deleting a diff: what
	will happen, with Cancel first, so Enter on what has focus never does it by
	accident, and Escape keeps everything as it was.
-->
<script lang="ts">
	import Modal from '#lib/ui/Modal.svelte';
	import type { Snippet } from 'svelte';

	let {
		open = $bindable(false),
		heading,
		confirm,
		onconfirm,
		children
	}: {
		/** Whether it is shown; closing it, with Cancel or Escape, sets this back. */
		open?: boolean;
		heading: string;
		/** What the button that does it says: "Delete". */
		confirm: string;
		onconfirm: () => void | Promise<void>;
		/** What will happen, in a sentence or two. */
		children: Snippet;
	} = $props();
	const description = $props.id();
</script>

<Modal bind:open title={heading} size="compact" {description}>
	<p id={description}>{@render children()}</p>
	{#snippet actions()}<button type="button" class="danger" onclick={onconfirm}>{confirm}</button>
	{/snippet}
</Modal>
