<!-- The sticky heading and folding body of a file or declaration list. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { collapseReviewed } from './collapse-reviewed.ts';

	let {
		id,
		label,
		open,
		ontoggle,
		title,
		details,
		controls,
		problem,
		children,
		closing,
		reviewed
	}: {
		id: string;
		label: string;
		open: boolean;
		ontoggle: () => void;
		title: Snippet;
		details: Snippet;
		controls: Snippet;
		problem: Snippet;
		children: Snippet;
		/** File ticks coordinate several animations and the unread filter together. */
		closing?: boolean;
		reviewed: boolean;
	} = $props();

	let body: HTMLDivElement | undefined = $state();
	let folding = $state(false);
	let wasOpen = false;
	let wasReviewed = false;
	// Measure the outgoing rows before Svelte hides them. A manual fold or a
	// panel first loaded as read has no review transition to play.
	$effect.pre(() => {
		const start = wasOpen && !open && !wasReviewed && reviewed;
		wasOpen = open;
		wasReviewed = reviewed;
		if (closing !== undefined || !start || body === undefined) return;
		const animation = collapseReviewed(
			body,
			parseFloat(getComputedStyle(body).getPropertyValue('--sticky-top')) || 0
		);
		if (animation === undefined) return;
		folding = true;
		animation.onfinish = () => {
			folding = false;
			animation.cancel();
		};
		return () => {
			animation.onfinish = null;
			animation.cancel();
			folding = false;
		};
	});
	const visible = $derived(open || (closing ?? folding));
</script>

<header class="file-head" class:folded={!visible}>
	<h3 id="{id}-heading">
		<button
			type="button"
			class="file-head-toggle quiet tool"
			id="{id}-toggle"
			aria-label={label}
			aria-expanded={open}
			aria-controls="{id}-body"
			onclick={ontoggle}
		>
			<span class="chevron" aria-hidden="true"></span>
			{@render title()}
		</button>
	</h3>
	{@render details()}
	<div class="file-head-end">{@render controls()}</div>
</header>
{@render problem()}
<div class="body" id="{id}-body" bind:this={body} hidden={!visible}>
	{@render children()}
</div>

<style>
	header:not(.folded) {
		border-bottom: 1px solid var(--color-border);
	}
	.body {
		overflow: hidden;
		border-radius: 0 0 var(--radius) var(--radius);
	}
	@media (width > 60rem) {
		header.folded {
			border-radius: var(--radius);
		}
	}
	@media (max-width: 60rem) {
		.body {
			border-radius: 0;
		}
	}
</style>
