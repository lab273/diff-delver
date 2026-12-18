<!--
	What every page has: on every page but a Delve's, the header
	(`AppHeader.svelte`) and what says the daemon was replaced; on a Delve's
	page, which draws its own bar and main part, the panel that opens another
	Delve (`DelveSwitcherPanel.svelte`), with each Delve given a page of its
	own, so nothing of one Delve's page is carried to the next; and, drawn once
	for every page, the dialogs Open on another device and the newer release.
	The watches it makes (the daemon, the tailnet, the newer release and the
	Delve switcher) are handed down as context. Every page is sent with a
	Content-Security-Policy (`csp` in `vite.config.ts`): nothing loads from
	outside the daemon and only its own scripts run.
-->
<script lang="ts">
	// The bundled fonts, served with the app: no network requests at run time.
	// Regular and semibold, upright and italic, for text and for code: with
	// font-synthesis: none (src/app.css) a face that is not here is never faked,
	// so emphasis needs its own face to show. Iosevka, code's typeface on a
	// narrow window, comes as regular and bold alone: semibold code is drawn
	// bold in it and italic code upright. A browser downloads a face only when
	// text on the page is drawn in it.
	import '@fontsource/inter/400.css';
	import '@fontsource/inter/400-italic.css';
	import '@fontsource/inter/600.css';
	import '@fontsource/inter/600-italic.css';
	import '@fontsource/jetbrains-mono/400.css';
	import '@fontsource/jetbrains-mono/400-italic.css';
	import '@fontsource/jetbrains-mono/600.css';
	import '@fontsource/jetbrains-mono/600-italic.css';
	import '@fontsource/iosevka/400.css';
	import '@fontsource/iosevka/400-italic.css';
	import '@fontsource/iosevka/700.css';
	import '@fontsource/iosevka/700-italic.css';
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { onNavigate } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { describeBuild } from '#lib/core/build-identity.ts';
	import { parseReportId } from '#lib/core/report-id.tiny.ts';
	import AppHeader from '#lib/ui/AppHeader.svelte';
	import { appColors } from '#lib/ui/app-colors.ts';
	import DaemonReplaced from '#lib/ui/DaemonReplaced.svelte';
	import { provideDaemonWatch } from '#lib/ui/daemon-watch.svelte.ts';
	import DelveSwitcherPanel from '#lib/ui/DelveSwitcherPanel.svelte';
	import { provideDelveSwitcher } from '#lib/ui/delve-switcher.svelte.ts';
	import { pageReady } from '#lib/ui/early-input.ts';
	import ReviewSyncStatus from '#lib/ui/ReviewSyncStatus.svelte';
	import SyncSpinner from '#lib/ui/SyncSpinner.svelte';
	import NewerRelease from '#lib/ui/NewerRelease.svelte';
	import OnAnotherDevice from '#lib/ui/OnAnotherDevice.svelte';
	import { provideReleaseNotice } from '#lib/ui/release-notice.svelte.ts';
	import { provideTailnetWatch } from '#lib/ui/tailnet-watch.svelte.ts';
	import { onMount, untrack } from 'svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	// Firefox on Android can take its status bar colour from the installed
	// manifest even when the page supplies matching theme-color metadata.
	let theme = $state<keyof typeof appColors>();
	onMount(() => {
		const dark = matchMedia('(prefers-color-scheme: dark)');
		const update = (): void => {
			theme = dark.matches ? 'dark' : 'light';
		};
		update();
		dark.addEventListener('change', update);
		return () => {
			dark.removeEventListener('change', update);
		};
	});

	const switcher = provideDelveSwitcher();
	const daemon = provideDaemonWatch();
	// What the load read with the page; asked again when the person comes back to it.
	const tailnet = provideTailnetWatch(untrack(() => data.tailnet));
	// The load runs again, as when asking for a newer release is turned on or off: what it read then is the latest.
	$effect(() => {
		tailnet.take(data.tailnet);
	});
	// Whether a newer release is out, read with the page and again once asking is turned on or off.
	const release = provideReleaseNotice(untrack(() => data.release));
	$effect(() => {
		release.take(data.release);
	});

	/** Which build is running, by the daemon's clock, so it reads the same on every run of a journey. */
	const build = $derived(describeBuild(data.build, data.now, data.instance));

	/** The Delve the page is of, when it is a Delve's page: there the panel that opens another is drawn. */
	const delve = $derived.by(() => {
		if (page.route.id !== '/diffs/[id]') return undefined;
		const id = parseReportId(page.params.id ?? '');
		return id.ok ? id.value : undefined;
	});

	// A link was followed: the panel and the tailnet's dialog are put away before the next page is drawn.
	onNavigate(() => {
		switcher.open = false;
		tailnet.dialogOpen = false;
		release.dialogOpen = false;
	});

	/** A Delve's page has a bar of its own in place of the header, and draws its own main part. */
	const ownBar = $derived(page.route.id === '/diffs/[id]' && page.error === null);

	// The list and switcher show progress on the chosen entry itself.
	const openingFromLink = $derived(
		navigating.type === 'link' &&
			navigating.to?.route.id === '/diffs/[id]' &&
			page.route.id !== '/' &&
			!switcher.open
	);

	// Runs after the page's own, so its key handlers are in place for the keys kept until now.
	onMount(pageReady);

	// The version the page's scripts came with: the first one it was given.
	const servedBy = untrack(() => data.daemonVersion);
	onMount(() => daemon.watch(servedBy));
	onMount(() => tailnet.watch());
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<link
		rel="manifest"
		href={theme ? `/manifest.webmanifest?theme=${theme}` : '/manifest.webmanifest'}
	/>
	<link rel="apple-touch-icon" href="/icon-maskable.png" />
	<meta name="color-scheme" content="light dark" />
	<meta
		name="theme-color"
		media="(prefers-color-scheme: light)"
		content={appColors.light.theme_color}
	/>
	<meta
		name="theme-color"
		media="(prefers-color-scheme: dark)"
		content={appColors.dark.theme_color}
	/>
</svelte:head>

{#if ownBar}
	<!-- Another Delve gets a page of its own, as when it is opened from the list. -->
	{#key delve}
		{@render children()}
	{/key}
{:else}
	<AppHeader {build} />
	<main class="page">
		<DaemonReplaced {daemon} />
		{@render children()}
	</main>
{/if}

{#if delve !== undefined}
	<DelveSwitcherPanel {switcher} current={delve} />
{/if}

<OnAnotherDevice />
<NewerRelease />

<ReviewSyncStatus />

{#if openingFromLink}
	<div class="opening" role="status"><SyncSpinner /> Loading Delve…</div>
{/if}

<style>
	.opening {
		position: fixed;
		z-index: 5;
		top: calc(env(safe-area-inset-top) + var(--space-12));
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: var(--space-8);
		width: max-content;
		padding: var(--space-8) var(--space-12);
		color: var(--color-accent);
		background: var(--color-background);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
		pointer-events: none;
	}
</style>
