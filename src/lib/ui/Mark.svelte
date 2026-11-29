<!--
	A small mark drawn as a shape, so it says what it says without colour: a
	tick, a half-filled and an empty ring, a dash, and a dot for the one choice
	of several that is on. What it means is said in words beside it.
-->
<script lang="ts">
	let { shape }: { shape: 'tick' | 'half' | 'ring' | 'dash' | 'dot' } = $props();
</script>

<svg class={shape} viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
	{#if shape === 'tick'}
		<path d="M2.5 8.5 L6.5 12.5 L13.5 4" fill="none" stroke="currentColor" stroke-width="2.25" />
	{:else if shape === 'half'}
		<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="2" />
		<path d="M8 2 A6 6 0 0 0 8 14 Z" fill="currentColor" />
	{:else if shape === 'ring'}
		<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="2" />
	{:else if shape === 'dash'}
		<path d="M3 8 H13" stroke="currentColor" stroke-width="2" />
	{:else}
		<circle cx="8" cy="8" r="4" fill="currentColor" />
	{/if}
</svg>

<style>
	svg {
		flex: none;
	}

	.tick,
	.half {
		color: var(--color-primary);
	}

	.ring,
	.dash {
		color: var(--color-muted);
	}

	.dot {
		color: var(--color-accent);
	}
</style>
