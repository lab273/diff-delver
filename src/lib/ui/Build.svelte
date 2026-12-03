<!--
	Which build of diff delver is running, quietly, at the right end of every
	page's bar, never on a line of its own, and before it, while it is on for
	the person's tailnet, whether it serves there (DESIGN 9.2): "On your
	tailnet", or "Not on your tailnet" with why in its tooltip. As the window
	narrows, how long ago the build was made goes first, then the whole of it.
-->
<script lang="ts">
	import type { BuildWords } from '#lib/core/build-identity.ts';
	import { tailnetWatch } from './tailnet-watch.svelte.ts';

	let { build, bar }: { build: BuildWords | undefined; bar: 'app' | 'delve' } = $props();

	const tailnet = tailnetWatch();
	/** What it says of the tailnet, with what its tooltip adds; nothing while it is off or starting. */
	const onTailnet = $derived.by(() => {
		const state = tailnet.state;
		switch (state.kind) {
			case 'off':
			case 'starting':
				return undefined;
			case 'serving':
				return { words: 'On your tailnet', more: `At ${state.address}` };
			case 'not-serving':
				return { words: 'Not on your tailnet', more: state.reason };
		}
	});
</script>

{#if build !== undefined || onTailnet !== undefined}
	<!-- Read out as shown, the short commit; the full one and the exact date are its title. -->
	<p class="build muted {bar}" title={build?.full}>
		{#if onTailnet !== undefined}
			<span class="tailnet" title={onTailnet.more}>{onTailnet.words}</span>{build === undefined
				? ''
				: ' · '}
		{/if}
		{#if build !== undefined}
			<span class="visually-hidden">Build:</span>
			{build.named}{#if build.ago !== undefined}<span class="ago">{` · ${build.ago}`}</span>{/if}
		{/if}
	</p>
{/if}

<style>
	.build {
		flex: none;
		margin: 0;
		font-size: var(--size-small);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	@media (max-width: 44rem) {
		.app .ago {
			display: none;
		}
	}

	@media (max-width: 30rem) {
		.app {
			display: none;
		}
	}

	/* A Delve's bar holds more, and its More menu says it when there is no room. */
	@media (max-width: 78rem) {
		.delve .ago {
			display: none;
		}
	}

	@media (max-width: 64rem) {
		.delve {
			display: none;
		}
	}
</style>
