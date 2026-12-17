<!--
	The outline on the left of a diff (DESIGN 8.2): how much is reviewed, the
	next step, the agent's overview, then the sections in reading order with how
	far each has got, and the tests shown apart as a list of their own after
	them. The section being read is marked and its files are listed
	under it; another's open on request. Nothing else is in it.

	Only the sections scroll, within it, so progress and the next step stay in
	sight; its foot always ends above the dock, and when even a row does not fit
	the whole outline scrolls (`tests/browser/outline-place.spec.ts`). On a
	narrow window it keeps progress, the comparison switch and a Sections button, which opens
	the same list in a dialog.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { MediaQuery, SvelteMap } from 'svelte/reactivity';
	import type { PartIndex } from '#lib/core/part-index.tiny.ts';
	import { describeProgress, reviewState, type ReviewState } from '#lib/core/viewer/outline.ts';
	import { describeSinceStart } from '#lib/core/since/since-view.ts';
	import { describeLeftToRead } from '#lib/core/viewer/reading-places.ts';
	import { countOf, describeTally, formatCount } from '#lib/core/viewer/words.ts';
	import Mark from '#lib/ui/Mark.svelte';
	import OutlineFiles from './OutlineFiles.svelte';
	import { keyMayScroll, READER_INPUT } from './reader-input.ts';
	import ComparisonSwitch from './ComparisonSwitch.svelte';
	import type { ChangesSince } from './changes-since.svelte.ts';
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
	import ProgressBar from './ProgressBar.svelte';
	import { OVERVIEW, type ReadingLine } from './reading-line.svelte.ts';
	import type { GroupInfo, Viewer } from './viewer.svelte.ts';

	let {
		changes,
		now,
		viewer,
		reading,
		byFile,
		top,
		bottom,
		next,
		onnext,
		onshowtools,
		onfinish,
		onoverview,
		ongroup,
		onfile,
		ondeclarations,
		barHeight = $bindable(0),
		sectionsOpen = $bindable(false)
	}: {
		viewer: Viewer;
		changes: ChangesSince;
		now: Timestamp;
		reading: ReadingLine;
		/** In the list of files there is no section being read. */
		byFile: boolean;
		/** How much of the window the bar above and the dock below keep. */
		top: number;
		bottom: number;
		/** The one next step, if any is left. */
		next: 'start' | 'next' | 'finish' | undefined;
		onnext: () => void;
		/** Brings the title and tools back without scrolling up on a phone. */
		onshowtools: () => void;
		onfinish: () => void;
		onoverview: () => void;
		ongroup: (group: GroupInfo) => void;
		onfile: (at: PartIndex) => void;
		/** Goes to a group's panel of Declarations changed. */
		ondeclarations: (group: GroupInfo) => void;
		barHeight?: number;
		sectionsOpen?: boolean;
	} = $props();

	/** The groups as they are listed: those of tests shown apart together, where the first of them is. */
	const tests = $derived(viewer.groups.filter((g) => g.key.kind === 'tests'));
	const entries = $derived(viewer.groups.filter((g) => g.key.kind !== 'tests' || g === tests[0]));

	const overall = $derived(viewer.overall);
	const progress = $derived(
		overall.reviewed === overall.units && viewer.firstUnreadPanel >= 0
			? { short: 'All changes reviewed', full: 'All changes reviewed' }
			: describeProgress(
					overall.reviewed,
					overall.units,
					viewer.since === undefined ? undefined : describeSinceStart(viewer.since)
				)
	);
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
	const beside = new MediaQuery('(width > 60rem)', true);
	let outline = $state<HTMLElement>();
	let dialog = $state<HTMLDialogElement>();

	function currentLink(list: Element): Element | null {
		return list.querySelector('ul [aria-current]') ?? list.querySelector('[aria-current]');
	}

	async function showSections(): Promise<void> {
		const panel = dialog;
		if (panel === undefined || panel.open) return;
		panel.showModal();
		sectionsOpen = true;
		await tick();
		currentLink(panel)?.scrollIntoView({ block: 'nearest' });
	}

	function putSectionsAway(): void {
		if (dialog?.open) dialog.close();
		sectionsOpen = false;
	}

	$effect(() => {
		if (beside.current) {
			barHeight = 0;
			if (sectionsOpen) putSectionsAway();
		}
	});

	$effect(() => {
		const id = listed;
		untrack(() => {
			if (id !== undefined) chosen.delete(id);
		});
	});

	/*
	 * Where the outline's top is in the window: its sticky top, or lower while what is above
	 * it in the page, such as the line for what an update brought, is still on the screen.
	 * Its height follows it, so its foot always ends above the dock. Where it starts in the
	 * page is measured only when the page changes size; scrolling then needs no measuring.
	 */
	let start = $state<HTMLElement | null>();
	let from = $state<number>();
	$effect(() => {
		const marker = start;
		const sticky = top;
		// Svelte lets go of the marker with null when the outline is put away.
		if (marker == null) return;
		let inPage = 0;
		const follow = (): void => {
			const at = Math.max(sticky, inPage - window.scrollY);
			if (at !== from) from = at;
		};
		const measure = (): void => {
			inPage = marker.getBoundingClientRect().top + window.scrollY;
			follow();
		};
		untrack(measure);
		const resized = new ResizeObserver(measure);
		resized.observe(document.body);
		if (marker.parentElement !== null) resized.observe(marker.parentElement);
		// What is above it, such as the update line, may come or go on a page too short to
		// scroll, which changes neither the page's size nor the viewer's.
		for (let above = marker.previousElementSibling; above !== null;) {
			resized.observe(above);
			above = above.previousElementSibling;
		}
		window.addEventListener('scroll', follow, { passive: true });
		return () => {
			resized.disconnect();
			window.removeEventListener('scroll', follow);
		};
	});

	/** Whether the reader has moved the list themselves since it was last placed. */
	let readerMoved = false;

	// The sections scroll within the outline so what is being read is in it, and never the
	// page; how much is reviewed and the next step stay above them while the list keeps a
	// row, as when the dock is open. What the dock covers, `foot` from the window's foot, is
	// not in it.
	function keepInView(list: HTMLElement, foot: number): void {
		readerMoved = false;
		const at = currentLink(list)?.closest('li');
		if (at == null) return;
		// Measured inside the list's padding, so the row stops just inside it and the padding
		// stays in sight above and below it.
		const view = list.getBoundingClientRect();
		const style = getComputedStyle(list);
		const viewTop = view.top + list.clientTop + parseFloat(style.paddingTop);
		const viewBottom = Math.min(
			view.top + list.clientTop + list.clientHeight - parseFloat(style.paddingBottom),
			window.innerHeight - foot
		);
		const box = at.getBoundingClientRect();
		if (box.bottom > viewBottom) {
			list.scrollTop += Math.min(box.bottom - viewBottom, box.top - viewTop);
		} else if (box.top < viewTop) list.scrollTop -= viewTop - box.top;
	}

	$effect(() => {
		if (current === undefined || place === undefined) return;
		const list = outline?.querySelector('nav');
		if (list != null)
			keepInView(
				list,
				untrack(() => bottom)
			);
	});

	// A wheel, a touch, a key or a press on the list is the reader's own moving of it. The
	// keyboard passing through it scrolls it too, but only while it is there (below).
	$effect(() => {
		const list = outline?.querySelector('nav');
		if (list == null) return;
		const options = { capture: true, passive: true } as const;
		// Tab only moves the keyboard through it, which counts while the keyboard is there.
		const moved = (event: Event): void => {
			if (
				event instanceof KeyboardEvent &&
				(event.key === 'Tab' || !keyMayScroll(event.key, 'pressed'))
			) {
				return;
			}
			readerMoved = true;
		};
		for (const type of READER_INPUT) list.addEventListener(type, moved, options);
		return () => {
			for (const type of READER_INPUT) list.removeEventListener(type, moved, options);
		};
	});

	// As the outline's top or foot moves, and so its height, the list is placed again unless
	// the reader has moved it since, or the keyboard is in it: a list scrolled while the update
	// line made the outline short then shows the section's top once it grows back. Its top and
	// the dock's height above its foot are each measured as they change, in either order, so
	// the list is placed by whichever comes last, never by the size the outline had between.
	$effect(() => {
		const foot = bottom;
		if (from === undefined) return;
		const list = outline?.querySelector('nav');
		if (list == null || readerMoved || untrack(() => current) === undefined) return;
		if (list.contains(document.activeElement)) return;
		keepInView(list, foot);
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

<div
	class="section-bar"
	data-sections-bar
	bind:offsetHeight={barHeight}
	style:--outline-top="{top}px"
>
	<button
		type="button"
		class="quiet tool show-tools"
		aria-label="Show Delve tools"
		title="Show Delve tools"
		onclick={onshowtools}
	>
		<svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20">
			<path
				d="M2 4h16M2 10h16M2 16h16"
				stroke="currentColor"
				stroke-width="1.75"
				stroke-linecap="round"
			/>
		</svg>
	</button>
	<button type="button" class="sections quiet tool" aria-haspopup="dialog" onclick={showSections}>
		Sections <span class="chevron" aria-hidden="true"></span>
	</button>
	{#if !beside.current && changes.selected(viewer) !== undefined}
		<div class="range-progress" title={progress.full}>
			<span>{overall.reviewed}/{overall.units}</span>
			<ProgressBar tally={overall} label="Reviewed" text={progress.full} />
		</div>
		<ComparisonSwitch {viewer} {changes} {now} />
	{:else}
		<p>{progress.short}</p>
		<div class="section-meter">
			<ProgressBar tally={overall} label="Reviewed" text={progress.full} />
		</div>
	{/if}
</div>

{#if beside.current}
	<div class="outline-start" bind:this={start}></div>
	<aside
		class="outline"
		aria-label="Outline"
		style:--outline-top="{top}px"
		style:--outline-from="{from ?? top}px"
		style:--outline-bottom="{bottom}px"
		bind:this={outline}
	>
		<div class="progress">
			<ComparisonSwitch {viewer} {changes} {now} />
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
					{next === 'start' ? 'Start reviewing' : 'Next unread'}
					<kbd aria-hidden="true">n</kbd>
				</button>
			{/if}
		</div>
		{@render sections()}
	</aside>
{:else}
	<dialog
		bind:this={dialog}
		aria-labelledby="sections-title"
		onclose={() => (sectionsOpen = false)}
	>
		<div class="sections-head">
			<h2 id="sections-title">Sections</h2>
			<button type="button" class="quiet tool" onclick={putSectionsAway}>Close</button>
		</div>
		{@render sections()}
	</dialog>
{/if}

{#snippet sections()}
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
								putSectionsAway();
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
			{#each entries as entry (entry.key.kind === 'tests' ? 'tests' : entry.id)}
				{#if entry.key.kind === 'tests'}
					<li>
						<p class="apart" id="outline-tests">Tests</p>
						<ol class="bare" aria-labelledby="outline-tests">
							{#each tests as group (group.id)}
								{@render row(group)}
							{/each}
						</ol>
					</li>
				{:else}
					{@render row(entry)}
				{/if}
			{/each}
		</ol>
	</nav>
{/snippet}

{#snippet row(group: GroupInfo)}
	{@const tally = viewer.groupTally(group)}
	{@const ignored = group.key.kind === 'ignored'}
	{@const files = countOf(group.count, 'file', 'files')}
	{@const open = chosen.get(group.id) ?? group.id === listed}
	<li>
		<div class="row" class:current={current === group.id} class:ignored>
			<a
				href="#{group.anchor}"
				aria-current={current === group.id ? 'location' : undefined}
				aria-describedby="{group.anchor}-state"
				onclick={(event) => {
					event.preventDefault();
					putSectionsAway();
					ongroup(group);
				}}
			>
				<span class="mark">
					<Mark shape={ignored ? 'dash' : shapeOf(reviewState(tally))} />
				</span>
				<span class="name">
					{#if group.key.kind === 'tests'}<span class="visually-hidden">
							Tests:
						</span>{group.title}{:else}{group.name}{/if}
				</span>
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
					readingDeclarations={!byFile &&
						place?.section === group.id &&
						place.declarations === true}
					reading={!byFile && place?.section === group.id ? place.part : undefined}
					ongo={(at: PartIndex) => {
						putSectionsAway();
						onfile(at);
					}}
					ondeclarations={() => {
						putSectionsAway();
						ondeclarations(group);
					}}
				/>
			{/if}
		</div>
	</li>
{/snippet}

<style>
	.outline {
		grid-area: outline;
		position: sticky;
		top: var(--outline-top);
		align-self: start;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		max-height: calc(100vh - var(--outline-from) - var(--outline-bottom));
		/* Only when the progress and a row of the sections do not fit. */
		overflow-y: auto;
	}

	/* Where the outline starts in the page, before it sticks under the bar. */
	.outline-start {
		grid-area: outline;
		align-self: start;
	}

	/* Stays at the outline's top: only the sections under it scroll, and stop short of it. */
	.progress {
		flex: none;
		padding: var(--space-16) var(--space-24) var(--space-12);
	}

	/*
	 * The containing block of the rows' hidden words too, so they are clipped with the
	 * list and never give the outline a scroll of its own; and never shorter than a row,
	 * so that, when the progress and a row do not fit, the whole outline scrolls instead.
	 */
	.outline nav {
		position: relative;
		box-sizing: border-box;
		flex: 0 1 auto;
		min-height: 3rem;
		overflow-y: auto;
		padding: var(--space-4) var(--space-16) var(--space-16);
		scroll-padding-block: var(--space-8);
	}

	.outline nav > ol {
		margin-top: 0;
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

	.progress :global(.switch) {
		margin-bottom: var(--space-12);
	}
	.range-progress {
		flex: 1;
		min-width: 2rem;
		font-size: var(--size-small);
		text-align: center;
	}
	.range-progress span {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.section-bar:has(.range-progress) {
		gap: var(--space-8);
		padding-right: var(--space-8);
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

	/* The tests shown apart, a list of their own under a heading that goes nowhere. */
	.apart {
		margin: var(--space-8) 0 var(--space-2);
		padding-left: var(--space-8);
		color: var(--color-muted);
		font-size: var(--size-small);
		font-weight: var(--weight-semibold);
	}

	li ol,
	dialog li ol {
		margin: 0 0 var(--space-8);
	}

	li li {
		margin-left: var(--space-12);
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

	.section-bar {
		display: none;
		grid-area: outline;
		position: sticky;
		top: var(--outline-top);
		z-index: 3;
		align-items: center;
		gap: var(--space-12);
		padding: 0 var(--space-16);
		border-bottom: 1px solid var(--color-border);
		background: var(--color-subtle);
	}

	@media (max-width: 60rem) {
		.outline {
			display: none;
		}

		.section-bar {
			display: flex;
		}
	}

	.sections {
		min-height: 2.75rem;
		margin-left: calc(-1 * var(--space-12));
	}

	.show-tools {
		display: none;
	}

	@media (max-width: 40rem) {
		/* The title and tools have drawn away, leaving any notice in place above us. */
		:global(.delve.compact + .viewer) .show-tools {
			display: inline-flex;
			flex: none;
			width: 2.75rem;
			height: 2.75rem;
			padding: 0;
			margin-left: calc(-1 * var(--space-12));
		}

		.section-bar {
			gap: var(--space-8);
		}

		.sections {
			padding-right: var(--space-4);
		}

		:global(.delve.compact + .viewer) .sections {
			margin-left: 0;
			padding-left: 0;
		}
	}

	/* On a phone with a range switch the meter fits below Sections. The count
	   remains on wider screens and in the accessible name of the meter. */
	@media (max-width: 26rem) {
		.range-progress {
			position: absolute;
			bottom: 0;
			left: var(--space-16);
			width: 5rem;
			pointer-events: none;
		}

		:global(.delve.compact + .viewer) .range-progress {
			left: 3.5rem;
		}

		.range-progress span {
			display: none;
		}

		.range-progress :global(.bar) {
			height: 3px;
		}

		.section-bar :global(.switch) {
			margin-left: auto;
		}
	}

	.section-bar p {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		margin: 0;
		font-size: var(--size-small);
		font-variant-numeric: tabular-nums;
	}

	.section-meter {
		flex: 1;
	}

	dialog {
		box-sizing: border-box;
		width: min(30rem, calc(100% - var(--space-32)));
		max-height: calc(100dvh - var(--space-32));
		padding: var(--space-16);
	}

	.sections-head {
		position: sticky;
		top: 0;
		background: var(--color-background);
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.sections-head h2 {
		margin: 0;
		font-size: var(--size-large);
	}

	dialog ol {
		margin-top: var(--space-8);
	}

	@media (pointer: coarse) {
		dialog button,
		dialog :global(nav a),
		dialog :global(nav button) {
			min-height: 2.75rem;
		}

		dialog .files {
			width: 2.75rem;
		}

		dialog a {
			box-sizing: border-box;
			align-items: center;
		}
	}
</style>
