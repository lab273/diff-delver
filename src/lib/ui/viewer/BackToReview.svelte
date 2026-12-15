<!-- A single way out of a definition, its references or the whole file trail. -->
<script lang="ts">
	let { onclick }: { onclick: () => void } = $props();
</script>

<button type="button" {onclick}>
	<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
		<path
			d="M14 8H2m5-5L2 8l5 5"
			stroke="currentColor"
			stroke-width="1.8"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
	</svg>
	Back to the review
</button>

<style>
	button {
		flex: none;
		color: var(--color-accent);
		border-color: currentColor;
		background: var(--color-chosen);
	}

	button:hover {
		color: var(--color-text);
		background: var(--color-chosen);
	}

	@media (max-width: 40rem) {
		button {
			min-height: 2.75rem;
		}
	}
</style>
