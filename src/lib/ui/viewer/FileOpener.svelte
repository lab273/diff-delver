<script lang="ts">
	import type { FileMatch } from '#lib/api/schemas.ts';
	import { describeApiError } from '#lib/api/client.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import { FILE_QUERY_LENGTH } from '#lib/core/viewer/file-reader.ts';
	import { pageClient } from '#lib/ui/client.ts';
	import PathText from '#lib/ui/PathText.svelte';

	let {
		id,
		version,
		onpick,
		onclose
	}: {
		id: ReportId;
		version: RevisionNumber;
		onpick: (file: FileMatch) => void;
		onclose: () => void;
	} = $props();
	let dialog: HTMLDialogElement | undefined = $state();
	let input: HTMLInputElement | undefined = $state();
	let name = $state('');
	let results = $state.raw<FileMatch[]>([]);
	let active = $state(0);
	let waiting = $state(true);
	let problem = $state('');

	$effect(() => {
		dialog?.showModal();
		input?.focus();
	});

	$effect(() => {
		const term = name;
		const report = id;
		const seen = version;
		let live = true;
		waiting = true;
		problem = '';
		active = 0;
		results = [];
		const find = (): void => {
			void pageClient()
				.searchFiles(report, seen, term)
				.then((found) => {
					if (!live) return;
					waiting = false;
					if (found.ok) results = found.value;
					else problem = describeApiError(found.error);
				});
		};
		// Show the initial choices immediately, with a short debounce while typing.
		const timer = term === '' ? undefined : setTimeout(find, 80);
		if (timer === undefined) find();
		return () => {
			live = false;
			clearTimeout(timer);
		};
	});

	function choose(index: number): void {
		const match = results[index];
		if (match === undefined) return;
		dialog?.close();
		onpick(match);
	}

	function key(event: KeyboardEvent): void {
		if (event.isComposing) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			choose(active);
		} else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			active = Math.max(
				0,
				Math.min(results.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))
			);
			document.getElementById(`file-match-${active}`)?.scrollIntoView({ block: 'nearest' });
		}
	}
</script>

<dialog bind:this={dialog} aria-labelledby="open-file-heading" oncancel={onclose}>
	<header>
		<h2 id="open-file-heading">Open a file</h2>
		<button type="button" onclick={onclose}>Cancel</button>
	</header>
	<label class="label" for="file-name">File name or path</label>
	<input
		id="file-name"
		bind:this={input}
		bind:value={name}
		autocomplete="off"
		maxlength={FILE_QUERY_LENGTH}
		role="combobox"
		aria-autocomplete="list"
		aria-expanded={results.length > 0}
		aria-controls="file-matches"
		aria-activedescendant={results.length > 0 ? `file-match-${active}` : undefined}
		onkeydown={key}
	/>
	<div id="file-matches" role="listbox" aria-label="Matching files" hidden={results.length === 0}>
		{#each results as match, i (`${match.side}:${match.path}`)}
			<!-- The combobox input holds keyboard focus and selects the active option. -->
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<div
				role="option"
				tabindex="-1"
				id="file-match-{i}"
				aria-selected={i === active}
				onclick={() => {
					choose(i);
				}}
			>
				<span class="path"><PathText path={match.path} /></span>
				{#if match.side === 'old'}<span class="muted">Deleted</span>
				{:else if match.changed}<span class="muted">Changed</span>{/if}
			</div>
		{/each}
	</div>
	{#if waiting}<p role="status">Finding files…</p>
	{:else if problem !== ''}<p role="alert">{problem}</p>
	{:else if results.length === 0}<p role="status">No files match. Try a shorter name.</p>{/if}
</dialog>

<style>
	dialog {
		width: min(34rem, calc(100% - var(--space-32)));
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: var(--space-12);
	}

	h2 {
		margin: 0;
	}

	label {
		display: block;
		margin-bottom: var(--space-4);
	}

	input {
		width: 100%;
	}

	p,
	[role='listbox'] {
		margin: var(--space-8) 0 0;
	}

	[role='listbox'] {
		max-height: min(22rem, 45vh);
		overflow: auto;
	}

	[role='option'] {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-16);
		padding: var(--space-4) var(--space-8);
		border-radius: var(--radius);
		cursor: pointer;
	}

	[role='option']:hover {
		background: var(--color-hover);
	}

	[aria-selected='true'] {
		background: var(--color-chosen);
	}
</style>
