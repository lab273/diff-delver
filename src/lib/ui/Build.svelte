<!--
	Which build of diff delver is running, quietly, at the right end of every
	page's bar, never on a line of its own: as the window narrows, how long ago
	it was made goes first, then the whole of it.
-->
<script lang="ts">
	import type { BuildWords } from '#lib/core/build-identity.ts';

	let { build, bar }: { build: BuildWords | undefined; bar: 'app' | 'delve' } = $props();
</script>

{#if build !== undefined}
	<!-- Read out as shown, the short commit; the full one and the exact date are its title. -->
	<p class="build muted {bar}" title={build.full}>
		<span class="visually-hidden">Build:</span>
		{build.named}{#if build.ago !== undefined}<span class="ago">{` · ${build.ago}`}</span>{/if}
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
