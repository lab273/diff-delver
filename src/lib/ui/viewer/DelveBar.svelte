<!--
	A Delve's bar (DESIGN 8.2), kept at the top as the page scrolls, in place of
	the header other pages have: the name, which goes to all the Delves; the
	Delve's title, which opens the panel of other Delves; its repository, its
	size and, for a pull request, the link to it on GitHub; what needs
	attention; the tools; and which build this is. The tools and the notice
	keep their room; the title gives way, cut short, with all of it in its
	tooltip.

	Full, the title has a line of its own, on as many as two lines; compact
	(`bar-fold.svelte.ts`), one line holds the title, the notice and the tools.
	On a phone only the notice stays, with the tools a tap away beside Sections.
	Drawn in, the bar keeps the height it had full in the page's flow and is
	pushed up out of the window by all but its last line, so the code under it
	never moves; only what shows of it is its `height`, which the page clears.
	It stays full while the keyboard is in it, while one of its menus or the
	panel of what needs attention is open, or while `held`, as while the Delve
	switcher is open; a press or a tap that only leaves focus on a control
	does not hold it.
-->
<script lang="ts">
	import PullRequestBadge from '#lib/ui/PullRequestBadge.svelte';
	import { resolve } from '$app/paths';
	import type { Snippet } from 'svelte';
	import type { DiffSummary } from '#lib/api/schemas.ts';
	import type { BuildWords } from '#lib/core/build-identity.ts';
	import { formatCount } from '#lib/core/viewer/words.ts';
	import Build from '#lib/ui/Build.svelte';
	import DiffSize from '#lib/ui/DiffSize.svelte';
	import type { BarFold } from './bar-fold.svelte.ts';
	import { DELVE_TITLE, OPEN_FILE } from './bar-ids.ts';

	let {
		summary,
		build,
		onswitch,
		onsearch,
		onopenfile,
		discussion,
		notices,
		menus,
		fold,
		held,
		height = $bindable(0),
		fullHeight = $bindable(0)
	}: {
		summary: DiffSummary;
		build: BuildWords | undefined;
		onswitch: () => void;
		onsearch: () => void;
		onopenfile: () => void;
		discussion: Snippet;
		notices: Snippet;
		menus: Snippet;
		/** Whether the bar is full or compact. */
		fold: BarFold;
		/** Keeps the bar full, as while the Delve switcher it opens is open. */
		held: boolean;
		/** How much of the window the bar takes, so the page keeps what it goes to clear of it. */
		height?: number;
		/** How tall the bar is full: where the reader has scrolled past it, and its room in the page. */
		fullHeight?: number;
	} = $props();

	let bar = $state<HTMLElement>();
	/** Whether the keyboard is in the bar: focus it shows, not a press that left focus there. */
	let keyboardIn = $state(false);
	/** Whether one of its menus, or the panel of what needs attention, is open. */
	let opened = $state(false);
	const compact = $derived(fold.compact && !held && !keyboardIn && !opened);

	// Held, it opens out, and stays so until the reader scrolls down again.
	$effect(() => {
		if (held || keyboardIn || opened) fold.open();
	});
	/**
	 * How tall the bar is in one shape or the other, measured now: its class
	 * changed for the measuring and put back in the same task, so nothing is
	 * drawn in between.
	 */
	function heightAs(shape: boolean): number {
		const header = bar?.parentElement;
		if (bar === undefined || header == null) return 0;
		const was = header.classList.contains('compact');
		header.classList.toggle('compact', shape);
		const measured = bar.offsetHeight;
		header.classList.toggle('compact', was);
		return measured;
	}

	// When a move the page makes draws it in, what shows of it is measured at once, so the
	// move is worked out against what will stay at the top.
	$effect(() =>
		fold.onChange(() => {
			height = heightAs(compact);
		})
	);
	// Measured at once when it draws in or opens out, before the window is drawn, so it is never
	// drawn at the wrong place; otherwise as it changes, by the binding.
	let shape: boolean | undefined;
	$effect(() => {
		if (bar === undefined || shape === compact) return;
		const first = shape === undefined;
		shape = compact;
		if (first) return;
		height = bar.offsetHeight;
		if (!compact) fullHeight = height;
	});
	$effect(() => {
		if (!compact && height > 0) fullHeight = height;
	});
	// Drawn in, how tall it would be full is measured again whenever it could have changed: the
	// window's size, or what the bar holds, such as a notice that came.
	$effect(() => {
		const element = bar;
		if (element === undefined || !compact) return;
		const measure = (): void => {
			fullHeight = heightAs(false);
		};
		measure();
		const changes = new MutationObserver(measure);
		changes.observe(element, { subtree: true, childList: true, characterData: true });
		// A resize can load another font weight once the full title wraps.
		// Measure again when its final metrics are available.
		document.fonts.addEventListener('loadingdone', measure);
		window.addEventListener('resize', measure);
		return () => {
			changes.disconnect();
			document.fonts.removeEventListener('loadingdone', measure);
			window.removeEventListener('resize', measure);
		};
	});
	$effect(() => {
		fold.past = fullHeight;
	});
	// Whether a menu or the notice panel is open, from the buttons that open them, which may go while open.
	$effect(() => {
		const element = bar;
		if (element === undefined) return;
		const look = (): void => {
			opened = element.querySelector('[aria-expanded="true"]') !== null;
		};
		look();
		const changes = new MutationObserver(look);
		changes.observe(element, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['aria-expanded']
		});
		return () => {
			changes.disconnect();
		};
	});

	const files = $derived(
		summary.size.files === 1 ? '1 file' : `${formatCount(summary.size.files)} files`
	);
