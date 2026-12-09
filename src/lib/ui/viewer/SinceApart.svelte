<!--
	The files of the changes since a review (DESIGN 6.5) that no part of the
	current version holds, after the sections: those the author changed with
	nothing of this version to tick, such as one put back as it was on the main
	branch, and, folded under one line that says how and closed to start with,
	those only the base changed. Each opens to its lines as it was against as
	it is now, read only, its code coloured as a part's is once its colours
	come, each side from the file as it is in the changes since; an image to
	its pictures, as a part's (`ImageDiff.svelte`), and any other binary file
	to its sizes.
-->
<script lang="ts">
	import type { DiffPage, SinceFileLines as SinceFileLinesView } from '#lib/api/schemas.ts';
	import { describeApiError } from '#lib/api/client.ts';
	import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
	import { couldBeColoured } from '#lib/core/highlight/language.ts';
	import type { CompareMode } from '#lib/core/image/compare-modes.ts';
	import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { spansOf } from '#lib/core/viewer/line-spans.ts';
	import ImageDiff from './ImageDiff.svelte';
	import { notColouredText } from './not-coloured.ts';
	import { describeBaseOnly, type SinceStart } from '#lib/core/since/since-files.ts';
	import { apartNote, isPutBackLine } from '#lib/core/since/since-view.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import DiffSize from '#lib/ui/DiffSize.svelte';
	import AsBefore from './AsBefore.svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { drawLine } from './draw-line.ts';
	import { changedWordsIn, readOnlyLineForWords } from '#lib/core/viewer/changed-words.ts';
	import type { Viewer } from './viewer.svelte.ts';
	import type { PlainBecause } from './part-state.ts';
	import { describeSizes, sideNames } from '#lib/core/viewer/side-names.ts';

	let {
		viewer,
		since,
		comparison,
		imageMode,
		imageModeSaving = false,
		onimagemode
	}: {
		viewer: Viewer;
		since: SinceStart;
		comparison: NonNullable<DiffPage['comparison']>;
		/** How a changed image is compared, as for every image on the page. */
		imageMode: CompareMode;
		imageModeSaving?: boolean;
		onimagemode: (mode: CompareMode) => void;
	} = $props();

	type SinceFile = (typeof comparison.files)[number];

	/** What each side is called: "Review 1" and "Now". */
	const names = $derived(sideNames(since));

	/** The author's files that no part holds, with nothing of this version to tick, and the base's. */
	const { untickable, baseOnly } = $derived(viewer.filesApart);
	let baseOpen = $state(false);

	type Read =
		| { readonly kind: 'loading' }
		| { readonly kind: 'failed'; readonly message: string }
		| { readonly kind: 'loaded'; readonly lines: SinceFileLinesView };
	/** Each file opened, by its path in the comparison, with its lines once read. */
	const opened = new SvelteMap<string, Read>();

	type Colours =
		| { readonly kind: 'colouring' }
		| {
				readonly kind: 'coloured';
				readonly old: ReadonlyMap<number, readonly ColourRun[]>;
				readonly new: ReadonlyMap<number, readonly ColourRun[]>;
				readonly plain: PlainBecause | undefined;
		  };
	/** Each opened file's colours, by its path in the comparison, asked for once its lines are read. */
	const colours = new SvelteMap<string, Colours>();

	// The code of each file whose lines are read is coloured, while the person wants colours.
	$effect(() => {
		if (!viewer.colouring) return;
		for (const [path, read] of opened) {
			if (read.kind === 'loaded' && !colours.has(path)) void colour(read.lines);
		}
	});

	/**
	 * Asks for the colours of the lines a file shows, each side from the file
	 * as it is in the changes since, and draws them when they come. Its lines
	 * are plain and busy until then, and stay plain if they cannot be had.
	 */
	async function colour(lines: SinceFileLinesView): Promise<void> {
		const { path } = lines.file;
		const old: number[] = [];
		const now: number[] = [];
		for (const block of lines.blocks) {
			if (block.kind !== 'hunk') continue;
			for (const line of block.lines) {
				if (line.kind === 'deleted') old.push(line.old);
				else now.push(line.new);
			}
		}
		const none: Colours = { kind: 'coloured', old: new Map(), new: new Map(), plain: undefined };
		if (lines.sizes !== null || !couldBeColoured(path) || old.length + now.length === 0) {
			colours.set(path, none);
			return;
		}
		colours.set(path, { kind: 'colouring' });
		const read = await viewer.client.readColours(viewer.id, {
			version: viewer.version,
			path,
			old: spansOf(old.map(lineNumberOf)),
			new: spansOf(now.map(lineNumberOf)),
			compare: since,
			apart: '1'
		});
		if (!opened.has(path)) {
			colours.delete(path);
			return;
		}
		if (!read.ok) {
			colours.set(path, none);
			return;
		}
		const runs = (side: (typeof read.value)['old']): Map<number, readonly ColourRun[]> =>
			new Map(side?.kind === 'coloured' ? side.lines.map((l) => [l.number, l.runs]) : []);
		// Said only where it is worth saying, as a part says it.
		let plain: PlainBecause | undefined;
		for (const side of [read.value.new, read.value.old]) {
			if (side?.kind === 'plain' && side.reason !== 'language' && side.reason !== 'binary') {
				plain = side.reason;
			}
		}
		colours.set(path, {
			kind: 'coloured',
			old: runs(read.value.old),
			new: runs(read.value.new),
			plain
		});
	}

	async function toggle(file: SinceFile): Promise<void> {
		if (opened.has(file.path)) {
			opened.delete(file.path);
			colours.delete(file.path);
			return;
		}
		opened.set(file.path, { kind: 'loading' });
		const read = await viewer.client.readSinceFile(viewer.id, viewer.version, since, file.path);
		if (!opened.has(file.path)) return;
		opened.set(
			file.path,
			read.ok
				? { kind: 'loaded', lines: read.value }
				: { kind: 'failed', message: describeApiError(read.error) }
		);
	}
