<!--
	Why a tick did not happen, said where it was made, as an alert: "Nothing was
	marked." and why, with what to do; when the diff has a newer version than the
	page shows, the way to it.
-->
<script lang="ts">
	let {
		message,
		behind,
		onshownewer
	}: {
		message: string;
		/** The diff has a newer version than the page shows. */
		behind: boolean;
		onshownewer: () => void;
	} = $props();
</script>

<div class="refused">
	<p class="problem" role="alert">{message}</p>
	{#if behind}
		<button type="button" class="small" onclick={onshownewer}>Show the new version</button>
	{/if}
</div>

<style>
	.refused {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
		padding: var(--space-8) var(--space-12);
	}

	p {
		margin: 0;
	}
</style>
