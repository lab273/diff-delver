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
-->
<script lang="ts">
	import type { DiffSearch } from './search.svelte.ts';

	let {
		search,
		busy,
		ontext,
		onstep,
		onclose,
		onoption,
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
	} = $props();

	/** The count, where the current match is (said only to screen readers), and why a move fell short. */
	const status = $derived(search.status);
	/** Why a move fell short, after the count when there is one. */
	const note = $derived(
		status.count !== '' && status.note !== '' ? `. ${status.note}` : status.note
	);

	function onKeydown(event: KeyboardEvent): void {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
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
	}}
>
	<div
		class="search card"
		bind:offsetHeight={height}
		role="search"
		aria-label="Search the diff"
		aria-busy={busy || search.found.kind === 'searching'}
	>
		<div class="row">
			<input
				id="search-input"
				type="search"
				autocomplete="off"
				spellcheck="false"
				aria-label="Search the diff"
				aria-describedby="search-status"
				placeholder="Search the diff"
				value={search.text}
				oninput={(event) => {
					ontext(event.currentTarget.value);
				}}
				onkeydown={onKeydown}
			/>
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
			<button type="button" class="quiet tool" onclick={onclose}>
				Close <kbd aria-hidden="true">Esc</kbd>
			</button>
		</div>
		<div class="row options" role="group" aria-label="Search options">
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
		</div>
		<p id="search-status" class="status muted" role="status">
			{status.count}<span class="visually-hidden">{status.where}</span>{note}
		</p>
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

	input {
		flex: 1 1 14rem;
		min-width: 0;
		font-family: var(--font-code);
	}

	.status {
		margin: 0;
		min-height: 1lh;
	}
</style>