</script>

{#snippet fileEntry(file: SinceFile, note: string)}
	{@const read = opened.get(file.path)}
	<li class="card">
		<div class="head">
			<button
				type="button"
				class="toggle quiet tool"
				aria-expanded={read !== undefined}
				aria-label="{shownPath(file.path)}, {file.change}"
				onclick={() => void toggle(file)}
			>
				<span class="chevron" aria-hidden="true"></span>
				<span class="path"><PathText path={file.path} /></span>
			</button>
			<span class="muted">{file.change}</span>
			<span class="end"><DiffSize added={file.added} removed={file.removed} /></span>
		</div>
		{#if note !== ''}<p class="muted note">{note}</p>{/if}
		{#if read?.kind === 'loading'}
			<p class="muted note" aria-busy="true">Reading its lines…</p>
		{:else if read?.kind === 'failed'}
			<p class="note" role="alert">{read.message}</p>
		{:else if read?.kind === 'loaded'}
			{@const hunks = read.lines.blocks.filter((b) => b.kind === 'hunk')}
			{@const marked = hunks.some((h) => h.lines.some((l) => isPutBackLine(file, l)))}
			{@const coloured = viewer.colouring ? colours.get(file.path) : undefined}
			{#if read.lines.image !== null}
				<div class="image">
					<ImageDiff
						image={read.lines.image}
						name={shownPath(file.path)}
						mode={imageMode}
						saving={imageModeSaving}
						onmode={onimagemode}
						{names}
						address={(side: Side) =>
							viewer.client.imageAddress(viewer.id, {
								version: viewer.version,
								side,
								path: file.path,
								compare: since,
								apart: '1'
							})}
					/>
				</div>
			{/if}
			{#if read.lines.sizes !== null}
				{#if read.lines.image === null}
					<p class="muted note">
						A binary file, so it is not shown as text: {describeSizes(read.lines.sizes, names)}.
					</p>
				{/if}
			{:else if hunks.length === 0}
				<p class="muted note">It has no lines to show.</p>
			{:else}
				{#if coloured?.kind === 'coloured' && coloured.plain !== undefined}
					<p class="muted note">{notColouredText(coloured.plain)}</p>
				{/if}
				<table
					class="lines read-only-lines"
					aria-label="Lines of {shownPath(file.path)}, as it was and is now"
					aria-busy={coloured?.kind === 'colouring'}
				>
					<colgroup>
						<col class="number-column" />
						<col class="number-column" />
						{#if marked}<col class="marker-column as-before-column" />{/if}
						<col class="marker-column" />
						<col />
					</colgroup>
					<thead class="visually-hidden">
						<tr>
							<th scope="col">{names.old.line}</th>
							<th scope="col">{names.new.line}</th>
							{#if marked}<th scope="col">As before</th>{/if}
							<th scope="col">Change</th>
							<th scope="col">Code</th>
						</tr>
					</thead>
					<tbody>
						{#each hunks as hunk, h (h)}
							{@const words = changedWordsIn(hunk.lines, readOnlyLineForWords, false)}
							{#if h > 0}
								<tr class="gap"><td colspan={marked ? 5 : 4}></td></tr>
							{/if}
							{#each hunk.lines as line, l (l)}
								<tr class={line.kind} class:put-back={isPutBackLine(file, line)}>
									<td class="number">{line.kind === 'added' ? '' : line.old}</td>
									<td class="number">{line.kind === 'deleted' ? '' : line.new}</td>
									{#if marked}
										<td class="marker as-before-cell">
											{#if isPutBackLine(file, line)}<AsBefore />{/if}
										</td>
									{/if}
									<td class="marker">
										{#if line.kind === 'added'}<span aria-hidden="true">+</span><span
												class="visually-hidden"
											>
												Added
											</span>{:else if line.kind === 'deleted'}<span aria-hidden="true">
												−
											</span><span class="visually-hidden">Removed</span>{/if}
									</td>
									<td
										class="code"
										use:drawLine={{
											text: line.text,
											changed: line.kind !== 'context',
											words: words(line),
											runs:
												coloured?.kind === 'coloured'
													? line.kind === 'deleted'
														? coloured.old.get(line.old)
														: coloured.new.get(line.new)
													: undefined
										}}
									></td>
								</tr>
							{/each}
						{/each}
					</tbody>
				</table>
			{/if}
		{/if}
	</li>
{/snippet}

{#if untickable.length > 0}
	<section class="apart" aria-labelledby="since-untickable">
		<h2 id="since-untickable">Changed since, with nothing to tick</h2>
		<ul class="bare">
			{#each untickable as file (file.path)}
				{@render fileEntry(file, apartNote(file))}
			{/each}
		</ul>
	</section>
{/if}
{#if baseOnly.length > 0}
	<section class="apart" aria-label="Files changed only by the base">
		<button
			type="button"
			class="toggle quiet tool fold"
			aria-expanded={baseOpen}
			aria-controls="since-base-only"
			onclick={() => (baseOpen = !baseOpen)}
		>
			<span class="chevron" aria-hidden="true"></span>
			{describeBaseOnly(comparison.movement, baseOnly.length, comparison.base ?? undefined)}
		</button>
		<ul class="bare" id="since-base-only" hidden={!baseOpen}>
			{#if baseOpen}
				{#each baseOnly as file (file.path)}
					{@render fileEntry(file, '')}
				{/each}
			{/if}
		</ul>
	</section>
{/if}

<style>
	.apart {
		margin-bottom: var(--space-24);
	}

	h2 {
		margin: 0 0 var(--space-8);
		font-size: var(--size-body);
	}

	li {
		margin-bottom: var(--space-8);
		overflow: hidden;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-8);
		padding: var(--space-4) var(--space-8);
	}

	.end {
		margin-left: auto;
	}

	.note {
		margin: 0;
		padding: 0 var(--space-12) var(--space-8);
	}

	.fold {
		margin-bottom: var(--space-8);
	}

	.image {
		padding: 0 var(--space-12) var(--space-8);
	}

	/*
	 * On a narrow window the "=" column is not drawn, as in a part's lines: its
	 * cells stay, with no width, so the mark is still read out, and the line's
	 * number is marked instead.
	 */
	@media (max-width: 60rem) {
		/* Each file runs the window's full width, as a part does; its words keep the page's margin. */
		li.card {
			margin-inline: calc(-1 * var(--page-margin));
			border-inline: 0;
			border-radius: 0;
		}

		.head {
			padding-inline: var(--page-margin);
		}

		.note {
			padding-inline: var(--page-margin);
		}

		/* The pictures keep their own margin, which is the page's there. */
		.image {
			padding-inline: 0;
		}

		col.as-before-column,
		.as-before-cell {
			width: 0;
		}

		.as-before-cell {
			overflow: hidden;
		}

		.as-before-cell > :global(*) {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}

		.put-back .number {
			background: var(--color-subtle);
			color: var(--color-muted);
			/* The bar, not the number's colours, tells it from a line drawn muted from elsewhere. */
			box-shadow: inset 3px 0 0 var(--color-muted);
		}
	}
</style>
