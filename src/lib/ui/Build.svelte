<!--
	Which build of diff delver is running, quietly, at the right end of every
	page's bar, never on a line of its own, and before it, while it is on for
	the person's tailnet, whether it serves there (DESIGN 9.2): "On your
	tailnet", "Starting on your tailnet…" or "Not on your tailnet"
	(`tailnetBarWords`), a quiet button that opens the dialog that says it in
	full, the page's address there, that it is starting or why it is not there
	(`OnAnotherDevice.svelte`), with that in its tooltip too. As the window
	narrows, how long ago the build was made goes first, then the whole of the
	build. The header keeps what it says of the tailnet on a phone, where it has
	nothing else that says it; a Delve's bar puts it away with the build, and
	its More menu says it instead. So too, while a newer release is out and the
	person lets diff delver ask (`release-notice.svelte.ts`), "diff delver 0.3.0
	is out", a quiet button that opens the dialog with the command that
	upgrades (`NewerRelease.svelte`).
-->
<script lang="ts">
	import type { BuildWords } from '#lib/core/build-identity.ts';
	import { tailnetBarWords } from '#lib/core/tailscale/tailnet-state.ts';
	import { newerReleaseWords } from '#lib/core/releases/newer-release.ts';
	import { NEWER_RELEASE_WORDS } from './page-ids.ts';
	import { releaseNotice } from './release-notice.svelte.ts';
	import { tailnetWatch } from './tailnet-watch.svelte.ts';

	let { build, bar }: { build: BuildWords | undefined; bar: 'app' | 'delve' } = $props();

	const tailnet = tailnetWatch();
	/** What it says of the tailnet, with what its tooltip adds; nothing while it is off. */
	const onTailnet = $derived(tailnetBarWords(tailnet.state));
	const release = releaseNotice();
</script>

{#if build !== undefined || onTailnet !== undefined || release.shown !== undefined}
	<p class="build muted {bar}">
		{#if onTailnet !== undefined}
			<button
				type="button"
				class="tailnet quiet"
				aria-haspopup="dialog"
				title={onTailnet.more}
				onclick={() => (tailnet.dialogOpen = true)}
			>
				{onTailnet.words}
			</button>{/if}{#if release.shown !== undefined}{onTailnet === undefined ? '' : ' · '}<button
				type="button"
				id={bar === 'app' ? NEWER_RELEASE_WORDS : undefined}
				class="release quiet"
				aria-haspopup="dialog"
				onclick={() => (release.dialogOpen = true)}
			>
				{newerReleaseWords(release.shown)}
			</button>{/if}{#if build !== undefined}
			<!-- Read out as shown, the short commit; the full one and the exact date are its title. -->
			<span class="named" title={build.full}>
				{onTailnet === undefined && release.shown === undefined ? '' : ' · '}<span
					class="visually-hidden"
				>
					Build:
				</span>
				{build.named}{#if build.ago !== undefined}<span class="ago">{` · ${build.ago}`}</span>{/if}
			</span>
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

	/* Quiet as the words beside it, and still a control: it takes the keyboard and shows its focus. */
	.tailnet,
	.release {
		padding: 0;
		color: inherit;
		font-size: inherit;
		line-height: inherit;
	}

	.tailnet:hover,
	.release:hover {
		text-decoration: underline;
	}

	@media (max-width: 44rem) {
		.app .ago {
			display: none;
		}
	}

	@media (max-width: 30rem) {
		.app .named {
			display: none;
		}

		/* On a phone the header's words may take a second line, each kept whole, rather than run off its edge. */
		.app {
			white-space: normal;
		}

		.app button {
			white-space: nowrap;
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
