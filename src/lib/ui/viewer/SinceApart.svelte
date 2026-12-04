<!--
	The files of the changes since a review (DESIGN 6.5) that no part of the
	current version holds, after the sections: those the author changed with
	nothing of this version to tick, such as one put back as it was on the main
	branch, and, folded under one line that says how and closed to start with,
	those only the base changed. Each opens to its lines as it was against as
	it is now, read only.
-->
<script lang="ts">
	import type { DiffPage, SinceFileLines as SinceFileLinesView } from '#lib/api/schemas.ts';
	import { describeApiError } from '#lib/api/client.ts';
	import { describeBaseOnly, type SinceStart } from '#lib/core/since/since-files.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import DiffSize from '#lib/ui/DiffSize.svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { drawLine } from './draw-line.ts';
	import type { Viewer } from './viewer.svelte.ts';

	let {
		viewer,
		since,
		comparison
	}: {
		viewer: Viewer;
		since: SinceStart;
		comparison: NonNullable<DiffPage['comparison']>;
	} = $props();

	type SinceFile = (typeof comparison.files)[number];

	/** The author's files that no part holds: nothing of this version to tick. */
	const untickable = $derived(
		comparison.files.filter(
			(f) =>
				f.kind !== 'base-only' &&
				(f.inDiff === null || !viewer.parts.some((p) => p.part.path === f.inDiff))
		)
	);
	const baseOnly = $derived(comparison.files.filter((f) => f.kind === 'base-only'));
	let baseOpen = $state(false);

	type Read =
		| { readonly kind: 'loading' }
		| { readonly kind: 'failed'; readonly message: string }
		| { readonly kind: 'loaded'; readonly lines: SinceFileLinesView };
	/** Each file opened, by its path in the comparison, with its lines once read. */
	const opened = new SvelteMap<string, Read>();

	async function toggle(file: SinceFile): Promise<void> {
		if (opened.has(file.path)) {
			opened.delete(file.path);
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

	function why(file: SinceFile): string {
		if (file.putBack) return 'Put back as it was on the main branch: nothing to tick.';
		return 'No change of this version to tick.';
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
			{#if hunks.length === 0}
				<p class="muted note">It has no lines to show.</p>
			{:else}
				<table class="lines" aria-label="Lines of {shownPath(file.path)}, as it was and is now">
					<colgroup>
						<col class="number-column" />
						<col class="number-column" />
						<col class="marker-column" />
						<col />
					</colgroup>
					<tbody>
						{#each hunks as hunk, h (h)}
							{#if h > 0}
								<tr class="gap"><td colspan="4"></td></tr>
							{/if}
							{#each hunk.lines as line, l (l)}
								<tr class={line.kind}>
									<td class="number">{line.kind === 'added' ? '' : line.old}</td>
									<td class="number">{line.kind === 'deleted' ? '' : line.new}</td>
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
										use:drawLine={{ text: line.text, changed: line.kind !== 'context' }}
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
				{@render fileEntry(file, why(file))}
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

	.lines {
		width: 100%;
		border-collapse: collapse;
		table-layout: fixed;
		font-family: var(--font-code);
		font-size: var(--size-code);
		line-height: var(--line-code);
	}

	.number-column {
		width: 3.5rem;
	}

	.marker-column {
		width: 1.5rem;
	}

	td {
		padding: 0;
		vertical-align: top;
	}

	.number {
		padding: 0 var(--space-8);
		text-align: right;
		color: var(--color-muted);
		user-select: none;
	}

	.marker {
		text-align: center;
		user-select: none;
	}

	.code {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		tab-size: 4;
		padding-right: var(--space-12);
	}

	.added {
		background: var(--color-diff-added);
	}

	.added .number,
	.added .marker {
		background: var(--color-diff-added-gutter);
		color: var(--color-text);
	}

	.deleted {
		background: var(--color-diff-removed);
	}

	.deleted .number,
	.deleted .marker {
		background: var(--color-diff-removed-gutter);
		color: var(--color-text);
	}

	.gap td {
		height: var(--space-8);
		background: var(--color-subtle);
	}
</style>
