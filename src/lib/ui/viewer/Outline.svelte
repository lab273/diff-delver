<!--
	The outline on the left of a diff (DESIGN 8.2): how much is reviewed, the
	next step, the agent's overview, then the sections in reading order with how
	far each has got. The section being read is marked and its files are listed
	under it; another's open on request. Nothing else is in it.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { MediaQuery, SvelteMap } from 'svelte/reactivity';
	import type { PartIndex } from '#lib/core/part-index.tiny.ts';
	import { describeProgress, reviewState, type ReviewState } from '#lib/core/viewer/outline.ts';
	import { describeLeftToRead } from '#lib/core/viewer/reading-places.ts';
	import { countOf, describeTally, formatCount } from '#lib/core/viewer/words.ts';
	import Mark from '#lib/ui/Mark.svelte';
	import OutlineFiles from './OutlineFiles.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import { OVERVIEW, type ReadingLine } from './reading-line.svelte.ts';
	import type { GroupInfo, Viewer } from './viewer.svelte.ts';

	let {
		viewer,
		reading,
		byFile,
		top,
		bottom,
		next,
		onnext,
		onfinish,
		onoverview,
		ongroup,
		onfile
	}: {
		viewer: Viewer;
		reading: ReadingLine;
		/** In the list of files there is no section being read. */
		byFile: boolean;
		/** How much of the window the bar above and the dock below keep. */
		top: number;
		bottom: number;
		/** The one next step, if any is left. */
		next: 'start' | 'next' | 'finish' | undefined;
		onnext: () => void;
		onfinish: () => void;
		onoverview: () => void;
		ongroup: (group: GroupInfo) => void;
		onfile: (at: PartIndex) => void;
	} = $props();

	const overall = $derived(viewer.overall);
	const progress = $derived(describeProgress(overall.reviewed, overall.units));
	const left = $derived(describeLeftToRead(overall.units - overall.reviewed, viewer.summariesLeft));
	const place = $derived(reading.place);
	/** The group being read: where the reader is, or at first the first. */
	const read = $derived(
		place?.section === OVERVIEW
			? OVERVIEW
			: (viewer.groups.find((g) => g.id === place?.section)?.id ??
					(viewer.overview !== null ? OVERVIEW : viewer.groups[0]?.id))
	);
	/** The one marked: none in the list of files, where no section is read. */
	const current = $derived(byFile ? undefined : read);
	/** The section whose files are listed: the one being read, or the first until one is. */
	const listed = $derived(byFile || read === OVERVIEW ? viewer.groups[0]?.id : read);
	/** The groups whose files the person opened or put away, until they read on into another. */
	const chosen = new SvelteMap<string, boolean>();
	/** Whether it is beside the diff: above it, files are listed only on request, so the diff is near. */
	const beside = new MediaQuery('min-width: 60.001rem', true);
	let outline = $state<HTMLElement>();

	$effect(() => {
		const id = listed;
		untrack(() => {
			if (id !== undefined) chosen.delete(id);
		});
	});

	// The outline scrolls within itself so what is being read is in it, and never the page.
	$effect(() => {
		if (current === undefined) return;
		const at = outline?.querySelector('[aria-current]')?.closest('li');
		if (outline === undefined || at == null) return;
		const view = outline.getBoundingClientRect();
		const box = at.getBoundingClientRect();
		if (box.bottom > view.bottom) {
			outline.scrollTop += Math.min(box.bottom - view.bottom, box.top - view.top);
		} else if (box.top < view.top) outline.scrollTop -= view.top - box.top;
	});

	function shapeOf(state: ReviewState): 'tick' | 'half' | 'ring' {
		switch (state) {
			case 'done':
				return 'tick';
			case 'part':
				return 'half';
			case 'none':
				return 'ring';
		}
	}
</script>

<aside
	class="outline"
	aria-label="Outline"
	style:--outline-top="{top}px"
	style:--outline-bottom="{bottom}px"
	bind:this={outline}