</script>

<header
	class="delve"
	class:compact
	style:height={compact ? `${String(fullHeight)}px` : undefined}
	style:top={compact ? `${String(height - fullHeight)}px` : undefined}
	onfocusin={(event) => {
		keyboardIn = event.target instanceof Element && event.target.matches(':focus-visible');
	}}
	onfocusout={(event) => {
		// Focus going on within the bar says itself whether the keyboard took it there.
		if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
			keyboardIn = false;
	}}
>
	<div class="bar" bind:this={bar} bind:offsetHeight={height}>
		<a href={resolve('/')} class="product quiet" title="Your Delves" aria-label="diff delver">
			<span>diff delver</span>
		</a>
		<div class="heading">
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
					<span class="title">{summary.title}</span>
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
					{#if summary.pullRequest.status !== null}
						<PullRequestBadge status={summary.pullRequest.status} />
					{/if}
					<a
						class="github"
						href={summary.pullRequest.address}
						target="_blank"
						rel="external noopener noreferrer"
					>
						<span class="visually-hidden">
							{summary.pullRequest.text.replace(/GitHub$/, '')}
						</span>GitHub
					</a>
				{/if}
			</p>
			{@render discussion()}
		</div>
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
	</div>
</header>

<style>
	header {
		position: sticky;
		top: 0;
		z-index: 4;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
	}

	@media (prefers-reduced-motion: no-preference) {
		header {
			transition: top 150ms ease-out;
		}
	}

	/* Never squeezed into the room the bar keeps drawn in, so it can be measured as it is full. */
	.bar {
		flex: none;
		box-sizing: border-box;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-areas: 'product end' 'heading heading';
		align-items: center;
		gap: 0 var(--space-16);
		min-height: 3rem;
		padding: var(--space-4) var(--space-24);
		border-bottom: 1px solid var(--color-border);
		background: var(--color-subtle);
	}

	.compact .bar {
		grid-template-areas: 'heading end';
	}

	.product {
		grid-area: product;
		justify-self: start;
		color: var(--color-muted);
	}

	/* The title, and beside it, or under it when there is no room, what the Delve is of. */
	.heading {
		grid-area: heading;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--space-16);
		min-width: 0;
	}

	/* A quiet button: its words, not its edge, stand off from the bar's edge. */
	h1 {
		flex: 0 1 auto;
		min-width: 0;
		margin: 0 0 0 calc(-1 * var(--space-12));
		font-size: var(--size-body);
	}

	h1 button {
		max-width: 100%;
		font-size: var(--size-large);
		font-weight: var(--weight-semibold);
		text-align: start;
	}

	h1 .chevron {
		margin-top: calc(-1 * var(--space-4));
		transform: rotate(45deg);
	}

	/* Full, on as many as two lines before it is cut short; compact, on one. */
	.title {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		white-space: normal;
		overflow-wrap: anywhere;
	}

	.compact .title {
		display: block;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.compact .end > :global(.build) {
		display: none;
	}

	/* Out of sight, but still in the keyboard's way round: reached, they open the bar out. */
	.compact .product,
	.compact .heading :global(.open-discussion),
	.compact .about {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.clip {
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.about {
		display: flex;
		flex: 0 1 auto;
		align-items: baseline;
		gap: var(--space-12);
		min-width: 0;
		margin: 0;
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

	/* The badge's SVG supplies its baseline. Centre the whole pill on the text row. */
	.about > :global(.pull-status) {
		align-self: center;
	}

	.github {
		flex: none;
	}

	/* What needs attention and the tools: never cut short by the title. */
	.end {
		grid-area: end;
		display: flex;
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
	.tools:last-child,
	.compact .tools {
		margin-right: calc(-1 * var(--space-12));
	}

	/* Less room: first how many of the lines are tests, then how many files. */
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
		.bar {
			row-gap: var(--space-4);
			padding-inline: var(--space-16);
		}

		.end {
			display: contents;
		}

		.tools {
			grid-area: end;
			justify-self: end;
		}

		/* Under the title, only while there is something to say. */
		.end > :global(.notices) {
			grid-row: 3;
			grid-column: 1 / -1;
			justify-self: start;
			max-width: 100%;
		}

		.compact .end > :global(.notices) {
			grid-row: 2;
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

		.bar {
			padding-block: 0;
			row-gap: 0;
		}

		.tools :global(.tool) {
			padding-inline: var(--space-8);
		}

		.tools {
			margin-right: calc(-1 * var(--space-8));
		}

		/* Keep the tab stops. Keyboard focus restores the bar before painting. */
		.compact .heading,
		.compact .tools {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}

		.compact .bar {
			display: block;
			min-height: 0;
			border-bottom: 0;
		}

		.end > :global(.notices) {
			padding-block: var(--space-4);
		}
	}
	@media (max-width: 22rem) {
		.product span {
			display: none;
		}

		header:not(.compact) .product {
			min-width: 2.75rem;
			min-height: 2.75rem;
		}
	}
</style>
