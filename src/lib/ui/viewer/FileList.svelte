<!--
	The by-file view (DESIGN 8.2): every file of the diff once, in path order,
	with how it changed, its size, how far its review has got, the groups its
	parts are in (each a way to that part), a tick for the whole file, and the
	declarations it changes (DESIGN 8.7). The direct answer to "is every file
	accounted for".
-->
<script lang="ts">
	import SyncSpinner from '#lib/ui/SyncSpinner.svelte';
	import { reviewSync } from '#lib/ui/review-sync.svelte.ts';
	import type { FileView, GroupKeyView } from '#lib/api/schemas.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import Declarations from './Declarations.svelte';
	import type { Comments } from './comments.svelte.ts';
	import type { PeekAsk } from './peek.ts';
	import { describeTally } from '#lib/core/viewer/words.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import DiffSize from '#lib/ui/DiffSize.svelte';
	import { tick } from 'svelte';

	import TickRefused from './TickRefused.svelte';
	import { done, partly, showTally, type Viewer } from './viewer.svelte.ts';

	/** How many files are drawn at first, and how many more after each frame. */
	const FIRST_FILES = 60;
	const NEXT_FILES = 200;

	let {
		viewer,
		readOnly = false,
		comments,
		writable,
		onScreen,
		ontick,
		ongo,
		ondeclaration,
		onpeek,
		onshownewer
	}: {
		viewer: Viewer;
		/** Whether its ticks are only shown, as on the Delve as of a finished review. */
		readOnly?: boolean;
		/** The draft's comments, which its rows of Declarations changed take as a section's do. */
		comments: Comments;
		/** Whether the Delve is open and shown as it is now. */
		writable: boolean;
		/** Whether it is on the screen: only while the files are listed by file. */
		onScreen: boolean;
		ontick: (file: FileView, reviewed: boolean) => Promise<void>;
		ongo: (path: EscapedPath, group: GroupKeyView) => void;
		/**
		 * Goes to the lines of a row of Declarations changed, or of what holds
		 * it, then does there what `c`, `f` or `q` does on a line.
		 */
		ondeclaration: (
			path: EscapedPath,
			at: { readonly side: Side; readonly line: LineNumber },
			then?: 'comment' | 'flag' | 'ask'
		) => void;
		/** Peeks at where a name in a header of Declarations changed is defined. */
		onpeek: (ask: PeekAsk) => void;
		/** Shows the diff's newer version, when a tick was refused for being behind it. */
		onshownewer: () => void;
	} = $props();

	/**
	 * When a tick takes the file from the list ("Only what I have not reviewed"),
	 * focus goes to the file that took its place (its tick, or the way to it when
	 * it has none), or the one before when it was the last, or the list's heading.
	 */
	function moveOnFrom(place: number): void {
		if (document.activeElement !== null && document.activeElement !== document.body) return;
		const rows = document.querySelectorAll('.by-file .files > li');
		const row = rows[place] ?? rows[place - 1];
		const next = row?.querySelector<HTMLElement>('input[type=checkbox], a');
		(next ?? document.getElementById('by-file-heading'))?.focus();
	}

	/**
	 * How many files are drawn. A long list is drawn a batch a frame after its
	 * first screen, as the parts are, so it shows at once on 2,000 files.
	 */
	let drawnCount = $state(FIRST_FILES);

	$effect(() => {
		let frame = 0;
		const more = (): void => {
			if (drawnCount >= viewer.files.length) return;
			drawnCount = Math.min(viewer.files.length, drawnCount + NEXT_FILES);
			frame = requestAnimationFrame(more);
		};
		frame = requestAnimationFrame(more);
		return () => {
			cancelAnimationFrame(frame);
		};
	});

	const shown = $derived(
		viewer.files.filter((f) => !viewer.onlyWaiting || (f.tally.units > 0 && !done(f.tally)))
	);
</script>

<section class="by-file" aria-labelledby="by-file-heading">
	<h2 id="by-file-heading" tabindex="-1">
		Every file <span class="count">
			{viewer.files.length === 1 ? '1 file' : `${viewer.files.length} files`}
		</span>
	</h2>
	<p class="muted">Each file once, with where its changes are. Ticking a file marks all of it.</p>
	{#if shown.length === 0}
		<p class="muted">Every file is reviewed.</p>
	{:else}
		<ul class="bare card">
			{#each shown.slice(0, drawnCount) as file, i (file.path)}
				<li>
					<span class="path"><PathText path={file.path} /></span>
					<span class="muted">{viewer.changeOf(file.path, file.change)}</span>
					{#each file.parts as group, i (i)}
						<a
							class="chip"
							href="#{viewer.groupWithKey(group)?.anchor ?? ''}"
							aria-label="Go to {shownPath(file.path)} in {viewer.groupWithKey(group)?.name ??
								'another group'}"
							onclick={(event) => {
								event.preventDefault();
								ongo(file.path, group);
							}}
						>
							{viewer.groupWithKey(group)?.name ?? 'another group'}
						</a>
					{/each}
					<span class="size"><DiffSize added={file.added} removed={file.removed} /></span>
					{#if file.tally.units === 0}
						<span class="muted">Ignored, not counted</span>
					{:else}
						{#if !done(file.tally)}<span class="muted">{describeTally(file.tally)}</span>{/if}
						<label class="tick label">
							<input
								aria-busy={viewer.savingFiles.has(file.path) || undefined}
								type="checkbox"
								aria-label="Reviewed: {shownPath(file.path)}"
								checked={done(file.tally)}
								disabled={readOnly}
								indeterminate={partly(file.tally)}
								onchange={async (event) => {
									const box = event.currentTarget;
									await ontick(file, box.checked);
									showTally(
										box,
										viewer.files.find((f) => f.path === file.path)?.tally ?? file.tally
									);
									await tick();
									moveOnFrom(i);
								}}
							/>
							{#if viewer.savingFiles.has(file.path) && reviewSync.visible}<SyncSpinner />{/if}
							Reviewed
						</label>
					{/if}
					{#if viewer.fileDeclarations(file.path).length > 0}
						<div class="declared">
							<Declarations
								id="file-{String(i)}-declarations"
								of={shownPath(file.path)}
								rows={viewer.fileDeclarations(file.path)}
								colours={viewer.declarationColoursOf}
								report={viewer.id}
								version={viewer.version}
								latestReview={viewer.latestReview}
								ongo={ondeclaration}
								{onpeek}
								commenting={{ comments, open: writable, shown: onScreen, showNewer: onshownewer }}
							/>
						</div>
					{/if}
					{#if viewer.refused?.kind === 'file' && viewer.refused.key === file.path}
						{@const refused = viewer.refused}
						<div class="refused">
							<TickRefused message={refused.message} behind={refused.behind} {onshownewer} />
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.count {
		color: var(--color-muted);
		font-size: var(--size-body);
		font-weight: var(--weight-regular);
		margin-left: var(--space-4);
	}

	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
		padding: var(--space-8) var(--space-12);
	}

	.path {
		font-weight: var(--weight-semibold);
	}

	.size {
		margin-left: auto;
	}

	.refused,
	.declared {
		flex-basis: 100%;
	}
</style>