>
	<div class="progress">
		<p
			class="short"
			data-progress
			title="{progress.full}. Each added line, removed line and change to a file itself, such as a rename, is one change."
		>
			{progress.short}
		</p>
		<ProgressBar tally={overall} label="Reviewed" text={progress.full} />
		{#if left !== undefined}<p class="left muted">{left}</p>{/if}
		{#if next === 'finish'}
			<button type="button" class="primary" onclick={onfinish}>Finish review</button>
		{:else if next !== undefined}
			<button type="button" class="primary" aria-keyshortcuts="n" onclick={onnext}>
				{next === 'start' ? 'Start reviewing' : 'Next'}
				<kbd aria-hidden="true">n</kbd>
			</button>
		{/if}
	</div>
	<nav aria-label="Sections">
		<ol class="bare">
			{#if viewer.overview !== null}
				<li>
					<div class="row" class:current={current === OVERVIEW}>
						<a
							href="#agent-overview"
							aria-current={current === OVERVIEW ? 'location' : undefined}
							aria-describedby="overview-state"
							onclick={(event) => {
								event.preventDefault();
								onoverview();
							}}
						>
							<span class="mark"><Mark shape={viewer.overviewUnread ? 'ring' : 'tick'} /></span>
							<span class="name">Overview</span>
						</a>
						<span class="visually-hidden" id="overview-state">
							{viewer.overviewUnread ? 'Not read yet' : 'Read'}
						</span>
					</div>
				</li>
			{/if}
			{#each viewer.groups as group (group.id)}
				{@const tally = viewer.groupTally(group)}
				{@const ignored = group.key.kind === 'ignored'}
				{@const files = countOf(group.count, 'file', 'files')}
				{@const open = chosen.get(group.id) ?? (group.id === listed && beside.current)}
				<li>
					<div class="row" class:current={current === group.id} class:ignored>
						<a
							href="#{group.anchor}"
							aria-current={current === group.id ? 'location' : undefined}
							aria-describedby="{group.anchor}-state"
							onclick={(event) => {
								event.preventDefault();
								ongroup(group);
							}}
						>
							<span class="mark">
								<Mark shape={ignored ? 'dash' : shapeOf(reviewState(tally))} />
							</span>
							<span class="name">{group.name}</span>
							<span class="tally" aria-hidden="true">
								{ignored
									? files
									: tally.units === 0
										? ''
										: `${formatCount(tally.reviewed)}/${formatCount(tally.units)}`}
							</span>
						</a>
						<span class="visually-hidden" id="{group.anchor}-state">
							{ignored ? `${files}, not counted` : describeTally(tally)}
						</span>
						{#if group.count > 0}
							<button
								type="button"
								class="files quiet tool"
								aria-label="Files in {group.name}"
								aria-expanded={open}
								aria-controls="{group.anchor}-files"
								onclick={() => chosen.set(group.id, !open)}
							>
								<span class="chevron" aria-hidden="true"></span>
							</button>
						{/if}
					</div>
					<div id="{group.anchor}-files" hidden={!open}>
						{#if open}
							<OutlineFiles
								{viewer}
								{group}
								reading={!byFile && place?.section === group.id ? place.part : undefined}
								ongo={onfile}
							/>
						{/if}
					</div>
				</li>
			{/each}
		</ol>
	</nav>
</aside>

<style>
	.outline {
		grid-area: outline;
		position: sticky;
		top: var(--outline-top);
		align-self: start;
		box-sizing: border-box;
		max-height: calc(100vh - var(--outline-top) - var(--outline-bottom));
		overflow-y: auto;
		padding: var(--space-16);
	}

	.progress {
		padding: 0 var(--space-8);
	}

	.short {
		width: fit-content;
		margin: 0 0 var(--space-8);
		font-weight: var(--weight-semibold);
		font-variant-numeric: tabular-nums;
	}

	.left {
		margin: var(--space-8) 0 0;
		font-size: var(--size-small);
	}

	.progress button {
		width: 100%;
		margin-top: var(--space-12);
	}

	ol {
		display: grid;
		gap: 1px;
		margin-top: var(--space-16);
	}

	.row {
		display: flex;
		align-items: flex-start;
		border-radius: var(--radius);
	}

	.row:hover,
	.current {
		background: var(--color-hover);
	}

	a {
		display: flex;
		flex: 1;
		align-items: flex-start;
		gap: var(--space-8);
		min-width: 0;
		padding: var(--space-4) 0 var(--space-4) var(--space-8);
		border-radius: var(--radius);
		color: inherit;
		text-decoration: none;
	}

	a:focus-visible {
		outline-offset: -2px;
	}

	/* As tall as a line of the name, so the mark is level with its first one. */
	.mark {
		display: flex;
		flex: none;
		align-items: center;
		height: 1lh;
	}

	.name {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.current .name {
		font-weight: var(--weight-semibold);
	}

	.tally {
		flex: none;
		color: var(--color-muted);
		font-size: var(--size-small);
		line-height: inherit;
		font-variant-numeric: tabular-nums;
	}

	.ignored {
		color: var(--color-muted);
	}

	.files {
		flex: none;
		width: 1.75rem;
		height: 1.75rem;
		padding: 0;
		border-radius: var(--radius);
		color: var(--color-muted);
	}

	@media (max-width: 60rem) {
		.outline {
			position: static;
			max-height: none;
		}
	}

	@media (max-width: 48rem) {
		.outline {
			padding-inline: var(--space-8);
		}
	}
</style>
