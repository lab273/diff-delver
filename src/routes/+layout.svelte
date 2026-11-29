<script lang="ts">
	import { resolve } from '$app/paths';
	// The bundled fonts, served with the app: no network requests at run time.
	// Regular and semibold, upright and italic, for text and for code: with
	// font-synthesis: none (src/app.css) a face that is not here is never faked,
	// so emphasis needs its own face to show.
	import '@fontsource/inter/400.css';
	import '@fontsource/inter/400-italic.css';
	import '@fontsource/inter/600.css';
	import '@fontsource/inter/600-italic.css';
	import '@fontsource/jetbrains-mono/400.css';
	import '@fontsource/jetbrains-mono/400-italic.css';
	import '@fontsource/jetbrains-mono/600.css';
	import '@fontsource/jetbrains-mono/600-italic.css';
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { describeBuild } from '#lib/core/build-identity.ts';
	import { parseReportId } from '#lib/core/report-id.tiny.ts';
	import DaemonReplaced from '#lib/ui/DaemonReplaced.svelte';
	import DelveSwitcherPanel from '#lib/ui/DelveSwitcherPanel.svelte';
	import { provideDelveSwitcher } from '#lib/ui/delve-switcher.svelte.ts';
	import { pageReady } from '#lib/ui/early-input.ts';
	import { onMount } from 'svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	const switcher = provideDelveSwitcher();

	/** Which build is running, by the daemon's clock, so it reads the same on every run of a journey. */
	const build = $derived(describeBuild(data.build, data.now));

	/** The Delve the page is of, when it is a Delve's page: there the panel that opens another is drawn. */
	const delve = $derived.by(() => {
		if (page.route.id !== '/diffs/[id]') return undefined;
		const id = parseReportId(page.params.id ?? '');
		return id.ok ? id.value : undefined;
	});

	// A link in the panel was followed: the panel is put away before the next page is drawn.
	onNavigate(() => {
		switcher.open = false;
	});

	// Runs after the page's own, so its key handlers are in place for the keys kept until now.
	onMount(pageReady);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<header>
	<a href={resolve('/')} class="product quiet">diff delver</a>
	<nav aria-label="Pages">
		<a class="quiet" href={resolve('/')} aria-current={page.route.id === '/' ? 'page' : undefined}>
			Your Delves
		</a>
	</nav>
	{#if build !== undefined}
		<!-- Read out as shown, the short commit; the full one and the exact date are its title. -->
		<p class="build muted" title={build.full}>
			<span class="visually-hidden">Build:</span>
			{build.named}{#if build.ago !== undefined}<span class="ago">{` · ${build.ago}`}</span>{/if}
		</p>
	{/if}
</header>

<main>
	<DaemonReplaced servedBy={data.daemonVersion} />
	<!-- Another Delve gets a page of its own, as when it is opened from the list. -->
	{#key delve}
		{@render children()}
	{/key}
</main>

{#if delve !== undefined}
	<DelveSwitcherPanel {switcher} current={delve} />
{/if}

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

	/*
	 * Quiet, at the right end, and never on a line of its own: how long ago goes
	 * first as the window narrows, then the whole of it.
	 */
	.build {
		margin: 0 0 0 auto;
		font-size: var(--size-small);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	@media (max-width: 44rem) {
		.ago {
			display: none;
		}
	}

	@media (max-width: 30rem) {
		.build {
			display: none;
		}
	}

	main {
		flex: 1 0 auto;
		box-sizing: border-box;
		width: 100%;
		max-width: 59rem;
		margin: 0 auto;
		padding: var(--space-24) var(--space-24) var(--space-32);
	}
</style>
