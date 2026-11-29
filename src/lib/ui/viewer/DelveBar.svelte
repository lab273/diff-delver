<!--
	A Delve's bar (DESIGN 8.2), kept at the top as the page scrolls, in place of
	the header other pages have: the name, which goes to all the Delves; the
	Delve's title, which opens the panel of other Delves; its repository, its
	size and, for a pull request, the link to it on GitHub; what needs
	attention; the tools; and which build this is. One line: what there is no
	room for is cut short, with all of it in its title, or is in More.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Snippet } from 'svelte';
	import type { DiffSummary } from '#lib/api/schemas.ts';
	import type { BuildWords } from '#lib/core/build-identity.ts';
	import { formatCount } from '#lib/core/viewer/words.ts';
	import Build from '#lib/ui/Build.svelte';
	import DiffSize from '#lib/ui/DiffSize.svelte';
	import { DELVE_TITLE, OPEN_FILE } from './bar-ids.ts';

	let {
		summary,
		build,
		onswitch,
		onsearch,
		onopenfile,
		notices,
		menus,
		height = $bindable(0)
	}: {
		summary: DiffSummary;
		build: BuildWords | undefined;
		onswitch: () => void;
		onsearch: () => void;
		onopenfile: () => void;
		notices: Snippet;
		menus: Snippet;
		/** How tall the bar is, so the page keeps what it goes to clear of it. */
		height?: number;
	} = $props();

	const files = $derived(
		summary.size.files === 1 ? '1 file' : `${formatCount(summary.size.files)} files`
	);
</script>

<header class="delve" bind:offsetHeight={height}>
	<a href={resolve('/')} class="product quiet" title="Your Delves">diff delver</a>
	<h1>
		<button
			type="button"
			class="quiet tool"
			id={DELVE_TITLE}
			aria-haspopup="dialog"
			aria-keyshortcuts="d"
			aria-describedby="delve-title-does"
			title={summary.title}
			onclick={onswitch}
		>
			<span class="clip">{summary.title}</span>
			<span class="chevron" aria-hidden="true"></span>
		</button>
	</h1>
	<span class="visually-hidden" id="delve-title-does">Open another Delve</span>
	<p class="about muted">
		<span class="clip" title={summary.directory}>{summary.repository}</span>
		<span class="size" title={summary.sizeText}>
			<span class="files">{files}</span>
			<span class="whole">
				<DiffSize added={summary.size.added} removed={summary.size.removed} />
			</span>
			<span class="apart">
				<DiffSize
					added={summary.size.added}
					removed={summary.size.removed}
					tests={summary.size.tests}
				/>
			</span>
		</span>
		{#if summary.pullRequest !== null}
			<a
				class="github"
				href={summary.pullRequest.address}
				target="_blank"
				rel="external noopener noreferrer"
			>
				<span class="visually-hidden">{summary.pullRequest.text.replace(/GitHub$/, '')}</span>GitHub
			</a>
		{/if}
	</p>
	<div class="end">
		{@render notices()}
		<div class="tools" role="group" aria-label="Tools">
			<button type="button" class="quiet tool" aria-keyshortcuts="/ Control+f" onclick={onsearch}>
				Search
			</button>
			<button
				type="button"
				class="file quiet tool"
				id={OPEN_FILE}
				aria-keyshortcuts="t"
				onclick={onopenfile}
			>
				Open file
			</button>
			{@render menus()}
		</div>
		<Build {build} bar="delve" />
	</div>
</header>

<style>
	header {
		position: sticky;
		top: 0;
		z-index: 4;
		box-sizing: border-box;
		display: flex;
		align-items: center;
		gap: var(--space-4) var(--space-16);
		min-height: 3rem;
		padding: var(--space-4) var(--space-24);
		border-bottom: 1px solid var(--color-border);
		background: var(--color-subtle);
	}

	.product {
		flex: none;
		color: var(--color-muted);
		white-space: nowrap;
	}

	/* A quiet button: its words, not its edge, stand off from the name. */
	h1 {
		flex: 0 1 auto;
		min-width: 7rem;
		margin: 0 0 0 calc(-1 * var(--space-12));
		font-size: var(--size-body);
	}

	h1 button {
		max-width: 100%;
		font-size: var(--size-large);
		font-weight: var(--weight-semibold);
	}

	h1 .chevron {
		margin-top: calc(-1 * var(--space-4));
		transform: rotate(45deg);
	}

	.clip {
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.about {
		display: flex;
		flex: 0 100 auto;
		align-items: baseline;
		gap: var(--space-12);
		min-width: 0;
		margin: 0 0 0 calc(-1 * var(--space-12));
		/* Cut short first, with room for its link's focus ring. */
		overflow: clip;
		overflow-clip-margin: 4px;
	}

	.size {
		display: flex;
		flex: none;
		align-items: baseline;
		gap: var(--space-8);
		white-space: nowrap;
	}

	.whole {
		display: none;
	}

	.github {
		flex: none;
	}

	.end {
		display: flex;
		flex: 1 1 auto;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-12);
		min-width: 0;
	}

	.tools {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--space-2);
	}

	/* Quiet buttons: their words, not their edges, line up with the page's right edge. */
	.tools:last-child {
		margin-right: calc(-1 * var(--space-12));
	}

	/* Less room: first how many of the lines are tests, then the size, then the rest of what it is about. */
	@media (max-width: 78rem) {
		.apart {
			display: none;
		}

		.whole {
			display: inline;
		}
	}

	@media (max-width: 64rem) {
		.tools {
			margin-right: calc(-1 * var(--space-12));
		}

		.files {
			display: none;
		}
	}

	@media (max-width: 48rem) {
		header {
			flex-wrap: wrap;
			padding-inline: var(--space-16);
		}

		.product,
		.about {
			display: none;
		}

		h1 {
			flex: 1 1 0;
		}

		.end {
			display: contents;
		}

		/* Under the title and the tools, only while there is something to say. */
		.end > :global(.notices) {
			order: 1;
			flex-basis: 100%;
		}
	}

	@media (pointer: coarse) {
		header :global(.tool) {
			min-height: 2.75rem;
		}
	}

	@media (max-width: 40rem) {
		.file {
			display: none;
		}
	}
</style>
