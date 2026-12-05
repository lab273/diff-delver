<!--
	The search box of a diff's page (DESIGN 8.3): text to find in every file of
	the diff, how many matches there are and in how many files, the one the
	person is on, the way to the next and the previous, and the options, each a
	switch that is remembered. It stays at the top of the screen while the
	person moves from match to match.

	In the box, Enter goes to the next match and Shift+Enter to the one before
	(the arrow keys too), and Escape closes the search; the page's other keys
	do not fire while typing. Control+F (Command+F) pressed there is the
	browser's own find, as GitHub does it.

	It searches the diff, or, chosen under the box, the whole repository as the
	version shown has it. Then the matching lines are listed under it, by file,
	each a button that opens the file at that line; Enter or the down arrow in
	the box goes to the first, once the search has its answer, and the arrow
	keys, Home and End move among them. The list is one stop for Tab.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { ReaderSearch } from '#lib/api/schemas.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import { drawLine } from './draw-line.ts';
	import type { DiffSearch, SearchScope } from './search.svelte.ts';

	let {
		search,
		busy,
		ontext,
		onstep,
		onclose,
		onoption,
		onscope,
		onresult,
		height = $bindable(0)
	}: {
		search: DiffSearch;
		height?: number;
		/** Moving to a match is under way. */
		busy: boolean;
		ontext: (text: string) => void;
		onstep: (forward: boolean) => void;
		onclose: () => void;
		onoption: (option: 'match-case' | 'changed-only' | 'skip-closed', on: boolean) => void;
		onscope: (scope: SearchScope) => void;
		/** A matching line of the repository was chosen: open its file there. */
		onresult: (path: EscapedPath, side: Side, line: LineNumber, searched: ReaderSearch) => void;
	} = $props();

	const inRepository = $derived(search.scope === 'repository');
	const label = $derived(inRepository ? 'Search the whole repository' : 'Search the diff');
	const repositoryFound = $derived(search.repository.found);
	let results: HTMLElement | undefined = $state();
	/**
	 * The matching line Tab stops at in the list, the one last moved to or the
	 * first: the list is one stop for Tab, and the arrow keys move within it.
	 */
	let lastResult: string | undefined = $state();
	const resultKeys = $derived(
		repositoryFound.kind === 'found'
			? repositoryFound.view.files.flatMap((file) =>
					file.lines.map((line) => resultKey(file.side, file.path, line.number))
				)
			: []
	);
	const tabStop = $derived(
		lastResult !== undefined && resultKeys.includes(lastResult) ? lastResult : resultKeys[0]
	);

	function resultKey(side: Side, path: EscapedPath, line: LineNumber): string {
		return `${side}:${String(line)}:${path}`;
	}

	/** The buttons of the matching lines, in order. */
	function resultButtons(): HTMLButtonElement[] {
		return results === undefined ? [] : [...results.querySelectorAll<HTMLButtonElement>('button')];
	}

	/** Moves among the matching lines with the arrow keys, Home and End; up from the first goes back to the box. */
	function onResultKeydown(event: KeyboardEvent): void {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const buttons = resultButtons();
		const at = buttons.findIndex((b) => b === document.activeElement);
		if (at < 0) return;
		const to =
			event.key === 'ArrowDown'
				? Math.min(buttons.length - 1, at + 1)
				: event.key === 'ArrowUp'
					? at - 1
					: event.key === 'Home'
						? 0
						: event.key === 'End'
							? buttons.length - 1
							: undefined;
		if (to === undefined) return;
		event.preventDefault();
		if (to < 0) document.getElementById('search-input')?.focus();
		else buttons[to]?.focus();
	}

	/** The count, where the current match is (said only to screen readers), and why a move fell short. */
	const status = $derived(search.status);
	/** Why a move fell short, after the count when there is one. */
	const note = $derived(
		status.count !== '' && status.note !== '' ? `. ${status.note}` : status.note
	);

	function onKeydown(event: KeyboardEvent): void {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (inRepository) {
			if (event.key === 'Enter' || event.key === 'ArrowDown') {
				event.preventDefault();
				const box = event.currentTarget;
				// Pressed before typing paused, it searches at once and goes to the first line found.
				void search.repository.settle().then(async () => {
					await tick();
					if (document.activeElement === box) resultButtons()[0]?.focus();
				});
			}
			return;
		}
		switch (event.key) {
			case 'Enter':
				event.preventDefault();
				onstep(!event.shiftKey);
				return;
			case 'ArrowDown':
				event.preventDefault();
				onstep(true);
				return;
			case 'ArrowUp':
				event.preventDefault();
				onstep(false);
				return;
			default:
				return;
		}
	}
</script>

<div
	class="search-bar"
	role="presentation"
	onkeydown={(event) => {
		// Escape anywhere in the search closes it, and the box is not cleared first.
		if (event.key === 'Escape') {
			event.preventDefault();
			onclose();
		}
		onResultKeydown(event);
	}}
