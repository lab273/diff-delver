<!--
	What else a Delve's page offers, in the bar's More menu (DESIGN 8.2): the
	bookmark and the way back to it, the Delve's history, its details, the
	keyboard shortcuts and all the person's Delves; while diff delver is on for
	the person's tailnet, opening this page on another device there, or that
	it is starting there or why it is not on the tailnet now (DESIGN 9.2);
	while a newer release is out, that it is, which opens the dialog with the
	command that upgrades (`NewerRelease.svelte`), at every width, since the bar
	puts the words beside the build away on a narrow window or drawn in; on a
	window too narrow for them in the bar, also opening a file and which build
	this is.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import type { BuildWords } from '#lib/core/build-identity.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import {
		NOT_ON_YOUR_TAILNET,
		STARTING_ON_YOUR_TAILNET
	} from '#lib/core/tailscale/tailnet-state.ts';
	import Menu from '#lib/ui/Menu.svelte';
	import MenuItem from '#lib/ui/MenuItem.svelte';
	import { newerReleaseWords } from '#lib/core/releases/newer-release.ts';
	import { releaseNotice } from '#lib/ui/release-notice.svelte.ts';
	import { tailnetWatch } from '#lib/ui/tailnet-watch.svelte.ts';
	import { MORE_MENU } from './bar-ids.ts';
	import type { Bookmark } from './bookmark.ts';

	let {
		id,
		bookmark,
		history,
		build,
		onopenfile,
		onbookmark,
		onreturn,
		onlink,
		ondetails,
		onshortcuts
	}: {
		id: ReportId;
		bookmark: Bookmark | undefined;
		/** Whether the Delve has a history to read. */
		history: boolean;
		build: BuildWords | undefined;
		onopenfile: () => void;
		onbookmark: () => void;
		onreturn: () => void;
		onlink: (() => void) | undefined;
		ondetails: () => void;
		onshortcuts: () => void;
	} = $props();

	const tailnet = tailnetWatch();
	/** Shows this page's address on the tailnet, or that diff delver is starting there or why it is not there now. */
	const openTailnet = (): void => {
		tailnet.dialogOpen = true;
	};
	const release = releaseNotice();
</script>

<Menu label="More" id={MORE_MENU}>
	<div role="group" aria-label="In this Delve">
		<MenuItem key="t" narrow onpick={onopenfile}>Open file</MenuItem>
		<MenuItem key="b" onpick={onbookmark}>Bookmark this spot</MenuItem>
		{#if bookmark !== undefined}
			<MenuItem key="Shift+B" onpick={onreturn}>
				Return to bookmark <span class="place path">{shownPath(bookmark.path)}</span>
			</MenuItem>
		{/if}
	</div>
	<div role="group" aria-label="About this Delve">
		{#if history}
			<a
				class="menu-item"
				role="menuitem"
				tabindex="-1"
				href={resolve('/diffs/[id]/history', { id })}
			>
				History of this Delve
			</a>
		{/if}
		{#if onlink !== undefined}
			<MenuItem onpick={onlink}>Link pull request…</MenuItem>
		{/if}
		<MenuItem onpick={ondetails}>Details</MenuItem>
	</div>
	<div role="group" aria-label="diff delver">
		{#if tailnet.state.kind === 'serving'}
			<MenuItem onpick={openTailnet}>Open on another device</MenuItem>
		{:else if tailnet.state.kind === 'starting'}
			<MenuItem onpick={openTailnet}>{STARTING_ON_YOUR_TAILNET}</MenuItem>
		{:else if tailnet.state.kind === 'not-serving'}
			<MenuItem onpick={openTailnet}>{NOT_ON_YOUR_TAILNET}</MenuItem>
		{/if}
		{#if release.shown !== undefined}
			<MenuItem onpick={() => (release.dialogOpen = true)}>
				{newerReleaseWords(release.shown)}
			</MenuItem>
		{/if}
		<MenuItem key="?" onpick={onshortcuts}>Keyboard shortcuts</MenuItem>
		<a class="menu-item" role="menuitem" tabindex="-1" href={resolve('/')}>Your Delves</a>
	</div>
	{#snippet foot()}
		{#if build !== undefined}
			<p class="build muted" title={build.full}>
				<span class="visually-hidden">Build:</span>
				{build.text}
			</p>
		{/if}
	{/snippet}
</Menu>

<style>
	.place {
		display: block;
		color: var(--color-muted);
	}

	.build {
		margin: var(--space-4) 0 0;
		padding: var(--space-4) var(--space-8);
		border-top: 1px solid var(--color-border);
		font-size: var(--size-small);
	}

	/* Wider, the bar itself says it (`DelveBar.svelte`). */
	@media (width > 78rem) {
		.build {
			display: none;
		}
	}
</style>
