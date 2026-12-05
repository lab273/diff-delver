<!-- The header of every page but a Delve's, whose own bar takes its place (`DelveBar.svelte`). -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { BuildWords } from '#lib/core/build-identity.ts';
	import Build from './Build.svelte';
	import { YOUR_DELVES_LINK } from './page-ids.ts';

	let { build }: { build: BuildWords | undefined } = $props();
</script>

<header>
	<a href={resolve('/')} class="product quiet">diff delver</a>
	<nav aria-label="Pages">
		<a
			id={YOUR_DELVES_LINK}
			class="quiet"
			href={resolve('/')}
			aria-current={page.route.id === '/' ? 'page' : undefined}
		>
			Your Delves
		</a>
	</nav>
	<div class="end"><Build {build} bar="app" /></div>
</header>

<style>
	header {
		border-bottom: 1px solid var(--color-border);
		background: var(--color-subtle);
		padding: var(--space-12) var(--space-24);
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8) var(--space-24);
	}

	nav {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8) var(--space-16);
	}

	nav a[aria-current='page'] {
		color: var(--color-muted);
	}

	.product {
		font-weight: var(--weight-semibold);
	}

	.end {
		margin-left: auto;
	}
</style>
