<!-- Preserve line breaks in review previews while exposing hidden characters on each line. -->
<script lang="ts">
	import VisibleText from '#lib/ui/VisibleText.svelte';

	let { text }: { text: string } = $props();
	const lines = $derived(text.replace(/\n$/, '').split('\n'));
</script>

{#each lines as line, i (i)}{i > 0 ? '\n' : ''}<VisibleText text={line} />{/each}