>
	<div
		class="search card"
		bind:offsetHeight={height}
		role="search"
		aria-label={label}
		aria-busy={busy || search.found.kind === 'searching' || repositoryFound.kind === 'searching'}
	>
		<div class="row">
			<input
				id="search-input"
				type="search"
				autocomplete="off"
				spellcheck="false"
				aria-label={label}
				aria-describedby="search-status"
				placeholder={label}
				value={search.text}
				oninput={(event) => {
					ontext(event.currentTarget.value);
				}}
				onkeydown={onKeydown}
			/>
			{#if !inRepository}
				<button
					type="button"
					class="quiet tool"
					onclick={() => {
						onstep(false);
					}}
					aria-label="Previous match"
				>
					<span aria-hidden="true">↑</span> Previous
				</button>
				<button
					type="button"
					onclick={() => {
						onstep(true);
					}}
					aria-label="Next match"
				>
					<span aria-hidden="true">↓</span> Next
				</button>
			{/if}
			<button type="button" class="quiet tool" onclick={onclose}>
				Close <kbd aria-hidden="true">Esc</kbd>
			</button>
		</div>
		<div class="row options" role="group" aria-label="Search options">
			<div class="scope" role="radiogroup" aria-labelledby="search-scope-label">
				<span id="search-scope-label" class="muted">Search in</span>
				<label class="choice">
					<input
						type="radio"
						name="search-scope"
						checked={!inRepository}
						onchange={() => {
							onscope('diff');
						}}
					/>
					This diff
				</label>
				<label class="choice">
					<input
						type="radio"
						name="search-scope"
						checked={inRepository}
						onchange={() => {
							onscope('repository');
						}}
					/>
					Whole repository
				</label>
			</div>
			<button
				type="button"
				class="small"
				aria-pressed={search.matchCase}
				onclick={() => {
					onoption('match-case', !search.matchCase);
				}}
			>
				Match case
			</button>
			{#if !inRepository}
				<button
					type="button"
					class="small"
					aria-pressed={search.changedOnly}
					onclick={() => {
						onoption('changed-only', !search.changedOnly);
					}}
				>
					Changed lines only
				</button>
				<button
					type="button"
					class="small"
					aria-pressed={search.skipClosed}
					onclick={() => {
						onoption('skip-closed', !search.skipClosed);
					}}
				>
					Skip closed files
				</button>
			{/if}
		</div>
		<p id="search-status" class="status muted" role="status">
			{#if inRepository}
				{search.repository.status}
			{:else}
				{status.count}<span class="visually-hidden">{status.where}</span>{note}
			{/if}
		</p>
		{#if inRepository && repositoryFound.kind === 'found' && repositoryFound.view.files.length > 0}
			<div class="results" role="region" aria-label="Matching lines" bind:this={results}>
				{#each repositoryFound.view.files as file (`${file.side}:${file.path}`)}
					<section class="file">
						<h3 class="path">
							<PathText path={file.path} />
							{#if file.side === 'old'}<span class="muted">Deleted</span>{/if}
						</h3>
						<ul class="bare">
							{#each file.lines as line (line.number)}
								<li>
									<button
										type="button"
										class="result"
										tabindex={resultKey(file.side, file.path, line.number) === tabStop ? 0 : -1}
										onfocus={() => {
											lastResult = resultKey(file.side, file.path, line.number);
										}}
										onclick={() => {
											onresult(file.path, file.side, line.number, {
												search: repositoryFound.text,
												matchCase: repositoryFound.matchCase
											});
										}}
									>
										<span class="number">
											<span class="visually-hidden">Line </span>{line.number}
										</span>
										<code>
											{#if line.cutBefore}<span class="cut" aria-hidden="true">…</span>{/if}<span
												use:drawLine={{
													text: line.text,
													changed: false,
													marks: line.marks.map((m) => ({ ...m, current: false }))
												}}
											></span>{#if line.cutAfter}<span class="cut" aria-hidden="true">…</span>{/if}
										</code>
									</button>
								</li>
							{/each}
						</ul>
					</section>
				{/each}
			</div>
		{/if}
	</div>
</div>

<style>
	.search-bar {
		position: sticky;
		top: var(--bar-height, 0px);
		z-index: 2;
		margin-bottom: var(--space-16);
	}

	.search {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		padding: var(--space-8) var(--space-12);
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
	}

	input[type='search'] {
		flex: 1 1 14rem;
		min-width: 0;
		font-family: var(--font-code);
		font-variant-ligatures: none;
	}

	.status {
		margin: 0;
		min-height: 1lh;
	}

	.scope {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
		margin-right: var(--space-8);
	}

	.choice {
		display: inline-flex;
		align-items: center;
		gap: var(--space-4);
		white-space: nowrap;
	}

	.choice input {
		margin: 0;
	}

	.results {
		max-height: min(50vh, 28rem);
		overflow: auto;
		border-top: 1px solid var(--color-border);
		padding-top: var(--space-8);
	}

	.file h3 {
		margin: var(--space-8) 0 var(--space-4);
		font-size: var(--size-body);
		display: flex;
		gap: var(--space-8);
	}

	.result {
		display: grid;
		grid-template-columns: 6ch minmax(0, 1fr);
		align-items: baseline;
		width: 100%;
		text-align: left;
		border: 0;
		border-radius: 0;
		background: none;
		padding: 0;
		font-weight: inherit;
	}

	.result:hover {
		background: var(--color-hover);
	}

	.number {
		padding-right: var(--space-8);
		text-align: right;
		color: var(--color-muted);
		font-family: var(--font-code);
		font-variant-ligatures: none;
		font-size: var(--size-code);
	}

	.result code {
		font-family: var(--font-code);
		font-variant-ligatures: none;
		font-feature-settings:
			'calt' 0,
			'liga' 0;
		white-space: pre;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: var(--size-code);
		letter-spacing: var(--code-spacing);
		tab-size: 4;
	}

	.cut {
		color: var(--color-muted);
	}
</style>
